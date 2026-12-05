import { describe, expect, it } from 'vitest';
import type { Circuit, Part } from '../src/circuit/model';
import { solve, type GpioDrive } from '../src/circuit/solver';
import { EXAMPLES } from '../src/examples';
import { exportMarkdown, wiringRows } from '../src/export';
import { decodeShare, encodeShare } from '../src/share';
import { parseLine } from '../src/ui/plotter';

let v = 1000;
const part = (id: string, type: string, x: number, y: number, props: Record<string, any> = {}): Part => ({ id, type, x, y, rot: 0, props });
const wire = (a: string, b: string) => {
  const [ap, an] = a.split(':');
  const [bp, bn] = b.split(':');
  return { id: a + b, a: { part: ap, pin: an }, b: { part: bp, pin: bn }, color: '#ffffff' };
};
const drive = (set: Record<number, Partial<GpioDrive>>): GpioDrive[] =>
  Array.from({ length: 49 }, (_, i) => ({ mode: 0, level: 0, freq: 0, duty: 0, wasRead: false, ...set[i] }));
const esp = part('esp', 'esp32s3', 0, 0);

describe('ESP32-S3 pin notes', () => {
  it('explains risky pins once something is wired to them, as notes rather than faults', () => {
    const c: Circuit = { parts: [esp, part('b', 'button', 400, 300)], wires: [wire('esp:G0', 'b:1a'), wire('b:2a', 'esp:GND1')] };
    const s = solve(c, ++v, null);
    const note = s.warnings.find((w) => /GPIO 0:/.test(w.text));
    expect(note?.level).toBe('info');
    expect(note?.text).toMatch(/BOOT/);
    expect(s.gpio[0].busy).toBe(true);
    expect(s.gpio[4].busy).toBe(false);
  });

  it('stays quiet for ordinary pins and for the untouched onboard LED pin', () => {
    const c: Circuit = { parts: [esp, part('l', 'led', 400, 300)], wires: [wire('esp:G4', 'l:A')] };
    expect(solve(c, ++v, drive({ 4: { mode: 1, level: 1 }, 48: { mode: 1 } })).warnings).toEqual([]);
  });

  it('mentions the Wi-Fi limitation when an ADC2 pin is read as analog', () => {
    const c: Circuit = { parts: [esp], wires: [] };
    const s = solve(c, ++v, drive({ 14: { wasRead: true, analogRead: true }, 7: { wasRead: true, analogRead: true } }));
    expect(s.warnings.filter((w) => /ADC2/.test(w.text)).map((w) => w.text.slice(0, 7))).toEqual(['GPIO 14']);
  });

  it('reports whether a pin is driven', () => {
    const c: Circuit = { parts: [esp, part('r', 'resistor', 400, 300)], wires: [wire('esp:3V3a', 'r:1')] };
    const s = solve(c, ++v, null);
    expect(s.floating('r', '2')).toBe(false);
    expect(s.v('r', '2')).toBeCloseTo(3.3, 1);
    expect(s.floating('esp', 'G5')).toBe(true);
    expect(s.floating('esp', 'GND2')).toBe(false);
  });
});

describe('serial plotter', () => {
  it('pulls labelled and bare numbers out of a line', () => {
    expect(parseLine('ADC: 1230  Gerilim: 0.99 V')).toEqual({ labels: ['ADC', 'Gerilim'], values: [1230, 0.99] });
    expect(parseLine('12, -3.5\t7e2')).toEqual({ labels: [null, null, null], values: [12, -3.5, 700] });
    expect(parseLine('isik=512')).toEqual({ labels: ['isik'], values: [512] });
    expect(parseLine('ESP32 hazir')).toBeNull();
    expect(parseLine('Basıldı')).toBeNull();
  });
});

describe('export', () => {
  const knob = EXAMPLES.find((e) => e.id === 'knob')!;

  it('lists what is wired to each board pin, seeing through the breadboard', () => {
    const rows = wiringRows(knob.circuit, ++v);
    const by = Object.fromEntries(rows.map((r) => [r.net, r.ends]));
    expect(by['GPIO 4']).toEqual(['LED (sarı) → Anot (+)']);
    expect(by['GPIO 7']).toEqual(['Potansiyometre → Orta uç (sürgü)']);
    expect(by['GND']).toEqual(['Direnç (220 Ω) → Uç 2', 'Potansiyometre → Uç A']);
    expect(by['3V3']).toEqual(['Potansiyometre → Uç B']);
    expect(by['Ara bağlantı 1']).toEqual(['Direnç (220 Ω) → Uç 1', 'LED (sarı) → Katot (−)']);
  });

  it('writes a parts list and the libraries the code needs', () => {
    const servo = EXAMPLES.find((e) => e.id === 'servo')!;
    const md = exportMarkdown(servo.circuit, ++v, 'arduino', servo.arduino);
    expect(md).toMatch(/1 × Servo motor/);
    expect(md).toMatch(/3 × jumper kablo/);
    expect(md).toMatch(/ESP32Servo/);
    expect(md).toMatch(/servo\.attach\(14\)/);
    const oled = EXAMPLES.find((e) => e.id === 'oled')!;
    expect(exportMarkdown(oled.circuit, ++v, 'micropython', oled.micropython)).toMatch(/mip install ssd1306/);
  });
});

describe('share links', () => {
  it('round-trips a project and rejects junk', async () => {
    const ex = EXAMPLES.find((e) => e.id === 'dht-lcd')!;
    const data = { circuit: ex.circuit, code: { arduino: ex.arduino, micropython: ex.micropython }, lang: 'micropython' as const };
    const text = await encodeShare(data);
    expect(text).toMatch(/^[\w-]+$/);
    expect(text.length).toBeLessThan(3000);
    expect(await decodeShare(text)).toEqual(data);
    expect(await decodeShare('not-a-link')).toBeNull();
    expect(await decodeShare(await encodeShare({ circuit: {} } as any))).toBeNull();
  });
});

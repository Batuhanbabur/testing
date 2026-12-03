import { describe, expect, it } from 'vitest';
import { P, type Circuit, type Part } from '../src/circuit/model';
import { solve, type GpioDrive } from '../src/circuit/solver';

let v = 0;
const part = (id: string, type: string, x: number, y: number, props: Record<string, any> = {}): Part => ({ id, type, x, y, rot: 0, props });
const wire = (a: string, b: string) => {
  const [ap, an] = a.split(':');
  const [bp, bn] = b.split(':');
  return { id: a + b, a: { part: ap, pin: an }, b: { part: bp, pin: bn }, color: '#fff' };
};
const drive = (set: Record<number, Partial<GpioDrive>>): GpioDrive[] =>
  Array.from({ length: 49 }, (_, i) => ({ mode: 0, level: 0, freq: 0, duty: 0, wasRead: false, ...set[i] }));
const run = (c: Circuit, g: GpioDrive[] | null = null) => solve(c, ++v, g);

const esp = part('esp', 'esp32s3', 0, 0);

describe('solver', () => {
  it('lights an LED through a resistor from a GPIO', () => {
    const c: Circuit = {
      parts: [esp, part('r', 'resistor', 400, 0), part('led', 'led', 600, 0)],
      wires: [wire('esp:G4', 'r:1'), wire('r:2', 'led:A'), wire('led:C', 'esp:GND1')],
    };
    const off = run(c, drive({ 4: { mode: 1, level: 0 } }));
    expect(off.ledI.get('led:d') ?? 0).toBe(0);
    const on = run(c, drive({ 4: { mode: 1, level: 1 } }));
    // (3.3 - 1.8) / (220 + 30 + 10)
    expect(on.ledI.get('led:d')!).toBeCloseTo(1.5 / 260, 4);
    expect(on.warnings).toEqual([]);
  });

  it('dims with PWM and warns without a resistor', () => {
    const c: Circuit = {
      parts: [esp, part('led', 'led', 600, 0)],
      wires: [wire('esp:G4', 'led:A'), wire('led:C', 'esp:GND1')],
    };
    const full = run(c, drive({ 4: { mode: 1, level: 1 } }));
    const half = run(c, drive({ 4: { mode: 1, freq: 1000, duty: 32768 } }));
    expect(half.ledI.get('led:d')! / full.ledI.get('led:d')!).toBeCloseTo(0.5, 2);
    expect(full.warnings.some((w) => /direnç/.test(w.text))).toBe(true);
  });

  it('reads a potentiometer divider', () => {
    const c: Circuit = {
      parts: [esp, part('pot', 'pot', 400, 300, { pos: 0.25 })],
      wires: [wire('esp:3V3a', 'pot:B'), wire('esp:GND1', 'pot:A'), wire('esp:G1', 'pot:W')],
    };
    const s = run(c, drive({}));
    expect(s.gpio[1].mv).toBeGreaterThan(800);
    expect(s.gpio[1].mv).toBeLessThan(850);
  });

  it('handles a button with pull-up, and reports floating reads', () => {
    const btn = part('b', 'button', 400, 300);
    const c: Circuit = { parts: [esp, btn], wires: [wire('esp:G5', 'b:1a'), wire('b:2b', 'esp:GND2')] };
    const pull = drive({ 5: { mode: 2 } });
    expect(run(c, pull).gpio[5].mv).toBeGreaterThan(3200);
    btn.props.pressed = true;
    expect(run(c, pull).gpio[5].mv).toBeLessThan(50);
    btn.props.pressed = false;
    const s = run(c, drive({ 5: { mode: 0, wasRead: true } }));
    expect(s.gpio[5].floating).toBe(true);
    expect(s.warnings.some((w) => /boşta/.test(w.text))).toBe(true);
  });

  it('connects parts through breadboard strips and rails', () => {
    // breadboard at origin; LED anode in column 5 row c, cathode column 6; resistor from column 6 row d over to the - rail
    const bb = part('bb', 'breadboard', 0, 400);
    const led = part('led', 'led', 4 * P, 400 + 5 * P);
    const c: Circuit = {
      parts: [esp, bb, led],
      wires: [wire('esp:G4', 'bb:a.4'), wire('bb:e.5', 'bb:tn.0'), wire('bb:tn.28', 'esp:GND1')],
    };
    const s = run(c, drive({ 4: { mode: 1, level: 1 } }));
    expect(s.ledI.get('led:d')!).toBeGreaterThan(0.02);
    expect(s.sameNet(['led', 'C'], ['esp', 'GND3'])).toBe(true);
    expect(s.sameNet(['led', 'A'], ['esp', 'G4'])).toBe(true);
    expect(s.sameNet(['bb', 'a.4'], ['bb', 'f.4'])).toBe(false);
  });

  it('flags shorts', () => {
    const c: Circuit = { parts: [esp], wires: [wire('esp:3V3a', 'esp:GND1')] };
    expect(run(c).warnings.some((w) => /Kısa devre/.test(w.text))).toBe(true);
    const c2: Circuit = { parts: [esp], wires: [wire('esp:G4', 'esp:GND1')] };
    expect(run(c2, drive({ 4: { mode: 1, level: 1 } })).warnings.some((w) => /aşırı akım/.test(w.text))).toBe(true);
  });

  it('lets a MOSFET switch a motor from the 5 V rail, and drives module outputs only when powered', () => {
    const c: Circuit = {
      parts: [esp, part('q', 'mosfet', 400, 300), part('m', 'motor', 600, 300), part('t', 'tmp36', 800, 300, { temp: 25 })],
      wires: [
        wire('esp:G14', 'q:G'), wire('q:S', 'esp:GND1'), wire('m:-', 'q:D'), wire('m:+', 'esp:5V'),
        wire('t:OUT', 'esp:G1'), wire('t:GND', 'esp:GND2'),
      ],
    };
    const off = run(c, drive({ 14: { mode: 1, level: 0 } }));
    expect(Math.abs(off.v('m', '+') - off.v('m', '-'))).toBeLessThan(0.01);
    expect(off.gpio[1].mv).toBe(0); // TMP36 has no supply yet
    const on = run(c, drive({ 14: { mode: 1, level: 1 } }));
    expect(on.v('m', '+') - on.v('m', '-')).toBeGreaterThan(4.9);
    expect(on.warnings).toEqual([]);
    c.wires.push(wire('t:VCC', 'esp:3V3a'));
    const s = run(c, drive({}));
    expect(s.gpio[1].mv).toBeGreaterThan(740);
    expect(s.gpio[1].mv).toBeLessThan(760);
    expect(s.gpioAt('t', 'OUT')).toBe(1);
  });

  it('mixes an RGB LED with different duties and exposes PWM to a servo', () => {
    const c: Circuit = {
      parts: [esp, part('rgb', 'rgbled', 400, 300), part('sv', 'servo', 600, 300)],
      wires: [
        wire('esp:G4', 'rgb:R'), wire('esp:G5', 'rgb:G'), wire('esp:G6', 'rgb:B'), wire('rgb:COM', 'esp:GND1'),
        wire('esp:G7', 'sv:SIG'), wire('esp:5V', 'sv:V+'), wire('esp:GND4', 'sv:GND'),
      ],
    };
    const s = run(
      c,
      drive({
        4: { mode: 1, freq: 1000, duty: 65535 },
        5: { mode: 1, freq: 1000, duty: 16384 },
        6: { mode: 1, freq: 1000, duty: 0 },
        7: { mode: 1, freq: 50, duty: 4915 },
      }),
    );
    expect(s.ledI.get('rgb:r')!).toBeGreaterThan(0.01);
    expect(s.ledI.get('rgb:g')!).toBeGreaterThan(0.001);
    expect(s.ledI.get('rgb:b') ?? 0).toBe(0);
    expect(s.pwmAt('sv', 'SIG')).toEqual({ freq: 50, duty: 4915 });
    expect(s.v('sv', 'V+')).toBeGreaterThan(4.9);
  });
});

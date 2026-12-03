// Part library, modules: actuators, displays and sensors.
import { Iso, ex, ey } from './iso';
import { P, type Part } from './model';
import {
  DEV_DHT, DEV_ECHO, DEV_I2C, LED_COLORS, at, brightness, contacts, glow, ledOptions, peek, powered, rt, set, shift,
  type PartDef, type PinDef,
} from './parts';

const row = (ids: [string, string][], y = 0, z?: number): PinDef[] => ids.map(([id, name], i) => ({ id, name, x: i * P, y, z }));
const label = (x: number, y: number, t: string, size = 5.5, fill = '#e8edf2', anchor = 'middle') =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}" font-weight="600" fill="${fill}">${t}</text>`;
/** a black pin header with gold contacts; returns nothing, draws into iso */
function header(iso: Iso, pins: PinDef[], z0: number, z1: number) {
  const xs = pins.map((p) => p.x);
  const ys = pins.map((p) => p.y);
  iso.box(Math.min(...xs) - 5.5, Math.min(...ys) - 5.5, Math.max(...xs) + 5.5, Math.max(...ys) + 5.5, z0, z1, '#15171a');
  iso.plane(z1, contacts(pins), [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]);
}
const HZ = 9; // header height on modules

// ---------------------------------------------------------------- 7-segment geometry (local x/y on the face)
const SEG: Record<string, string> = {
  a: 'M12 12h24l3 3-3 3H12l-3-3z',
  g: 'M12 33h24l3 3-3 3H12l-3-3z',
  d: 'M12 54h24l3 3-3 3H12l-3-3z',
  f: 'M8 16l3 3v13l-3 3-3-3V19z',
  b: 'M40 16l3 3v13l-3 3-3-3V19z',
  e: 'M8 37l3 3v13l-3 3-3-3V40z',
  c: 'M40 37l3 3v13l-3 3-3-3V40z',
};
const SEG_TOP: [string, string][] = [['g', 'Segment g'], ['f', 'Segment f'], ['COM1', 'Ortak katot (−)'], ['a', 'Segment a'], ['b', 'Segment b']];
const SEG_BOTTOM: [string, string][] = [['e', 'Segment e'], ['d', 'Segment d'], ['COM2', 'Ortak katot (−)'], ['c', 'Segment c'], ['dp', 'Nokta']];
const SEG_PINS = [...row(SEG_TOP, 0), ...row(SEG_BOTTOM, 6 * P)];

const BAR_PINS: PinDef[] = [
  ...Array.from({ length: 10 }, (_, i) => ({ id: `A${i}`, name: `Anot ${i + 1} (+)`, x: i * P, y: 0 })),
  ...Array.from({ length: 10 }, (_, i) => ({ id: `K${i}`, name: `Katot ${i + 1} (−)`, x: i * P, y: 3 * P })),
];

const RING_N = 12;
const ringPos = (i: number): [number, number] => {
  const a = (i / RING_N) * Math.PI * 2 - Math.PI / 2;
  return [12 + 35 * Math.cos(a), -52 + 35 * Math.sin(a)];
};
const STRIP_N = 8;
const stripPos = (i: number): [number, number] => [20 + i * 13, 12];

function pixels(n: number, pos: (i: number) => [number, number]) {
  let s = '';
  for (let i = 0; i < n; i++) {
    const [x, y] = pos(i);
    s += `<rect x="${x - 4}" y="${y - 4}" width="8" height="8" rx="1" fill="#f3f3f0" stroke="#9a9a94" stroke-width="0.4"/><circle data-role="px${i}" cx="${x}" cy="${y}" r="3" fill="#2a2d31"/>`;
  }
  return s;
}

function updatePixels(g: SVGGElement, p: Part, live: Parameters<NonNullable<PartDef['update']>>[2], n: number) {
  const s = live.solved;
  const data = powered(s, p.id, '5V', 'GND') ? live.dev(`px:${s.gpioAt(p.id, 'DIN')}`) : null;
  const px: Uint8Array | undefined = data?.px;
  for (let i = 0; i < n; i++) {
    const r = px?.[i * 3] ?? 0;
    const gr = px?.[i * 3 + 1] ?? 0;
    const b = px?.[i * 3 + 2] ?? 0;
    const peak = Math.max(r, gr, b);
    if (!peak) {
      set(g, `px${i}`, 'fill', '#2a2d31');
      set(g, `gl${i}`, 'opacity', 0);
      continue;
    }
    const k = 255 / peak;
    const col = `rgb(${Math.round(r * k)},${Math.round(gr * k)},${Math.round(b * k)})`;
    set(g, `px${i}`, 'fill', col);
    set(g, `gl${i}`, 'fill', col);
    set(g, `gl${i}`, 'opacity', (0.3 + 0.6 * Math.sqrt(peak / 255)).toFixed(2));
  }
}

let oledCanvas: HTMLCanvasElement | null = null;
function oledImage(fb: Uint8Array): string {
  oledCanvas ??= Object.assign(document.createElement('canvas'), { width: 128, height: 64 });
  const ctx = oledCanvas.getContext('2d')!;
  const img = ctx.createImageData(128, 64);
  for (let page = 0; page < 8; page++)
    for (let x = 0; x < 128; x++) {
      const byte = fb[page * 128 + x];
      for (let bit = 0; bit < 8; bit++) {
        if (!((byte >> bit) & 1)) continue;
        const o = ((page * 8 + bit) * 128 + x) * 4;
        img.data[o] = 150;
        img.data[o + 1] = 225;
        img.data[o + 2] = 255;
        img.data[o + 3] = 255;
      }
    }
  ctx.putImageData(img, 0, 0);
  return oledCanvas.toDataURL();
}

const I2C_ROW: [string, string][] = [['GND', 'GND'], ['VCC', 'VCC (3.3 V)'], ['SCL', 'SCL (saat)'], ['SDA', 'SDA (veri)']];
const OLED_PINS = row(I2C_ROW, 0, 3 + HZ);
const LCD_PINS = row([['GND', 'GND'], ['VCC', 'VCC (5 V)'], ['SDA', 'SDA (veri)'], ['SCL', 'SCL (saat)']], 0, 3 + HZ);
const i2cOk = (live: Parameters<NonNullable<PartDef['update']>>[2], p: Part, kind: string) => {
  const s = live.solved;
  if (!powered(s, p.id)) return null;
  const data = live.dev(`${kind}:${s.gpioAt(p.id, 'SDA')}`);
  return data && data.scl === s.gpioAt(p.id, 'SCL') ? data : null;
};

const sensorRow = (out: string, outName: string): PinDef[] => row([['VCC', 'VCC'], [out, outName], ['GND', 'GND']], 0, 2 + HZ);

export const moduleParts: PartDef[] = [
  // ------------------------------------------------------------ actuators
  {
    type: 'buzzer',
    label: 'Buzzer',
    hint: 'Pasif · tone()/PWM ile öter',
    pins: [
      { id: '+', x: 0, y: 0, name: 'Artı (+)' },
      { id: '-', x: 3 * P, y: 0, name: 'Eksi (−)' },
    ],
    box: [-4, -20, 44, 40],
    height: 24,
    layer: 3,
    defaults: {},
    elements: () => [{ t: 'R', a: '+', b: '-', r: 1000 }],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.plane(0, label(-7, 3, '+', 7), [0, 0], { bias: -2 });
      iso.leg(0, 0, 4, 4, 0).leg(3 * P, 0, 4, 32, 0);
      iso.cyl(18, 0, 16, 3, 19, '#1d2024', { topColor: '#2a2e33' });
      iso.disc(18, 0, 3.2, 19, '#050607', { bias: 0.2 });
      const [x, y] = iso.pt(18, 0, 34);
      iso.raw(
        `<g data-role="waves" opacity="0" fill="none" stroke="#f2b233" stroke-width="1.7" stroke-linecap="round" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><path d="M-7 3 q7 -8 14 0"/><path d="M-12 -3 q12 -13 24 0"/></g>`,
        18, 0, 20, { bias: 1 },
      );
      return iso.out();
    },
    update(g, p, live) {
      const [lo, hi] = live.solved.swing(p.id, '+', '-');
      let freq = 0;
      if (hi - lo > 0.4) {
        const pwm = live.solved.pwmAt(p.id, '+') ?? live.solved.pwmAt(p.id, '-') ?? live.solved.anyPwm;
        freq = pwm?.freq ?? 0;
      }
      if (freq < 20 || freq > 20000) freq = 0;
      live.tone(p.id, freq);
      set(g, 'waves', 'opacity', freq ? 1 : 0);
    },
  },
  {
    type: 'servo',
    label: 'Servo motor',
    hint: 'SG90 · 0-180°',
    pins: row([['GND', 'GND (kahverengi)'], ['V+', 'V+ (kırmızı, 5 V)'], ['SIG', 'Sinyal (turuncu)']], 0, 8),
    box: [-28, -80, 80, 88],
    height: 46,
    layer: 3,
    defaults: {},
    elements: () => [
      { t: 'R', a: 'V+', b: 'GND', r: 500 },
      { t: 'R', a: 'SIG', b: 'GND', r: 100000 },
    ],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.shadow(-24, -76, 48, -34);
      iso.box(-5, -5, 29, 5, 0, 8, '#1b1e22');
      iso.plane(8, contacts(row([['a', ''], ['b', ''], ['c', '']]), 4), [12, 0]);
      const cable = (x: number, c: string) => iso.path([[x, -5, 4], [x, -14, 2], [6 + x / 2, -26, 2], [6 + x / 2, -34, 8]], 2.4, c, { bias: -1 });
      cable(0, '#6b4423');
      cable(12, '#d63a2f');
      cable(24, '#f08a24');
      iso.box(-24, -62, 48, -48, 20, 23, '#2d63c8');
      iso.box(-14, -76, 38, -34, 0, 30, '#3272e0');
      iso.plane(30, label(12, -40, 'SG90', 6, '#d6e4ff'), [12, -40]);
      iso.cyl(4, -55, 10, 30, 36, '#2a61c4');
      const [cx, cy] = iso.pt(4, -55, 39);
      iso.raw(
        `<line data-role="horn" x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="#f4f6f8" stroke-width="6.5" stroke-linecap="round"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="2.6" fill="#aab1b9" stroke="#6d747c" stroke-width="0.6"/>`,
        4, -55, 36, { bias: 1 },
      );
      return iso.out();
    },
    update(g, p, live) {
      const st = rt(p.id, () => ({ angle: 90, target: 90 }));
      const s = live.solved;
      const on = s.v(p.id, 'V+') - s.v(p.id, 'GND') > 3;
      const pwm = s.pwmAt(p.id, 'SIG');
      if (on && pwm && pwm.freq >= 40 && pwm.freq <= 400) {
        const us = (pwm.duty / 65535 / pwm.freq) * 1e6;
        if (us >= 400 && us <= 2600) st.target = Math.max(0, Math.min(180, ((us - 500) / 2000) * 180));
      }
      if (on) {
        const maxStep = 500 * live.dt;
        st.angle += Math.max(-maxStep, Math.min(maxStep, st.target - st.angle));
      }
      const a = (st.angle * Math.PI) / 180;
      const [x, y] = at(p, 4 + 24 * Math.cos(a), -55 - 24 * Math.sin(a), 39);
      set(g, 'horn', 'x2', x.toFixed(1));
      set(g, 'horn', 'y2', y.toFixed(1));
    },
  },
  {
    type: 'motor',
    label: 'DC motor',
    hint: 'GPIO sürmez: MOSFET/röle kullan',
    pins: [
      { id: '+', x: 0, y: 0, name: 'Artı (+)' },
      { id: '-', x: P, y: 0, name: 'Eksi (−)' },
    ],
    box: [-14, -52, 40, 58],
    height: 44,
    layer: 3,
    defaults: {},
    elements: () => [{ t: 'R', a: '+', b: '-', r: 30 }],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.shadow(-10, -46, 22, -14);
      iso.disc(0, 0, 1.9, 0, '#7f858c', { bias: -1 }).disc(P, 0, 1.9, 0, '#7f858c', { bias: -1 });
      iso.path([[0, 0, 0], [0, -6, 3], [2, -14, 4]], 2.2, '#d63a2f', { bias: -0.5 });
      iso.path([[P, 0, 0], [P, -6, 3], [10, -14, 4]], 2.2, '#22262a', { bias: -0.5 });
      iso.cyl(6, -30, 16, 0, 28, '#c4c9cf');
      iso.cyl(6, -30, 5, 28, 31, '#e3a534');
      iso.cyl(6, -30, 1.6, 31, 38, '#8d9399');
      const [cx, cy] = iso.pt(6, -30, 38);
      iso.raw(
        `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${ex(14).toFixed(1)}" ry="${ey(14).toFixed(1)}" fill="#f2b233" fill-opacity="0.18" stroke="#f2b233" stroke-opacity="0.5" stroke-width="0.8"/>` +
          `<line data-role="blade" x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="#f2b233" stroke-width="4" stroke-linecap="round"/>`,
        6, -30, 38, { bias: 1 },
      );
      return iso.out();
    },
    update(g, p, live) {
      const st = rt(p.id, () => ({ angle: 0 }));
      const v = live.solved.v(p.id, '+') - live.solved.v(p.id, '-');
      const speed = Math.abs(v) < 0.4 ? 0 : v * 6; // rad/s, slowed down so the eye can follow
      st.angle += speed * live.dt;
      const [cx, cy] = at(p, 6, -30, 38);
      const [x, y] = at(p, 6 + 14 * Math.cos(st.angle), -30 + 14 * Math.sin(st.angle), 38);
      set(g, 'blade', 'x1', (2 * cx - x).toFixed(1));
      set(g, 'blade', 'y1', (2 * cy - y).toFixed(1));
      set(g, 'blade', 'x2', x.toFixed(1));
      set(g, 'blade', 'y2', y.toFixed(1));
    },
  },
  {
    type: 'mosfet',
    label: 'N-MOSFET',
    hint: 'Lojik seviye · anahtar',
    pins: row([['G', 'Gate (GPIO)'], ['D', 'Drain (yük −)'], ['S', 'Source (GND)']]),
    box: [-6, -9, 36, 16],
    height: 34,
    layer: 3,
    defaults: {},
    elements: () => [{ t: 'M', g: 'G', d: 'D', s: 'S', key: 'm' }],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.leg(0, 0, 12, 3, 0).leg(P, 0, 12).leg(2 * P, 0, 12, 21, 0);
      iso.box(-2, -6, 26, -3.5, 12, 34, '#b9bfc6');
      iso.box(-2, -3.5, 26, 3, 12, 27, '#1b1d20');
      return iso.out();
    },
  },
  {
    type: 'relay',
    label: 'Röle modülü',
    hint: 'IN yüksekken çeker',
    pins: [
      ...row([['VCC', 'VCC (5 V)'], ['GND', 'GND'], ['IN', 'Sinyal girişi']], 0, 3 + HZ),
      { id: 'NO', x: 0, y: -8 * P, name: 'NO (normalde açık)', z: 14 },
      { id: 'COM', x: P, y: -8 * P, name: 'COM (ortak)', z: 14 },
      { id: 'NC', x: 2 * P, y: -8 * P, name: 'NC (normalde kapalı)', z: 14 },
    ],
    box: [-12, -106, 48, 114],
    height: 30,
    layer: 3,
    defaults: {},
    shorts: (p) => [['COM', peek(p.id)?.on ? 'NO' : 'NC']],
    elements: () => [
      { t: 'R', a: 'VCC', b: 'GND', r: 100 },
      { t: 'R', a: 'IN', b: 'GND', r: 10000 },
    ],
    svg(p) {
      const iso = new Iso(p.rot);
      const pins = this.pins;
      iso.shadow(-10, -104, 34, 6);
      iso.box(-10, -104, 34, 6, 0, 3, '#1c5fa8', { base: true });
      iso.plane(3, label(12, -9, 'VCC GND IN', 4.5), [0, 0], { base: true, bias: 1 });
      header(iso, pins.slice(0, 3), 3, 3 + HZ);
      iso.box(-6, -72, 30, -26, 3, 28, '#2b74d9');
      iso.plane(28, label(12, -46, 'RÖLE', 7, '#dbe8ff'), [12, -49]);
      iso.box(-7, -103, 31, -89, 3, 14, '#3a9a4a');
      iso.plane(14, contacts(pins.slice(3), 6), [12, -96]);
      iso.box(-8, -22, -3, -17, 3, 5, '#3a1512', { attrs: 'data-role="led"' });
      iso.raw(glow(iso, 'ledglow', -5.5, -19.5, 5, 8, '#ff4136'), -5.5, -19.5, 5, { bias: 0.2 });
      return iso.out();
    },
    update(g, p, live) {
      const st = rt(p.id, () => ({ on: false }));
      const s = live.solved;
      st.on = powered(s, p.id) && s.v(p.id, 'IN') - s.v(p.id, 'GND') > 1.8;
      set(g, 'ledglow', 'opacity', st.on ? 0.95 : 0);
    },
  },

  // ------------------------------------------------------------ displays
  {
    type: 'sevenseg',
    label: '7 segment gösterge',
    hint: 'Ortak katot · her segmente direnç',
    pins: SEG_PINS,
    box: [-6, -4, 60, 80],
    height: 12,
    layer: 3,
    defaults: {},
    internal: [['COM1', 'COM2']],
    elements: () => ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'].map((k) => ({ t: 'D' as const, a: k, c: 'COM1', vf: 1.9, key: k })),
    svg(p) {
      const iso = new Iso(p.rot);
      for (const pin of SEG_PINS) iso.leg(pin.x, pin.y, 4, pin.x, pin.y ? 66 : 6);
      iso.box(-4, 5, 52, 67, 2, 11, '#25282d');
      iso.plane(
        11,
        `<g transform="translate(0 0) skewX(-4) translate(3 0)">${Object.entries(SEG).map(([k, d]) => `<path data-role="s${k}" d="${d}" fill="#ff3b30" fill-opacity="0.12"/>`).join('')}</g><circle data-role="sdp" cx="45" cy="58" r="2.6" fill="#ff3b30" fill-opacity="0.12"/>`,
        [24, 36],
      );
      return iso.out();
    },
    update(g, p, live) {
      for (const k of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'])
        set(g, `s${k}`, 'fill-opacity', (0.12 + 0.88 * brightness(live.solved.ledI.get(`${p.id}:${k}`) ?? 0)).toFixed(2));
    },
  },
  {
    type: 'bargraph',
    label: 'LED çubuk (10\'lu)',
    hint: 'Üst sıra anot, alt sıra katot',
    pins: BAR_PINS,
    box: [-7, -4, 122, 44],
    height: 11,
    layer: 3,
    defaults: { color: 'green' },
    fields: [{ key: 'color', label: 'Renk', kind: 'select', options: ledOptions }],
    elements: (p) => Array.from({ length: 10 }, (_, i) => ({ t: 'D' as const, a: `A${i}`, c: `K${i}`, vf: LED_COLORS[p.props.color]?.vf ?? 2, key: `b${i}` })),
    svg(p) {
      const col = LED_COLORS[p.props.color]?.fill ?? '#3ddc68';
      const iso = new Iso(p.rot);
      for (const pin of BAR_PINS) iso.leg(pin.x, pin.y, 3, pin.x, pin.y ? 31 : 5);
      iso.box(-5, 4, 113, 32, 2, 10, '#1d1f23');
      iso.plane(10, Array.from({ length: 10 }, (_, i) => `<rect data-role="b${i}" x="${i * P - 4}" y="8" width="8" height="20" rx="1" fill="${col}" fill-opacity="0.14"/>`).join(''), [54, 18]);
      return iso.out();
    },
    update(g, p, live) {
      for (let i = 0; i < 10; i++)
        set(g, `b${i}`, 'fill-opacity', (0.14 + 0.86 * brightness(live.solved.ledI.get(`${p.id}:b${i}`) ?? 0)).toFixed(2));
    },
  },
  {
    type: 'neoring',
    label: 'NeoPixel halka',
    hint: '12 adet WS2812',
    pins: row([['GND', 'GND'], ['5V', '5V'], ['DIN', 'Veri girişi (DIN)']], 0, 3),
    box: [-36, -102, 96, 110],
    height: 6,
    layer: 3,
    defaults: {},
    elements: () => [{ t: 'R', a: '5V', b: 'GND', r: 2000 }, { t: 'R', a: 'DIN', b: 'GND', r: 1e6 }],
    svg(p) {
      const iso = new Iso(p.rot);
      const ring = 'M12 -96 a44 44 0 1 0 0.01 0 z M12 -78 a26 26 0 1 1 -0.01 0 z';
      const tab = '<rect x="-7" y="-12" width="38" height="18" rx="2"';
      iso.plane(0, `<path d="${ring}" fill="#000" fill-rule="evenodd" opacity="0.3" transform="translate(3 3)"/>`, [0, 0], { base: true });
      iso.plane(1.5, `<path d="${ring}" fill="#0b0c0e" fill-rule="evenodd"/>${tab} fill="#0b0c0e"/>`, [0, 0], { base: true, bias: 1 });
      iso.plane(
        3,
        `<path d="${ring}" fill="#17191d" fill-rule="evenodd" stroke="#000" stroke-width="0.5"/>${tab} fill="#17191d" stroke="#000" stroke-width="0.5"/>
         ${contacts(this.pins)}${pixels(RING_N, ringPos)}`,
        [0, 0],
        { base: true, bias: 2 },
      );
      for (let i = 0; i < RING_N; i++) iso.raw(glow(iso, `gl${i}`, ...ringPos(i), 4, 9), ...ringPos(i), 3, { bias: 0.5 });
      return iso.out();
    },
    update: (g, p, live) => updatePixels(g, p, live, RING_N),
  },
  {
    type: 'neostrip',
    label: 'NeoPixel şerit',
    hint: '8 adet WS2812',
    pins: [
      { id: 'GND', x: 0, y: 0, name: 'GND', z: 3 },
      { id: '5V', x: 0, y: P, name: '5V', z: 3 },
      { id: 'DIN', x: 0, y: 2 * P, name: 'Veri girişi (DIN)', z: 3 },
    ],
    box: [-9, -9, 130, 42],
    height: 6,
    layer: 3,
    defaults: {},
    elements: () => [{ t: 'R', a: '5V', b: 'GND', r: 2000 }, { t: 'R', a: 'DIN', b: 'GND', r: 1e6 }],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.shadow(-7, -7, 119, 31, 0.3);
      iso.box(-7, -7, 119, 31, 0, 3, '#17191d', { base: true });
      iso.plane(3, `${contacts(this.pins)}${pixels(STRIP_N, stripPos)}`, [0, 0], { base: true, bias: 1 });
      for (let i = 0; i < STRIP_N; i++) iso.raw(glow(iso, `gl${i}`, ...stripPos(i), 4, 9), ...stripPos(i), 3, { bias: 0.5 });
      return iso.out();
    },
    update: (g, p, live) => updatePixels(g, p, live, STRIP_N),
  },
  {
    type: 'oled',
    label: 'OLED ekran',
    hint: 'SSD1306 · 128×64 · I2C 0x3C',
    pins: OLED_PINS,
    box: [-24, -10, 84, 76],
    height: 12,
    layer: 3,
    defaults: {},
    elements: () => [{ t: 'R', a: 'VCC', b: 'GND', r: 500 }],
    devices: (p, s) => (powered(s, p.id) && s.gpioAt(p.id, 'SDA') >= 0 ? [{ gpio: s.gpioAt(p.id, 'SDA'), kind: DEV_I2C, a: 0x3c, b: s.gpioAt(p.id, 'SCL') }] : []),
    svg(p) {
      const iso = new Iso(p.rot);
      iso.shadow(-22, -8, 58, 64);
      iso.box(-22, -8, 58, 64, 0, 3, '#1b3f95', { base: true });
      iso.plane(
        3,
        `<circle cx="-16" cy="-2" r="2.6" fill="#0d1f4a"/><circle cx="52" cy="-2" r="2.6" fill="#0d1f4a"/><circle cx="-16" cy="58" r="2.6" fill="#0d1f4a"/><circle cx="52" cy="58" r="2.6" fill="#0d1f4a"/>
         ${label(18, 13, 'GND VCC SCL SDA', 4.6)}`,
        [0, 0],
        { base: true, bias: 1 },
      );
      header(iso, OLED_PINS, 3, 3 + HZ);
      iso.box(-18, 16, 54, 56, 3, 5.5, '#0a0c10');
      iso.plane(
        5.5,
        `<rect x="-16" y="18" width="68" height="34" fill="#05070a"/><image data-role="scr" x="-16" y="18" width="68" height="34" preserveAspectRatio="none" style="image-rendering:pixelated" href=""/>`,
        [18, 36],
      );
      return iso.out();
    },
    update(g, p, live) {
      const st = rt(p.id, () => ({ seq: -1 }));
      const data = i2cOk(live, p, 'oled');
      if (!data) {
        if (st.seq !== -1) {
          st.seq = -1;
          set(g, 'scr', 'href', '');
        }
        return;
      }
      if (data.seq === st.seq) return;
      st.seq = data.seq;
      set(g, 'scr', 'href', oledImage(data.fb));
    },
  },
  {
    type: 'lcd1602',
    label: 'LCD 16×2',
    hint: 'I2C · adres 0x27',
    pins: LCD_PINS,
    box: [-12, -10, 246, 100],
    height: 14,
    layer: 3,
    defaults: {},
    elements: () => [{ t: 'R', a: 'VCC', b: 'GND', r: 250 }],
    devices: (p, s) => (powered(s, p.id) && s.gpioAt(p.id, 'SDA') >= 0 ? [{ gpio: s.gpioAt(p.id, 'SDA'), kind: DEV_I2C, a: 0x27, b: s.gpioAt(p.id, 'SCL') }] : []),
    svg(p) {
      const iso = new Iso(p.rot);
      const text = (i: number, y: number) =>
        `<text data-role="lcd${i}" x="22" y="${y}" font-family="ui-monospace, Menlo, Consolas, monospace" font-size="16.5" font-weight="700" textLength="186" lengthAdjust="spacingAndGlyphs" fill="#17240c" style="white-space:pre" xml:space="preserve"></text>`;
      iso.shadow(-10, -8, 232, 88);
      iso.box(-10, -8, 232, 88, 0, 3, '#1f6f3c', { base: true });
      iso.plane(3, label(18, 13, 'GND VCC SDA SCL', 4.6), [0, 0], { base: true, bias: 1 });
      header(iso, LCD_PINS, 3, 3 + HZ);
      iso.box(8, 18, 222, 80, 3, 10, '#1a1c20');
      iso.plane(
        10,
        `<rect data-role="bg" x="16" y="24" width="198" height="50" rx="2" fill="#55662a"/>${text(0, 45)}${text(1, 67)}`,
        [115, 49],
      );
      return iso.out();
    },
    update(g, p, live) {
      const data = i2cOk(live, p, 'lcd');
      const lit = !!data && data.bl;
      set(g, 'bg', 'fill', lit ? '#b9dc3c' : '#55662a');
      set(g, 'lcd0', 'text', data ? data.rows[0] : '');
      set(g, 'lcd1', 'text', data ? data.rows[1] : '');
    },
  },

  // ------------------------------------------------------------ sensors
  {
    type: 'dht22',
    label: 'DHT22',
    hint: 'Sıcaklık ve nem',
    pins: sensorRow('DATA', 'Veri'),
    box: [-12, -48, 48, 56],
    height: 22,
    layer: 3,
    defaults: { temp: 24, hum: 45 },
    fields: [
      { key: 'temp', label: 'Sıcaklık', kind: 'range', min: -20, max: 60, step: 0.5, unit: '°C' },
      { key: 'hum', label: 'Nem', kind: 'range', min: 0, max: 100, step: 1, unit: '%' },
    ],
    elements: () => [{ t: 'R', a: 'VCC', b: 'GND', r: 5000 }, { t: 'R', a: 'DATA', b: 'VCC', r: 10000 }],
    devices: (p, s) => (powered(s, p.id) && s.gpioAt(p.id, 'DATA') >= 0 ? [{ gpio: s.gpioAt(p.id, 'DATA'), kind: DEV_DHT, a: Math.round(p.props.temp * 10), b: Math.round(p.props.hum * 10) }] : []),
    svg(p) {
      const iso = new Iso(p.rot);
      iso.shadow(-10, -46, 34, 6);
      iso.box(-10, -46, 34, 6, 0, 2, '#1c1e22', { base: true });
      header(iso, this.pins, 2, 2 + HZ);
      iso.box(-6, -42, 30, -10, 2, 20, '#f1f1ee', { stroke: '#a9a9a2' });
      iso.plane(
        20,
        Array.from({ length: 4 }, (_, r) => Array.from({ length: 5 }, (_, c) => `<rect x="${-3 + c * 6.2}" y="${-39 + r * 6}" width="4.4" height="3.6" rx="0.6" fill="#b9b9b2"/>`).join('')).join('') + label(12, -12.5, 'DHT22', 4.6, '#666'),
        [12, -26],
      );
      return iso.out();
    },
  },
  {
    type: 'hcsr04',
    label: 'Ultrasonik mesafe',
    hint: 'HC-SR04',
    pins: row([['VCC', 'VCC (5 V)'], ['TRIG', 'Trig (tetik)'], ['ECHO', 'Echo (yankı)'], ['GND', 'GND']], 0, 3 + HZ),
    box: [-34, -46, 104, 54],
    height: 20,
    layer: 3,
    defaults: { cm: 50 },
    fields: [{ key: 'cm', label: 'Mesafe', kind: 'range', min: 2, max: 400, step: 1, unit: 'cm' }],
    elements: () => [{ t: 'R', a: 'VCC', b: 'GND', r: 330 }, { t: 'R', a: 'TRIG', b: 'GND', r: 100000 }, { t: 'R', a: 'ECHO', b: 'GND', r: 100000 }],
    devices: (p, s) => (powered(s, p.id) && s.gpioAt(p.id, 'ECHO') >= 0 ? [{ gpio: s.gpioAt(p.id, 'ECHO'), kind: DEV_ECHO, a: Math.round(p.props.cm * 10), b: s.gpioAt(p.id, 'TRIG') }] : []),
    svg(p) {
      const iso = new Iso(p.rot);
      iso.shadow(-32, -44, 68, 6);
      iso.box(-32, -44, 68, 6, 0, 3, '#1d55b8', { base: true });
      iso.plane(3, label(18, -6.5, 'VCC TRIG ECHO GND', 4.2), [0, 0], { base: true, bias: 1 });
      header(iso, this.pins, 3, 3 + HZ);
      for (const x of [-10, 46]) {
        iso.cyl(x, -24, 13, 3, 16, '#cfd4d9', { topColor: '#e4e8ec' });
        iso.disc(x, -24, 10, 16, '#2b2f34', { bias: 0.2 });
        iso.disc(x, -24, 4, 16, '#15171a', { bias: 0.3 });
      }
      iso.box(12, -30, 24, -24, 3, 8, '#c9ced4');
      return iso.out();
    },
  },
  {
    type: 'pir',
    label: 'Hareket sensörü (PIR)',
    hint: 'Kubbeye tıkla: hareket var/yok',
    pins: sensorRow('OUT', 'Çıkış'),
    box: [-14, -52, 52, 60],
    height: 26,
    layer: 3,
    defaults: { motion: 0 },
    elements: (p) => [{ t: 'R', a: 'VCC', b: 'GND', r: 5000 }, { t: 'V', a: 'OUT', v: p.props.motion ? 3.3 : 0, rs: 200, vcc: 'VCC', gnd: 'GND' }],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.shadow(-12, -50, 36, 6);
      iso.box(-12, -50, 36, 6, 0, 2, '#1f6f3c', { base: true });
      header(iso, this.pins, 2, 2 + HZ);
      iso.cyl(12, -28, 15, 2, 8, '#e9e9e4', { stroke: '#a9a9a2' });
      iso.dome(12, -28, 13, 8, 12, '#f6f6f2', { attrs: 'data-act="toggle" data-key="motion" style="cursor:pointer"' });
      const [x, y] = iso.pt(12, -28, 34);
      iso.raw(
        `<g data-role="waves" opacity="0" fill="none" stroke="#ef5a5f" stroke-width="1.7" stroke-linecap="round" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><path d="M-7 3 q7 -8 14 0"/><path d="M-12 -3 q12 -13 24 0"/></g>`,
        12, -28, 20, { bias: 1 },
      );
      return iso.out();
    },
    update(g, p) {
      set(g, 'waves', 'opacity', p.props.motion ? 1 : 0);
    },
  },
  {
    type: 'tmp36',
    label: 'Sıcaklık sensörü (TMP36)',
    hint: 'Analog · 10 mV/°C + 0.5 V',
    pins: row([['VCC', 'VCC (3.3 V)'], ['OUT', 'Analog çıkış'], ['GND', 'GND']]),
    box: [-6, -9, 36, 18],
    height: 28,
    layer: 3,
    defaults: { temp: 24 },
    fields: [{ key: 'temp', label: 'Sıcaklık', kind: 'range', min: -40, max: 125, step: 0.5, unit: '°C' }],
    elements: (p) => [{ t: 'R', a: 'VCC', b: 'GND', r: 50000 }, { t: 'V', a: 'OUT', v: 0.5 + 0.01 * p.props.temp, rs: 100, vcc: 'VCC', gnd: 'GND' }],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.leg(0, 0, 12, 5, 0).leg(P, 0, 12).leg(2 * P, 0, 12, 19, 0);
      iso.cyl(12, 0, 8.5, 12, 26, '#1d1f22', { topColor: '#2c2f33' });
      iso.box(3.5, 4, 20.5, 6.5, 12, 26, '#26292d');
      return iso.out();
    },
  },
  {
    type: 'ntc',
    label: 'Termistör (NTC 10k)',
    hint: 'Isındıkça direnç düşer',
    pins: row([['1', 'Uç 1'], ['2', 'Uç 2']]),
    box: [-6, -8, 24, 16],
    height: 22,
    layer: 3,
    defaults: { temp: 25 },
    fields: [{ key: 'temp', label: 'Sıcaklık', kind: 'range', min: -20, max: 100, step: 0.5, unit: '°C' }],
    elements: (p) => [{ t: 'R', a: '1', b: '2', r: 10000 * Math.exp(3950 * (1 / (p.props.temp + 273.15) - 1 / 298.15)) }],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.leg(0, 0, 13, 4, 0).leg(P, 0, 13, 8, 0);
      iso.dome(6, 0, 4.6, 13, 18, '#2f6b4f');
      return iso.out();
    },
  },
  {
    type: 'soil',
    label: 'Toprak nem sensörü',
    hint: 'Analog · ıslakken gerilim düşer',
    pins: sensorRow('OUT', 'Analog çıkış'),
    box: [-10, -100, 44, 108],
    height: 12,
    layer: 3,
    defaults: { wet: 0.3 },
    fields: [{ key: 'wet', label: 'Nem', kind: 'range', min: 0, max: 1, step: 0.01 }],
    elements: (p) => [{ t: 'R', a: 'VCC', b: 'GND', r: 5000 }, { t: 'V', a: 'OUT', ratio: 0.85 - 0.5 * p.props.wet, rs: 200, vcc: 'VCC', gnd: 'GND' }],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.shadow(-8, -98, 32, 6, 0.25);
      iso.box(-8, -98, 32, 6, 0, 2, '#17191d', { base: true });
      iso.plane(
        2,
        `<path d="M-3 -94 h10 v62 h-10z M17 -94 h10 v62 h-10z" fill="#c9a23c"/><rect x="7" y="-98" width="10" height="56" fill="#0d3b2c" opacity="0"/>
         <rect x="-2" y="-28" width="28" height="12" rx="1.5" fill="#0d0f12"/>${label(12, -19.5, 'NEM', 4.6, '#9aa3ad')}`,
        [0, 0],
        { base: true, bias: 1 },
      );
      header(iso, this.pins, 2, 2 + HZ);
      return iso.out();
    },
  },
  {
    type: 'joystick',
    label: 'Joystick',
    hint: 'Çubuğu sürükle · kırmızı tuş SW',
    pins: row([['GND', 'GND'], ['VCC', 'VCC (3.3 V)'], ['VRX', 'X ekseni (analog)'], ['VRY', 'Y ekseni (analog)'], ['SW', 'Buton']], 0, 3 + HZ),
    box: [-14, -76, 76, 84],
    height: 36,
    layer: 3,
    defaults: { x: 0.5, y: 0.5 },
    handle: { x: 24, y: -40, z: 30 },
    shorts: (p) => (p.props.pressed ? [['SW', 'GND']] : []),
    elements: (p) => [
      { t: 'R', a: 'VCC', b: 'GND', r: 5000 },
      { t: 'V', a: 'VRX', ratio: p.props.x, rs: 2500, vcc: 'VCC', gnd: 'GND' },
      { t: 'V', a: 'VRY', ratio: p.props.y, rs: 2500, vcc: 'VCC', gnd: 'GND' },
    ],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.shadow(-12, -74, 60, 6);
      iso.box(-12, -74, 60, 6, 0, 3, '#17191d', { base: true });
      iso.plane(3, label(24, -6.5, 'GND VCC VRX VRY SW', 4.2), [0, 0], { base: true, bias: 1 });
      header(iso, this.pins, 3, 3 + HZ);
      iso.box(4, -60, 44, -20, 3, 14, '#2b2e33');
      iso.disc(24, -40, 13, 14, '#101113', { bias: 0.2 });
      const [bx, by] = iso.pt(24, -40, 14);
      const [tx, ty] = iso.pt(24, -40, 28);
      iso.raw(
        `<g data-role="stick" data-act="stick" style="cursor:grab">
           <line data-role="shaft" x1="${bx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${tx.toFixed(1)}" y2="${ty.toFixed(1)}" stroke="#3a3e44" stroke-width="7" stroke-linecap="round"/>
           <g data-role="cap"><ellipse cx="${tx.toFixed(1)}" cy="${(ty + 3).toFixed(1)}" rx="${ex(12).toFixed(1)}" ry="${ey(12).toFixed(1)}" fill="#17191c"/><ellipse cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" rx="${ex(12).toFixed(1)}" ry="${ey(12).toFixed(1)}" fill="#33373d" stroke="#0c0d0f" stroke-width="0.6"/><ellipse cx="${tx.toFixed(1)}" cy="${(ty - 1).toFixed(1)}" rx="${ex(6.5).toFixed(1)}" ry="${ey(6.5).toFixed(1)}" fill="#3f444b"/></g>
         </g>`,
        24, -40, 14, { bias: 1 },
      );
      iso.box(48, -70, 58, -60, 3, 6, '#c3c8ce');
      iso.cyl(53, -65, 3.4, 6, 9, '#e5484d', { attrs: 'data-act="press" data-role="sw" style="cursor:pointer"' });
      return iso.out();
    },
    update(g, p) {
      const dx = (p.props.x - 0.5) * 20;
      const dy = (p.props.y - 0.5) * 20;
      const [bx, by] = at(p, 24, -40, 14);
      const [x, y] = at(p, 24 + dx, -40 + dy, 28);
      const [x0, y0] = at(p, 24, -40, 28);
      set(g, 'shaft', 'x1', bx.toFixed(1));
      set(g, 'shaft', 'y1', by.toFixed(1));
      set(g, 'shaft', 'x2', x.toFixed(1));
      set(g, 'shaft', 'y2', y.toFixed(1));
      set(g, 'cap', 'transform', `translate(${(x - x0).toFixed(1)} ${(y - y0).toFixed(1)})`);
      set(g, 'sw', 'transform', p.props.pressed ? 'translate(0 1.5)' : '');
    },
  },
];

export { shift };

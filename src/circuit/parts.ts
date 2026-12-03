// Part library, core: shared types and helpers, plus the board, breadboard and
// basic components. Sensor/display/actuator modules live in modules.ts.
import { Iso, shade } from './iso';
import { P, type Part } from './model';
import type { Solved } from './solver';

export interface PinDef {
  id: string;
  x: number;
  y: number;
  name: string;
  /** height of the contact above the table (where wires attach); default 0 */
  z?: number;
}

export type El =
  | { t: 'R'; a: string; b: string; r: number }
  | { t: 'D'; a: string; c: string; vf: number; key: string }
  /** output of a powered module: `v` volts, or `ratio` of its supply rail */
  | { t: 'V'; a: string; v?: number; ratio?: number; rs: number; vcc: string; gnd: string }
  /** logic-level N-MOSFET used as a switch */
  | { t: 'M'; g: string; d: string; s: string; key: string };

/** What a sensor exposes to the running program on a GPIO. */
export interface Device {
  gpio: number;
  kind: number;
  a: number;
  b: number;
}
export const DEV_DHT = 1;
export const DEV_ECHO = 2;
export const DEV_I2C = 3;

export interface Live {
  solved: Solved;
  neo: number; // onboard RGB colour
  running: boolean;
  dt: number; // seconds since last frame
  tone(partId: string, freq: number): void;
  warned: Set<string>;
  /** latest data the program sent to a device, e.g. `px:5`, `oled:8`, `lcd:8` */
  dev(key: string): any;
}

export interface PropField {
  key: string;
  label: string;
  kind: 'select' | 'range';
  options?: [string | number, string][];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

export interface PartDef {
  type: string;
  label: string;
  hint: string;
  pins: PinDef[];
  /** footprint on the table: x, y, width, depth */
  box: [number, number, number, number];
  /** how far the part rises above the table */
  height: number;
  layer: number; // lower is drawn first
  defaults: Record<string, any>;
  fields?: PropField[];
  internal?: string[][];
  rotatable?: boolean;
  /** centre of a draggable knob/stick, in local coordinates */
  handle?: { x: number; y: number; z: number };
  shorts?(part: Part): string[][];
  elements?(part: Part): El[];
  devices?(part: Part, solved: Solved): Device[];
  svg(part: Part): string;
  update?(g: SVGGElement, part: Part, live: Live): void;
}

// --- DOM helpers (only touch the DOM when a value really changes)
const cache = new WeakMap<Element, Record<string, string>>();
const roleCache = new WeakMap<Element, Map<string, Element | null>>();
function find(g: Element, role: string): Element | null {
  if (!role) return g;
  let m = roleCache.get(g);
  if (!m) roleCache.set(g, (m = new Map()));
  let el = m.get(role);
  if (el === undefined || (el && !el.isConnected)) m.set(role, (el = g.querySelector(`[data-role="${role}"]`)));
  return el;
}
export function set(g: Element, role: string, attr: string, value: string | number) {
  const el = find(g, role);
  if (!el) return;
  let c = cache.get(el);
  if (!c) cache.set(el, (c = {}));
  const v = String(value);
  if (c[attr] === v) return;
  c[attr] = v;
  if (attr === 'text') el.textContent = v;
  else el.setAttribute(attr, v);
}

const runtime = new Map<string, any>();
export const rt = (id: string, init: () => any) => {
  let v = runtime.get(id);
  if (!v) runtime.set(id, (v = init()));
  return v;
};
export const peek = (id: string) => runtime.get(id);

/** screen offset of a local 3D displacement, as an SVG translate() */
export function shift(part: Part, dx: number, dy: number, dz = 0) {
  const [x, y] = new Iso(part.rot).pt(dx, dy, dz);
  return `translate(${x.toFixed(2)} ${y.toFixed(2)})`;
}
export const at = (part: Part, x: number, y: number, z = 0) => new Iso(part.rot).pt(x, y, z);

export const glow = (iso: Iso, role: string, x: number, y: number, z: number, r: number, color = '#fff') => {
  const [sx, sy] = iso.pt(x, y, z);
  return `<circle data-role="${role}" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${r}" fill="${color}" opacity="0" filter="url(#glow)" pointer-events="none"/>`;
};

/** gold contact dots along a header, painted on a face at height z */
export const contacts = (pins: PinDef[], size = 5) =>
  pins.map((p) => `<rect x="${p.x - size / 2}" y="${p.y - size / 2}" width="${size}" height="${size}" rx="1" fill="#d8b24a"/><circle cx="${p.x}" cy="${p.y}" r="1.3" fill="#3b2f0f"/>`).join('');

export const brightness = (amps: number) => Math.min(1, Math.sqrt(Math.max(0, amps) / 0.008));
export const powered = (s: Solved, id: string, vcc = 'VCC', gnd = 'GND') => s.v(id, vcc) - s.v(id, gnd) > 2.8;

const LED_COLORS: Record<string, { fill: string; vf: number; name: string }> = {
  red: { fill: '#ff3b3b', vf: 1.8, name: 'Kırmızı' },
  green: { fill: '#3ddc68', vf: 2.0, name: 'Yeşil' },
  yellow: { fill: '#ffd23b', vf: 1.9, name: 'Sarı' },
  blue: { fill: '#4d8dff', vf: 2.7, name: 'Mavi' },
  white: { fill: '#f4f7ff', vf: 2.8, name: 'Beyaz' },
};
const ledOptions = Object.entries(LED_COLORS).map(([k, v]) => [k, v.name] as [string, string]);

// ---------------------------------------------------------------- ESP32-S3
const TOP = ['GND', 'TX', 'RX', '1', '2', '42', '41', '40', '39', '38', '37', '36', '35', '0', '45', '48', '47', '21', '20', '19', 'GND', 'GND'];
const BOTTOM = ['3V3', '3V3', 'RST', '4', '5', '6', '7', '15', '16', '17', '18', '8', '3', '46', '9', '10', '11', '12', '13', '14', '5V', 'GND'];
const ROW_GAP = 9 * P;
const HEADER_Z = 10.5;

function espPins(): PinDef[] {
  const pins: PinDef[] = [];
  let gnd = 0;
  let v33 = 0;
  const add = (label: string, x: number, y: number) => {
    let id: string;
    let name: string;
    if (label === 'GND') [id, name] = [`GND${++gnd}`, 'GND'];
    else if (label === '3V3') [id, name] = [`3V3${'ab'[v33++]}`, '3V3 (3.3 V)'];
    else if (label === '5V') [id, name] = ['5V', '5V'];
    else if (label === 'RST') [id, name] = ['RST', 'RST'];
    else if (label === 'TX') [id, name] = ['G43', 'GPIO 43 (TX)'];
    else if (label === 'RX') [id, name] = ['G44', 'GPIO 44 (RX)'];
    else {
      const n = Number(label);
      id = `G${n}`;
      name = `GPIO ${n}${n >= 1 && n <= 20 ? ' · ADC' : ''}${n === 8 ? ' · SDA' : ''}${n === 9 ? ' · SCL' : ''}${n === 48 ? ' · RGB LED' : ''}`;
    }
    pins.push({ id, x, y, name, z: HEADER_Z });
  };
  TOP.forEach((l, i) => add(l, i * P, 0));
  BOTTOM.forEach((l, i) => add(l, i * P, ROW_GAP));
  return pins;
}
const ESP_PINS = espPins();

function espSvg(part: Part): string {
  const iso = new Iso(part.rot);
  const labels = (row: string[], y: number, anchor: string) =>
    row
      .map((l, i) => {
        const power = l === 'GND' || l === '3V3' || l === '5V';
        return `<text transform="translate(${i * P} ${y}) rotate(-90)" text-anchor="${anchor}" dominant-baseline="central" font-size="6.2" font-weight="600" fill="${power ? '#f3c969' : '#dfe6ee'}">${l}</text>`;
      })
      .join('');
  const small = (x: number, y: number, t: string, anchor = 'middle') => `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="5" fill="#9aa3ad">${t}</text>`;
  iso.shadow(-26, -9, 270, ROW_GAP + 9);
  iso.box(-26, -9, 270, ROW_GAP + 9, 3, 6, '#1a1e23', { base: true });
  iso.plane(
    6,
    `<path d="M-22 30 h10 v10 h-8 v10 h8 v10 h-8 v10 h10" fill="none" stroke="#c9a23c" stroke-width="2"/>
     ${labels(TOP, 9, 'end')}${labels(BOTTOM, ROW_GAP - 15, 'start')}
     ${small(112, 39.5, 'BOOT', 'start')}${small(112, 69.5, 'RST', 'start')}${small(190, 45, 'RGB 48')}${small(214, 48, 'PWR')}
     ${small(244, 30, 'UART', 'end')}${small(244, 65, 'USB', 'end')}`,
    [0, 0],
    { base: true, bias: 1 },
  );
  // pin headers
  iso.box(-6, -5.5, 258, 5.5, 6, HEADER_Z, '#15171a');
  iso.plane(HEADER_Z, contacts(ESP_PINS.slice(0, 22)), [126, 0]);
  iso.box(-6, ROW_GAP - 5.5, 258, ROW_GAP + 5.5, 6, HEADER_Z, '#15171a');
  iso.plane(HEADER_Z, contacts(ESP_PINS.slice(22)), [126, ROW_GAP]);
  // radio module
  iso.box(-10, 24, 72, 76, 6, 7.5, '#22262b');
  iso.box(-4, 28, 66, 72, 7.5, 13, '#bfc5cc');
  iso.plane(
    13,
    `<rect x="0" y="32" width="62" height="36" rx="1.5" fill="none" stroke="#99a0a8" stroke-width="0.7"/>
     <text x="31" y="50" text-anchor="middle" font-size="7.5" font-weight="700" fill="#3c434b">ESP32-S3</text>
     <text x="31" y="60" text-anchor="middle" font-size="5.5" fill="#59616a">WROOM-1</text>`,
    [31, 50],
  );
  // buttons, USB bridge, LEDs, connectors
  for (const y of [37.5, 67.5]) {
    iso.box(96, y - 4.5, 108, y + 4.5, 6, 9.5, '#c9cdd2');
    iso.cyl(102, y, 2.6, 9.5, 11.5, '#23262a');
  }
  iso.box(130, 40, 164, 68, 6, 8, '#0f1114');
  iso.plane(8, `<text x="147" y="56.5" text-anchor="middle" font-size="5" fill="#69727c">CP2102N</text>`, [147, 54]);
  iso.raw(glow(iso, 'neoglow', 190, 54, 9, 17), 190, 54, 6, { bias: -0.05 });
  iso.box(185, 49, 195, 59, 6, 8.5, '#eceff2');
  iso.disc(190, 54, 3.3, 8.5, '#30343a', { attrs: 'data-role="neo"' });
  iso.box(212, 52, 216, 56, 6, 7.5, '#ff5a4f');
  iso.box(248, 19, 276, 37, 6, 13.5, '#c5cad0');
  iso.box(248, 54, 276, 72, 6, 13.5, '#c5cad0');
  return iso.out();
}

// ---------------------------------------------------------------- breadboard
const BB_COLS = 30;
const BB_ROWS: [string, number][] = [['a', 3], ['b', 4], ['c', 5], ['d', 6], ['e', 7], ['f', 10], ['g', 11], ['h', 12], ['i', 13], ['j', 14]];
const BB_RAILS: [string, number, string][] = [['tp', 0, '+'], ['tn', 1, '−'], ['bp', 16, '+'], ['bn', 17, '−']];
const railHas = (x: number) => x % 6 !== 5;

function bbPins(): PinDef[] {
  const pins: PinDef[] = [];
  for (const [id, y, sign] of BB_RAILS)
    for (let x = 0; x < BB_COLS; x++) if (railHas(x)) pins.push({ id: `${id}.${x}`, x: x * P, y: y * P, name: `Güç hattı ${sign}` });
  for (const [row, y] of BB_ROWS)
    for (let x = 0; x < BB_COLS; x++) pins.push({ id: `${row}.${x}`, x: x * P, y: y * P, name: `${row}${x + 1}` });
  return pins;
}
const BREADBOARD_PINS = bbPins();

function bbInternal(): string[][] {
  const groups: string[][] = [];
  for (const [id] of BB_RAILS) groups.push(Array.from({ length: BB_COLS }, (_, x) => x).filter(railHas).map((x) => `${id}.${x}`));
  for (let x = 0; x < BB_COLS; x++) {
    groups.push(BB_ROWS.slice(0, 5).map(([r]) => `${r}.${x}`));
    groups.push(BB_ROWS.slice(5).map(([r]) => `${r}.${x}`));
  }
  return groups;
}

function bbSvg(part: Part): string {
  const iso = new Iso(part.rot);
  const W = (BB_COLS - 1) * P;
  let holes = '';
  let rims = '';
  for (const pin of BREADBOARD_PINS) {
    holes += `M${pin.x - 2.2} ${pin.y - 2.2}h4.4v4.4h-4.4z`;
    rims += `M${pin.x - 3} ${pin.y - 3}h6v6h-6z`;
  }
  const nums = Array.from({ length: BB_COLS }, (_, x) => x)
    .filter((x) => x === 0 || (x + 1) % 5 === 0)
    .map((x) => `<text x="${x * P}" y="${8.5 * P + 2}" text-anchor="middle" font-size="5.5" fill="#8f8773">${x + 1}</text>`)
    .join('');
  const letters = BB_ROWS.map(([r, y]) => `<text x="-11" y="${y * P + 2}" text-anchor="middle" font-size="5.5" fill="#8f8773">${r}</text>`).join('');
  const rail = (y: number, color: string) => `<line x1="-6" x2="${W + 6}" y1="${y}" y2="${y}" stroke="${color}" stroke-width="1.2" opacity="0.75"/>`;
  const sign = (y: number, t: string, c: string) => `<text x="-11" y="${y + 2.5}" text-anchor="middle" font-size="7" fill="${c}">${t}</text>`;
  iso.shadow(-18, -16, W + 18, 17 * P + 16, 0.35);
  iso.box(-18, -16, W + 18, 17 * P + 16, -10, 0, '#eee8d9', { base: true, stroke: '#b9b09a' });
  iso.plane(
    0,
    `<rect x="-18" y="${8.5 * P - 4}" width="${W + 36}" height="8" fill="#d6ceb9"/>
     ${rail(-7, '#d6453d')}${rail(P + 7, '#3767c9')}${rail(16 * P - 7, '#d6453d')}${rail(17 * P + 7, '#3767c9')}
     ${sign(0, '+', '#d6453d')}${sign(P, '−', '#3767c9')}${sign(16 * P, '+', '#d6453d')}${sign(17 * P, '−', '#3767c9')}
     ${nums}${letters}
     <path d="${rims}" fill="#d9d1bd"/><path d="${holes}" fill="#2f2a22"/>`,
    [0, 0],
    { base: true, bias: 1 },
  );
  return iso.out();
}

// ---------------------------------------------------------------- small parts
const BAND = ['#1b1b1b', '#7a4a21', '#d63a2f', '#f08a24', '#f2d024', '#3aa655', '#3567d6', '#8b4fc9', '#8e8e8e', '#f4f4f4'];
function bands(ohms: number): string[] {
  let exp = 0;
  let v = Math.max(1, ohms);
  while (v >= 100) {
    v /= 10;
    exp++;
  }
  const two = Math.round(v);
  return [BAND[Math.floor(two / 10) % 10], BAND[two % 10], BAND[Math.min(9, exp)], '#c9a23c'];
}

export const fmtOhm = (r: number) => (r >= 1e6 ? `${r / 1e6} MΩ` : r >= 1000 ? `${r / 1000} kΩ` : `${r} Ω`);
const RES_VALUES = [47, 100, 220, 330, 470, 1000, 2200, 4700, 10000, 47000, 100000];

export const coreParts: PartDef[] = [
  {
    type: 'esp32s3',
    label: 'ESP32-S3 DevKitC-1',
    hint: 'Kart',
    pins: ESP_PINS,
    box: [-28, -11, 306, ROW_GAP + 22],
    height: 14,
    layer: 1,
    defaults: {},
    internal: [['GND1', 'GND2', 'GND3', 'GND4'], ['3V3a', '3V3b']],
    svg: espSvg,
    update(g, _part, live) {
      const c = live.neo;
      const r = (c >> 16) & 255;
      const gr = (c >> 8) & 255;
      const b = c & 255;
      const peak = Math.max(r, gr, b);
      if (!peak) {
        set(g, 'neo', 'fill', '#30343a');
        set(g, 'neoglow', 'opacity', 0);
      } else {
        const k = 255 / peak;
        const col = `rgb(${Math.round(r * k)},${Math.round(gr * k)},${Math.round(b * k)})`;
        set(g, 'neo', 'fill', col);
        set(g, 'neoglow', 'fill', col);
        set(g, 'neoglow', 'opacity', (0.35 + 0.6 * Math.sqrt(peak / 255)).toFixed(2));
      }
    },
  },
  {
    type: 'breadboard',
    label: 'Breadboard',
    hint: '30 sütun',
    pins: BREADBOARD_PINS,
    box: [-20, -18, (BB_COLS - 1) * P + 40, 17 * P + 36],
    height: 0,
    layer: 0,
    defaults: {},
    rotatable: false,
    internal: bbInternal(),
    svg: bbSvg,
  },
  {
    type: 'led',
    label: 'LED',
    hint: '+ işaretli bacak anot',
    pins: [
      { id: 'A', x: 0, y: 0, name: 'Anot (+)' },
      { id: 'C', x: P, y: 0, name: 'Katot (−)' },
    ],
    box: [-9, -9, 30, 18],
    height: 34,
    layer: 3,
    defaults: { color: 'red' },
    fields: [{ key: 'color', label: 'Renk', kind: 'select', options: ledOptions }],
    elements: (p) => [{ t: 'D', a: 'A', c: 'C', vf: LED_COLORS[p.props.color]?.vf ?? 1.8, key: 'd' }],
    svg(p) {
      const col = LED_COLORS[p.props.color]?.fill ?? '#ff3b3b';
      const iso = new Iso(p.rot);
      iso.plane(0, `<text x="-7" y="3.2" font-size="9" font-weight="700" fill="#f1f4f7" text-anchor="middle">+</text>`, [0, 0], { bias: -2 });
      iso.leg(0, 0, 12, 3, 0).leg(P, 0, 12, 9, 0);
      iso.raw(glow(iso, 'glow', 6, 0, 22, 21, col), 6, 0, 10, { bias: -0.1 });
      iso.cyl(6, 0, 7.6, 11, 13, col, { attrs: 'fill-opacity="0.85"' });
      iso.dome(6, 0, 6.6, 13, 25, col, { attrs: 'data-role="dome" fill-opacity="0.55"' });
      return iso.out();
    },
    update(g, p, live) {
      const b = brightness(live.solved.ledI.get(`${p.id}:d`) ?? 0);
      set(g, 'glow', 'opacity', (b * 0.95).toFixed(2));
      set(g, 'dome', 'fill-opacity', (0.55 + 0.45 * b).toFixed(2));
    },
  },
  {
    type: 'rgbled',
    label: 'RGB LED',
    hint: 'Ortak katot',
    pins: [
      { id: 'R', x: 0, y: 0, name: 'Kırmızı' },
      { id: 'COM', x: P, y: 0, name: 'Ortak katot (−)' },
      { id: 'G', x: 2 * P, y: 0, name: 'Yeşil' },
      { id: 'B', x: 3 * P, y: 0, name: 'Mavi' },
    ],
    box: [-6, -10, 48, 20],
    height: 36,
    layer: 3,
    defaults: {},
    elements: () => [
      { t: 'D', a: 'R', c: 'COM', vf: 1.9, key: 'r' },
      { t: 'D', a: 'G', c: 'COM', vf: 2.6, key: 'g' },
      { t: 'D', a: 'B', c: 'COM', vf: 2.7, key: 'b' },
    ],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.plane(0, `<text x="${P}" y="9" font-size="6" font-weight="700" fill="#f1f4f7" text-anchor="middle">−</text>`, [0, 0], { bias: -2 });
      iso.leg(0, 0, 12, 13, 0).leg(P, 0, 12, 16.5, 0).leg(2 * P, 0, 12, 19.5, 0).leg(3 * P, 0, 12, 23, 0);
      iso.raw(glow(iso, 'glow', 18, 0, 22, 24), 18, 0, 10, { bias: -0.1 });
      iso.cyl(18, 0, 9, 11, 13, '#e3e8ed');
      iso.dome(18, 0, 7.8, 13, 26, '#eef2f6', { attrs: 'fill-opacity="0.8"' });
      const [cx, cy] = iso.pt(18, 0, 22);
      iso.raw(`<circle data-role="core" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="8" fill="#fff" opacity="0" pointer-events="none"/>`, 18, 0, 13, { bias: 0.1 });
      return iso.out();
    },
    update(g, p, live) {
      const ch = (k: string) => brightness(live.solved.ledI.get(`${p.id}:${k}`) ?? 0);
      const [r, gr, b] = [ch('r'), ch('g'), ch('b')];
      const peak = Math.max(r, gr, b);
      if (peak < 0.02) {
        set(g, 'glow', 'opacity', 0);
        set(g, 'core', 'opacity', 0);
        return;
      }
      const col = `rgb(${Math.round((r / peak) * 255)},${Math.round((gr / peak) * 255)},${Math.round((b / peak) * 255)})`;
      set(g, 'glow', 'fill', col);
      set(g, 'glow', 'opacity', (peak * 0.95).toFixed(2));
      set(g, 'core', 'fill', col);
      set(g, 'core', 'opacity', (0.35 + 0.5 * peak).toFixed(2));
    },
  },
  {
    type: 'resistor',
    label: 'Direnç',
    hint: '220 Ω',
    pins: [
      { id: '1', x: 0, y: 0, name: 'Uç 1' },
      { id: '2', x: 4 * P, y: 0, name: 'Uç 2' },
    ],
    box: [-4, -7, 4 * P + 8, 14],
    height: 12,
    layer: 3,
    defaults: { ohms: 220 },
    fields: [{ key: 'ohms', label: 'Değer', kind: 'select', options: RES_VALUES.map((r) => [r, fmtOhm(r)]) }],
    elements: (p) => [{ t: 'R', a: '1', b: '2', r: Number(p.props.ohms) || 220 }],
    svg(p) {
      const iso = new Iso(p.rot);
      const z = 6;
      iso.disc(0, 0, 1.9, 0, '#7f858c', { bias: -1 }).disc(4 * P, 0, 1.9, 0, '#7f858c', { bias: -1 });
      iso.path([[0, 0, 0], [0, 0, z], [4 * P, 0, z], [4 * P, 0, 0]], 1.8, '#b9bec4', { bias: -0.5 });
      iso.rod([12, 0, z], [36, 0, z], 10, '#a88a5c');
      iso.rod([12, 0, z], [36, 0, z], 8.6, '#dcc091');
      const b = bands(Number(p.props.ohms) || 220);
      [15, 19.5, 24, 31.5].forEach((x, i) => iso.rod([x, 0, z], [x + 2.6, 0, z], 8.6, b[i], { cap: 'butt', bias: 0.1 }));
      iso.rod([13, 0, z + 2.6], [35, 0, z + 2.6], 1.5, '#ffffff', { attrs: 'opacity="0.4"', bias: 0.2 });
      return iso.out();
    },
  },
  {
    type: 'button',
    label: 'Buton',
    hint: 'Basınca kapanır',
    pins: [
      { id: '1a', x: 0, y: 0, name: 'Uç 1' },
      { id: '2a', x: 2 * P, y: 0, name: 'Uç 2' },
      { id: '1b', x: 0, y: 3 * P, name: 'Uç 1' },
      { id: '2b', x: 2 * P, y: 3 * P, name: 'Uç 2' },
    ],
    box: [-6, -5, 36, 46],
    height: 20,
    layer: 3,
    defaults: {},
    internal: [['1a', '1b'], ['2a', '2b']],
    shorts: (p) => (p.props.pressed ? [['1a', '2a']] : []),
    svg(p) {
      const iso = new Iso(p.rot);
      iso.leg(0, 0, 5, 0, 5).leg(2 * P, 0, 5, 2 * P, 5).leg(0, 3 * P, 5, 0, 31).leg(2 * P, 3 * P, 5, 2 * P, 31);
      iso.box(-3, 4, 27, 32, 2, 11, '#2c3136');
      iso.box(-1, 6, 25, 30, 11, 12, '#c3c8ce');
      iso.cyl(12, 18, 7.2, 12, 18, '#e5484d', { attrs: 'data-act="press" data-role="cap" style="cursor:pointer"' });
      return iso.out();
    },
    update(g, p) {
      set(g, 'cap', 'transform', p.props.pressed ? 'translate(0 3)' : '');
    },
  },
  {
    type: 'switch',
    label: 'Sürgülü anahtar',
    hint: 'Tıkla: konum değiştir',
    pins: [
      { id: 'A', x: 0, y: 0, name: 'Uç A' },
      { id: 'COM', x: P, y: 0, name: 'Ortak' },
      { id: 'B', x: 2 * P, y: 0, name: 'Uç B' },
    ],
    box: [-9, -8, 42, 16],
    height: 18,
    layer: 3,
    defaults: { pos: 0 },
    shorts: (p) => [[p.props.pos ? 'B' : 'A', 'COM']],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.leg(0, 0, 3).leg(P, 0, 3).leg(2 * P, 0, 3);
      iso.box(-7, -6, 31, 6, 3, 11, '#c4c9cf');
      iso.plane(11, `<rect x="-3" y="-3" width="30" height="6" rx="1" fill="#101214"/>`, [12, 0]);
      iso.box(-2, -2.6, 11, 2.6, 11, 17, '#22262a', { attrs: 'data-act="toggle" data-key="pos" data-role="knob" style="cursor:pointer"', bias: 0.2 });
      return iso.out();
    },
    update(g, p) {
      set(g, 'knob', 'transform', p.props.pos ? shift(p, 15, 0) : '');
    },
  },
  {
    type: 'pot',
    label: 'Potansiyometre',
    hint: '10 kΩ · çevir',
    pins: [
      { id: 'A', x: 0, y: 0, name: 'Uç A' },
      { id: 'W', x: P, y: 0, name: 'Orta uç (sürgü)' },
      { id: 'B', x: 2 * P, y: 0, name: 'Uç B' },
    ],
    box: [-9, -30, 42, 36],
    height: 30,
    layer: 3,
    defaults: { pos: 0.5 },
    handle: { x: 12, y: -14, z: 26 },
    elements: (p) => [
      { t: 'R', a: 'A', b: 'W', r: 10 + 10000 * p.props.pos },
      { t: 'R', a: 'W', b: 'B', r: 10 + 10000 * (1 - p.props.pos) },
    ],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.leg(0, 0, 5, 0, -3).leg(P, 0, 5, P, -3).leg(2 * P, 0, 5, 2 * P, -3);
      iso.box(-6, -27, 30, -3, 2, 13, '#2456c4');
      iso.cyl(12, -14, 10.5, 13, 15, '#c9ced4');
      iso.cyl(12, -14, 8.5, 15, 26, '#32373d', { attrs: 'data-act="knob" style="cursor:grab"', topColor: '#474e56' });
      const [cx, cy] = iso.pt(12, -14, 26);
      iso.raw(`<line data-role="ind" x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="#f4f6f8" stroke-width="2.2" stroke-linecap="round" pointer-events="none"/>`, 12, -14, 26, { bias: 0.5 });
      return iso.out();
    },
    update(g, p) {
      const a = ((-135 + 270 * p.props.pos) * Math.PI) / 180;
      const [x, y] = at(p, 12 + 7.5 * Math.sin(a), -14 - 7.5 * Math.cos(a), 26);
      set(g, 'ind', 'x2', x.toFixed(1));
      set(g, 'ind', 'y2', y.toFixed(1));
    },
  },
  {
    type: 'ldr',
    label: 'Işık sensörü (LDR)',
    hint: 'Işık arttıkça direnç düşer',
    pins: [
      { id: '1', x: 0, y: 0, name: 'Uç 1' },
      { id: '2', x: P, y: 0, name: 'Uç 2' },
    ],
    box: [-6, -9, 24, 18],
    height: 20,
    layer: 3,
    defaults: { light: 0.5 },
    fields: [{ key: 'light', label: 'Işık', kind: 'range', min: 0, max: 1, step: 0.01 }],
    elements: (p) => [{ t: 'R', a: '1', b: '2', r: 500000 * Math.pow(0.001, p.props.light) }],
    svg(p) {
      const iso = new Iso(p.rot);
      iso.leg(0, 0, 12, 3, 0).leg(P, 0, 12, 9, 0);
      iso.cyl(6, 0, 7.5, 12, 15, '#d9772b');
      iso.plane(15, `<path d="M0.5 -4.5 h10 v3 h-9 v3 h9 v3 h-10" fill="none" stroke="#f6e3c5" stroke-width="1.2"/>`, [6, 0], { bias: 0.1 });
      iso.disc(6, 0, 7.5, 15, '#000', { attrs: 'data-role="shade" opacity="0.3" pointer-events="none"', bias: 0.3 });
      return iso.out();
    },
    update(g, p) {
      set(g, 'shade', 'opacity', (0.6 * (1 - p.props.light)).toFixed(2));
    },
  },
];

export { LED_COLORS, ledOptions, shade };

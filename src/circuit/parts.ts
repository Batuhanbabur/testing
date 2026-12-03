// Part library: geometry (pins on the 0.1" grid), artwork, electrical model
// and live visuals for every component.
import { P, type Part } from './model';
import type { Solved } from './solver';

export interface PinDef {
  id: string;
  x: number;
  y: number;
  name: string;
}

export type El =
  | { t: 'R'; a: string; b: string; r: number }
  | { t: 'D'; a: string; c: string; vf: number; key: string };

export interface Live {
  solved: Solved;
  neo: number; // onboard RGB colour
  running: boolean;
  dt: number; // seconds since last frame
  tone(partId: string, freq: number): void;
  warned: Set<string>;
}

export interface PropField {
  key: string;
  label: string;
  kind: 'select' | 'range';
  options?: [string | number, string][];
}

export interface PartDef {
  type: string;
  label: string;
  hint: string;
  pins: PinDef[];
  box: [number, number, number, number];
  layer: number; // lower is drawn first
  defaults: Record<string, any>;
  fields?: PropField[];
  internal?: string[][];
  rotatable?: boolean;
  shorts?(part: Part): string[][];
  elements?(part: Part): El[];
  svg(part: Part): string;
  update?(g: SVGGElement, part: Part, live: Live): void;
}

// --- tiny DOM helpers (only touch the DOM when a value really changes)
const cache = new WeakMap<Element, Record<string, string>>();
function set(g: Element, role: string, attr: string, value: string | number) {
  const el = role ? g.querySelector(`[data-role="${role}"]`) : g;
  if (!el) return;
  let c = cache.get(el);
  if (!c) cache.set(el, (c = {}));
  const v = String(value);
  if (c[attr] === v) return;
  c[attr] = v;
  el.setAttribute(attr, v);
}

const runtime = new Map<string, any>();
const rt = (id: string, init: () => any) => {
  let v = runtime.get(id);
  if (!v) runtime.set(id, (v = init()));
  return v;
};

const LED_COLORS: Record<string, { fill: string; vf: number; name: string }> = {
  red: { fill: '#ff3b3b', vf: 1.8, name: 'Kırmızı' },
  green: { fill: '#3ddc68', vf: 2.0, name: 'Yeşil' },
  yellow: { fill: '#ffd23b', vf: 1.9, name: 'Sarı' },
  blue: { fill: '#4d8dff', vf: 2.7, name: 'Mavi' },
  white: { fill: '#f4f7ff', vf: 2.8, name: 'Beyaz' },
};

const brightness = (amps: number) => Math.min(1, Math.sqrt(Math.max(0, amps) / 0.008));

// ---------------------------------------------------------------- ESP32-S3
const TOP = ['GND', 'TX', 'RX', '1', '2', '42', '41', '40', '39', '38', '37', '36', '35', '0', '45', '48', '47', '21', '20', '19', 'GND', 'GND'];
const BOTTOM = ['3V3', '3V3', 'RST', '4', '5', '6', '7', '15', '16', '17', '18', '8', '3', '46', '9', '10', '11', '12', '13', '14', '5V', 'GND'];
const ROW_GAP = 9 * P;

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
      name = `GPIO ${n}${n >= 1 && n <= 20 ? ' · ADC' : ''}${n === 48 ? ' · RGB LED' : ''}`;
    }
    pins.push({ id, x, y, name });
  };
  TOP.forEach((l, i) => add(l, i * P, 0));
  BOTTOM.forEach((l, i) => add(l, i * P, ROW_GAP));
  return pins;
}

function espSvg(): string {
  const pad = (x: number, y: number) =>
    `<rect x="${x - 3.5}" y="${y - 3.5}" width="7" height="7" rx="1" fill="#d8b24a"/><circle cx="${x}" cy="${y}" r="1.6" fill="#3b2f0f"/>`;
  const labels = (row: string[], y: number, anchor: string) =>
    row
      .map((l, i) => {
        const power = l === 'GND' || l === '3V3' || l === '5V';
        return `<text transform="translate(${i * P} ${y}) rotate(-90)" text-anchor="${anchor}" dominant-baseline="central" font-size="6.2" font-weight="600" fill="${power ? '#f3c969' : '#dfe6ee'}">${l}</text>`;
      })
      .join('');
  const pads = TOP.map((_, i) => pad(i * P, 0) + pad(i * P, ROW_GAP)).join('');
  return `
  <rect x="-26" y="-9" width="296" height="${ROW_GAP + 18}" rx="5" fill="#16191d" stroke="#05070a" stroke-width="1"/>
  <rect x="-6" y="-5.5" width="264" height="11" rx="1.5" fill="#0a0c0f"/>
  <rect x="-6" y="${ROW_GAP - 5.5}" width="264" height="11" rx="1.5" fill="#0a0c0f"/>
  ${pads}
  ${labels(TOP, 9, 'end')}
  ${labels(BOTTOM, ROW_GAP - 9, 'start')}
  <path d="M-22 34 h10 v10 h-8 v10 h8 v10 h-8 v10 h10" fill="none" stroke="#c9a23c" stroke-width="2"/>
  <rect x="-8" y="28" width="76" height="52" rx="2" fill="#b9bfc6" stroke="#7d848c"/>
  <rect x="-4" y="32" width="68" height="44" rx="1.5" fill="none" stroke="#9aa1a9" stroke-width="0.7"/>
  <text x="30" y="52" text-anchor="middle" font-size="7.5" font-weight="700" fill="#3c434b">ESP32-S3</text>
  <text x="30" y="63" text-anchor="middle" font-size="5.5" fill="#59616a">WROOM-1</text>
  <g>
    <rect x="96" y="33" width="12" height="9" rx="1.5" fill="#2a2e33" stroke="#4a5058"/><circle cx="102" cy="37.5" r="2.4" fill="#c8ccd1"/>
    <text x="102" y="50" text-anchor="middle" font-size="5" fill="#9aa3ad">BOOT</text>
    <rect x="96" y="63" width="12" height="9" rx="1.5" fill="#2a2e33" stroke="#4a5058"/><circle cx="102" cy="67.5" r="2.4" fill="#c8ccd1"/>
    <text x="102" y="80" text-anchor="middle" font-size="5" fill="#9aa3ad">RST</text>
  </g>
  <rect x="130" y="40" width="34" height="28" rx="2" fill="#0d0f12" stroke="#2c3138"/>
  <text x="147" y="56.5" text-anchor="middle" font-size="5" fill="#69727c">CP2102N</text>
  <circle data-role="neoglow" cx="190" cy="54" r="15" fill="#fff" opacity="0" filter="url(#glow)"/>
  <rect x="185" y="49" width="10" height="10" rx="1.5" fill="#e9ecef" stroke="#8b939c"/>
  <circle data-role="neo" cx="190" cy="54" r="3.2" fill="#30343a"/>
  <text x="190" y="68" text-anchor="middle" font-size="5" fill="#9aa3ad">RGB 48</text>
  <circle data-role="pwr" cx="214" cy="54" r="2.2" fill="#ff5a4f"/>
  <text x="214" y="68" text-anchor="middle" font-size="5" fill="#9aa3ad">PWR</text>
  <rect x="246" y="24" width="28" height="18" rx="3" fill="#c5cad0" stroke="#7d848c"/>
  <rect x="246" y="66" width="28" height="18" rx="3" fill="#c5cad0" stroke="#7d848c"/>
  <text x="238" y="35" text-anchor="end" font-size="5" fill="#9aa3ad">UART</text>
  <text x="238" y="77" text-anchor="end" font-size="5" fill="#9aa3ad">USB</text>`;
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

function bbInternal(): string[][] {
  const groups: string[][] = [];
  for (const [id] of BB_RAILS) groups.push(Array.from({ length: BB_COLS }, (_, x) => x).filter(railHas).map((x) => `${id}.${x}`));
  for (let x = 0; x < BB_COLS; x++) {
    groups.push(BB_ROWS.slice(0, 5).map(([r]) => `${r}.${x}`));
    groups.push(BB_ROWS.slice(5).map(([r]) => `${r}.${x}`));
  }
  return groups;
}

function bbSvg(): string {
  const W = (BB_COLS - 1) * P;
  let holes = '';
  for (const pin of BREADBOARD_PINS) holes += `M${pin.x - 2.3} ${pin.y - 2.3}h4.6v4.6h-4.6z`;
  const nums = Array.from({ length: BB_COLS }, (_, x) => x)
    .filter((x) => x === 0 || (x + 1) % 5 === 0)
    .map((x) => `<text x="${x * P}" y="${8.5 * P + 2}" text-anchor="middle" font-size="5.5" fill="#9a927f">${x + 1}</text>`)
    .join('');
  const letters = BB_ROWS.map(([r, y]) => `<text x="-11" y="${y * P + 2}" text-anchor="middle" font-size="5.5" fill="#9a927f">${r}</text>`).join('');
  const rail = (y: number, color: string) => `<line x1="-6" x2="${W + 6}" y1="${y}" y2="${y}" stroke="${color}" stroke-width="1.2" opacity="0.75"/>`;
  return `
  <rect x="-18" y="-16" width="${W + 36}" height="${17 * P + 32}" rx="6" fill="#ebe5d6" stroke="#bfb69f"/>
  <rect x="-18" y="${8.5 * P - 4}" width="${W + 36}" height="8" fill="#d8d0bc"/>
  ${rail(-7, '#d6453d')}${rail(P + 7, '#3767c9')}${rail(16 * P - 7, '#d6453d')}${rail(17 * P + 7, '#3767c9')}
  <text x="-11" y="2" text-anchor="middle" font-size="7" fill="#d6453d">+</text><text x="-11" y="${P + 2}" text-anchor="middle" font-size="7" fill="#3767c9">−</text>
  <text x="-11" y="${16 * P + 2}" text-anchor="middle" font-size="7" fill="#d6453d">+</text><text x="-11" y="${17 * P + 2}" text-anchor="middle" font-size="7" fill="#3767c9">−</text>
  ${nums}${letters}
  <path d="${holes}" fill="#3a352b"/>`;
}

// ---------------------------------------------------------------- small parts
const leg = (x1: number, y1: number, x2: number, y2: number) =>
  `<path d="M${x1} ${y1} L${x2} ${y2}" stroke="#b9bec4" stroke-width="2" stroke-linecap="round" fill="none"/>`;
const tip = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="2.2" fill="#8d9399"/>`;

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

const RES_VALUES = [100, 220, 330, 470, 1000, 2200, 4700, 10000, 47000, 100000];

const defs: PartDef[] = [
  {
    type: 'esp32s3',
    label: 'ESP32-S3 DevKitC-1',
    hint: 'Kart',
    pins: espPins(),
    box: [-28, -11, 304, ROW_GAP + 22],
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
    pins: [], // filled below
    box: [-20, -18, (BB_COLS - 1) * P + 40, 17 * P + 36],
    layer: 0,
    defaults: {},
    rotatable: false,
    internal: [],
    svg: bbSvg,
  },
  {
    type: 'led',
    label: 'LED',
    hint: 'Uzun bacak +',
    pins: [
      { id: 'A', x: 0, y: 0, name: 'Anot (+)' },
      { id: 'C', x: P, y: 0, name: 'Katot (−)' },
    ],
    box: [-7, -24, 26, 28],
    layer: 3,
    defaults: { color: 'red' },
    fields: [{ key: 'color', label: 'Renk', kind: 'select', options: Object.entries(LED_COLORS).map(([k, v]) => [k, v.name]) }],
    elements: (p) => [{ t: 'D', a: 'A', c: 'C', vf: LED_COLORS[p.props.color]?.vf ?? 1.8, key: 'd' }],
    svg(p) {
      const col = LED_COLORS[p.props.color]?.fill ?? '#ff3b3b';
      return `
      <circle data-role="glow" cx="6" cy="-12" r="19" fill="${col}" opacity="0" filter="url(#glow)"/>
      ${leg(0, 0, 2, -6)}${leg(P, 0, 10, -6)}
      <path d="M6 -22 A10 10 0 1 0 13.6 -5.5 L13.6 -18.5 A10 10 0 0 0 6 -22 Z" fill="${col}" fill-opacity="0.55" stroke="${col}" stroke-width="1.2" data-role="dome"/>
      <path d="M0 -14 A6.5 6.5 0 0 1 5 -18.5" stroke="#fff" stroke-opacity="0.65" stroke-width="1.5" fill="none" stroke-linecap="round"/>
      <text x="-5.5" y="3" font-size="6.5" font-weight="700" fill="#e9eef2" text-anchor="middle">+</text>
      ${tip(0, 0)}${tip(P, 0)}`;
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
    box: [-5, -28, 46, 34],
    layer: 3,
    defaults: {},
    elements: () => [
      { t: 'D', a: 'R', c: 'COM', vf: 1.9, key: 'r' },
      { t: 'D', a: 'G', c: 'COM', vf: 2.6, key: 'g' },
      { t: 'D', a: 'B', c: 'COM', vf: 2.7, key: 'b' },
    ],
    svg: () => `
      <circle data-role="glow" cx="18" cy="-14" r="22" fill="#fff" opacity="0" filter="url(#glow)"/>
      ${leg(0, 0, 11, -7)}${leg(P, 0, 16, -6)}${leg(2 * P, 0, 20, -6)}${leg(3 * P, 0, 25, -7)}
      <circle cx="18" cy="-14" r="11.5" fill="#eef2f6" fill-opacity="0.75" stroke="#cfd6dd" stroke-width="1.2" data-role="dome"/>
      <path d="M11 -16 A7.5 7.5 0 0 1 16.5 -21.5" stroke="#fff" stroke-opacity="0.75" stroke-width="1.5" fill="none" stroke-linecap="round"/>
      <text x="${P}" y="9.5" font-size="6" font-weight="700" fill="#e9eef2" text-anchor="middle">−</text>
      ${tip(0, 0)}${tip(P, 0)}${tip(2 * P, 0)}${tip(3 * P, 0)}`,
    update(g, p, live) {
      const ch = (k: string) => brightness(live.solved.ledI.get(`${p.id}:${k}`) ?? 0);
      const [r, gr, b] = [ch('r'), ch('g'), ch('b')];
      const peak = Math.max(r, gr, b);
      if (peak < 0.02) {
        set(g, 'glow', 'opacity', 0);
        set(g, 'dome', 'fill', '#eef2f6');
        return;
      }
      const col = `rgb(${Math.round((r / peak) * 255)},${Math.round((gr / peak) * 255)},${Math.round((b / peak) * 255)})`;
      set(g, 'glow', 'fill', col);
      set(g, 'glow', 'opacity', (peak * 0.95).toFixed(2));
      set(g, 'dome', 'fill', col);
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
    box: [-4, -9, 4 * P + 8, 18],
    layer: 3,
    defaults: { ohms: 220 },
    fields: [{ key: 'ohms', label: 'Değer', kind: 'select', options: RES_VALUES.map((r) => [r, fmtOhm(r)]) }],
    elements: (p) => [{ t: 'R', a: '1', b: '2', r: Number(p.props.ohms) || 220 }],
    svg(p) {
      const [b1, b2, b3, b4] = bands(Number(p.props.ohms) || 220);
      return `
      ${leg(0, 0, 4 * P, 0)}
      <rect x="11" y="-5.5" width="26" height="11" rx="4" fill="#d9bd8f" stroke="#a88a5c" stroke-width="0.8"/>
      <rect x="15" y="-5.5" width="2.6" height="11" fill="${b1}"/><rect x="19.5" y="-5.5" width="2.6" height="11" fill="${b2}"/>
      <rect x="24" y="-5.5" width="2.6" height="11" fill="${b3}"/><rect x="31" y="-5.5" width="2.6" height="11" fill="${b4}"/>
      ${tip(0, 0)}${tip(4 * P, 0)}`;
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
    box: [-7, -5, 38, 46],
    layer: 3,
    defaults: {},
    internal: [['1a', '1b'], ['2a', '2b']],
    shorts: (p) => (p.props.pressed ? [['1a', '2a']] : []),
    svg: () => `
      ${leg(0, 0, 0, 6)}${leg(2 * P, 0, 2 * P, 6)}${leg(0, 3 * P, 0, 30)}${leg(2 * P, 3 * P, 2 * P, 30)}
      <rect x="-4" y="2" width="32" height="32" rx="3" fill="#30353b" stroke="#14171a"/>
      <rect x="-1" y="5" width="26" height="26" rx="2" fill="#c3c8ce"/>
      <circle cx="1.5" cy="7.5" r="1.3" fill="#8a9097"/><circle cx="22.5" cy="7.5" r="1.3" fill="#8a9097"/>
      <circle cx="1.5" cy="28.5" r="1.3" fill="#8a9097"/><circle cx="22.5" cy="28.5" r="1.3" fill="#8a9097"/>
      <circle data-act="press" data-role="cap" cx="12" cy="18" r="9" fill="#e5484d" stroke="#8f2428" stroke-width="1.2" style="cursor:pointer"/>
      ${tip(0, 0)}${tip(2 * P, 0)}${tip(0, 3 * P)}${tip(2 * P, 3 * P)}`,
    update(g, p) {
      set(g, 'cap', 'r', p.props.pressed ? 7.6 : 9);
      set(g, 'cap', 'fill', p.props.pressed ? '#b3353a' : '#e5484d');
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
    box: [-9, -26, 42, 30],
    layer: 3,
    defaults: { pos: 0 },
    shorts: (p) => [[p.props.pos ? 'B' : 'A', 'COM']],
    svg: () => `
      ${leg(0, 0, 0, -8)}${leg(P, 0, P, -8)}${leg(2 * P, 0, 2 * P, -8)}
      <rect x="-6" y="-23" width="36" height="16" rx="2" fill="#23272c" stroke="#0e1012"/>
      <rect x="-2" y="-19" width="28" height="8" rx="1.5" fill="#0c0e10"/>
      <rect data-act="toggle" data-role="knob" x="-2" y="-21" width="14" height="12" rx="1.5" fill="#cfd4d9" stroke="#80868d" style="cursor:pointer"/>
      ${tip(0, 0)}${tip(P, 0)}${tip(2 * P, 0)}`,
    update(g, p) {
      set(g, 'knob', 'x', p.props.pos ? 12 : -2);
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
    box: [-11, -52, 46, 56],
    layer: 3,
    defaults: { pos: 0.5 },
    elements: (p) => [
      { t: 'R', a: 'A', b: 'W', r: 10 + 10000 * p.props.pos },
      { t: 'R', a: 'W', b: 'B', r: 10 + 10000 * (1 - p.props.pos) },
    ],
    svg: () => `
      ${leg(0, 0, 0, -10)}${leg(P, 0, P, -10)}${leg(2 * P, 0, 2 * P, -10)}
      <rect x="-8" y="-49" width="40" height="40" rx="4" fill="#2456c4" stroke="#163a8a"/>
      <circle cx="12" cy="-29" r="15.5" fill="#1a1d21" stroke="#0b0d0f"/>
      <g data-role="knob" transform="rotate(0 12 -29)">
        <circle data-act="knob" cx="12" cy="-29" r="13" fill="#3b4148" stroke="#5b636c" style="cursor:grab"/>
        <rect x="10.6" y="-41" width="2.8" height="10" rx="1.2" fill="#f4f6f8" pointer-events="none"/>
      </g>
      ${tip(0, 0)}${tip(P, 0)}${tip(2 * P, 0)}`,
    update(g, p) {
      set(g, 'knob', 'transform', `rotate(${(-135 + 270 * p.props.pos).toFixed(1)} 12 -29)`);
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
    box: [-8, -34, 28, 38],
    layer: 3,
    defaults: { light: 0.5 },
    fields: [{ key: 'light', label: 'Işık', kind: 'range' }],
    elements: (p) => [{ t: 'R', a: '1', b: '2', r: 500000 * Math.pow(0.001, p.props.light) }],
    svg: () => `
      ${leg(0, 0, 2, -10)}${leg(P, 0, 10, -10)}
      <circle cx="6" cy="-20" r="11" fill="#d9772b" stroke="#8a4612"/>
      <path d="M-1 -25 h11 v3.4 h-8 v3.4 h8 v3.4 h-8 v3.4 h11" fill="none" stroke="#f6e3c5" stroke-width="1.3"/>
      <circle data-role="shade" cx="6" cy="-20" r="11" fill="#000" opacity="0.3" pointer-events="none"/>
      ${tip(0, 0)}${tip(P, 0)}`,
    update(g, p) {
      set(g, 'shade', 'opacity', (0.55 * (1 - p.props.light)).toFixed(2));
    },
  },
  {
    type: 'buzzer',
    label: 'Buzzer',
    hint: 'Pasif · tone()/PWM ile öter',
    pins: [
      { id: '+', x: 0, y: 0, name: 'Artı (+)' },
      { id: '-', x: 3 * P, y: 0, name: 'Eksi (−)' },
    ],
    box: [-6, -48, 48, 52],
    layer: 3,
    defaults: {},
    elements: () => [{ t: 'R', a: '+', b: '-', r: 1000 }],
    svg: () => `
      ${leg(0, 0, 6, -10)}${leg(3 * P, 0, 30, -10)}
      <circle cx="18" cy="-26" r="20" fill="#17191c" stroke="#000"/>
      <circle cx="18" cy="-26" r="15" fill="none" stroke="#2c3036" stroke-width="1.5"/>
      <circle cx="18" cy="-26" r="3" fill="#000"/>
      <text x="1" y="-3" font-size="6" font-weight="700" fill="#e9eef2" text-anchor="middle">+</text>
      <g data-role="waves" opacity="0" fill="none" stroke="#f2b233" stroke-width="1.6" stroke-linecap="round">
        <path d="M40 -34 q5 8 0 16"/><path d="M45 -39 q8 13 0 26"/>
      </g>
      ${tip(0, 0)}${tip(3 * P, 0)}`,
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
    pins: [
      { id: 'GND', x: 0, y: 0, name: 'GND (kahverengi)' },
      { id: 'V+', x: P, y: 0, name: 'V+ (kırmızı, 5V)' },
      { id: 'SIG', x: 2 * P, y: 0, name: 'Sinyal (turuncu)' },
    ],
    box: [-26, -108, 76, 116],
    layer: 3,
    defaults: {},
    elements: () => [
      { t: 'R', a: 'V+', b: 'GND', r: 500 },
      { t: 'R', a: 'SIG', b: 'GND', r: 100000 },
    ],
    svg: () => `
      <path d="M0 -6 C0 -20 6 -22 6 -38" stroke="#6b4423" stroke-width="2.6" fill="none"/>
      <path d="M12 -6 V-38" stroke="#d63a2f" stroke-width="2.6" fill="none"/>
      <path d="M24 -6 C24 -20 18 -22 18 -38" stroke="#f08a24" stroke-width="2.6" fill="none"/>
      <rect x="-5" y="-7" width="34" height="13" rx="1.5" fill="#1b1e22" stroke="#000"/>
      ${tip(0, 0)}${tip(P, 0)}${tip(2 * P, 0)}
      <rect x="-24" y="-80" width="72" height="12" rx="2" fill="#2d63c8" stroke="#1b3f86"/>
      <circle cx="-18" cy="-74" r="2.4" fill="#0f1114"/><circle cx="42" cy="-74" r="2.4" fill="#0f1114"/>
      <rect x="-14" y="-100" width="52" height="62" rx="4" fill="#3272e0" stroke="#1b3f86"/>
      <text x="12" y="-44" text-anchor="middle" font-size="6" font-weight="700" fill="#cfe0ff">SG90</text>
      <circle cx="12" cy="-76" r="13" fill="#2a61c4" stroke="#1b3f86"/>
      <g data-role="horn" transform="rotate(0 12 -76)">
        <rect x="8" y="-106" width="8" height="38" rx="4" fill="#f4f6f8" stroke="#aab1b9"/>
        <circle cx="12" cy="-100" r="1.2" fill="#aab1b9"/><circle cx="12" cy="-93" r="1.2" fill="#aab1b9"/><circle cx="12" cy="-86" r="1.2" fill="#aab1b9"/>
      </g>
      <circle cx="12" cy="-76" r="3" fill="#aab1b9" stroke="#6d747c"/>`,
    update(g, p, live) {
      const st = rt(p.id, () => ({ angle: 90, target: 90 }));
      const s = live.solved;
      const powered = s.v(p.id, 'V+') - s.v(p.id, 'GND') > 3;
      const pwm = s.pwmAt(p.id, 'SIG');
      if (powered && pwm && pwm.freq >= 40 && pwm.freq <= 400) {
        const us = (pwm.duty / 65535 / pwm.freq) * 1e6;
        if (us >= 400 && us <= 2600) st.target = Math.max(0, Math.min(180, ((us - 500) / 2000) * 180));
      }
      if (powered) {
        const maxStep = 500 * live.dt; // about 0.36 s for a full sweep
        st.angle += Math.max(-maxStep, Math.min(maxStep, st.target - st.angle));
      }
      set(g, 'horn', 'transform', `rotate(${(st.angle - 90).toFixed(1)} 12 -76)`);
    },
  },
];

const BREADBOARD_PINS = bbPins();
const bb = defs.find((d) => d.type === 'breadboard')!;
bb.pins = BREADBOARD_PINS;
bb.internal = bbInternal();

export const PARTS: Record<string, PartDef> = Object.fromEntries(defs.map((d) => [d.type, d]));
export const PALETTE = ['breadboard', 'led', 'rgbled', 'resistor', 'button', 'switch', 'pot', 'ldr', 'buzzer', 'servo'];
export const servoAngle = (id: string): number | undefined => runtime.get(id)?.angle;

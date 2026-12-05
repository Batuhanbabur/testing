// Behavioural circuit solver.
//
// 1. Nets: pins are joined by wires, by sitting on the same grid point
//    (a part plugged into a breadboard hole or straight onto a header pin),
//    by breadboard strips, and by closed switches.
// 2. Voltages: a small nodal analysis with resistors, stiff sources (rails,
//    GPIO outputs, pull-ups) and piecewise-linear LEDs. PWM is handled by
//    solving each distinct on/off combination of the PWM pins and weighting
//    by how long it lasts, which gives correct LED dimming.
import { VDD } from '../sim/shared';
import { toWorld, type Circuit, type Part } from './model';
import { PARTS } from './library';
import { PIN_NOTES, isAdc2 } from './pins';
import type { El } from './parts';

export interface GpioDrive {
  mode: number; // MODE_* from shared.ts
  level: number;
  freq: number; // PWM Hz, 0 = plain level
  duty: number; // 0..65535
  wasRead: boolean;
  /** the program called analogRead / ADC.read on this pin */
  analogRead?: boolean;
}

export interface Warning {
  part?: string;
  text: string;
  /** 'info' = worth knowing before building it for real; default is a fault in the circuit */
  level?: 'info';
}

export interface Pwm {
  freq: number;
  duty: number;
}

export interface Solved {
  /** average voltage at a part pin */
  v(part: string, pin: string): number;
  /** average LED current in amps, by `${partId}:${key}` */
  ledI: Map<string, number>;
  /** min/max over the PWM cycle of V(a) - V(b) */
  swing(part: string, a: string, b: string): [number, number];
  /** PWM signal of a GPIO that shares a net with this pin, if any */
  pwmAt(part: string, pin: string): Pwm | null;
  anyPwm: Pwm | null;
  gpio: { mv: number; floating: boolean; busy: boolean }[];
  /** true when nothing drives this pin (it is not connected to a source, even through parts) */
  floating(part: string, pin: string): boolean;
  warnings: Warning[];
  sameNet(a: [string, string], b: [string, string]): boolean;
  /** number of the GPIO wired to this pin, or -1 */
  gpioAt(part: string, pin: string): number;
}

const G_MIN = 1e-10;
const R_GPIO = 30; // output impedance of a GPIO
const R_PULL = 45000;
const R_RAIL = 0.05;
const LED_RD = 10;

interface Topology {
  key: string;
  /** nets that reach a real component (not just the board or a breadboard strip) */
  busy: Set<number>;
  termIndex: Map<string, number>; // `${part}:${pin}` -> terminal
  parent: Int32Array;
}

const ledStates = new Map<string, boolean>();
let topoCache: Topology | null = null;

function find(p: Int32Array, i: number): number {
  while (p[i] !== i) {
    p[i] = p[p[i]];
    i = p[i];
  }
  return i;
}

function buildTopology(c: Circuit, version: number): Topology {
  // dynamic switches are part of the key so that pressing a button rebuilds nets
  let key = String(version);
  for (const part of c.parts) {
    const def = PARTS[part.type];
    if (def?.shorts) key += `|${part.id}:${JSON.stringify(def.shorts(part))}`;
  }
  if (topoCache && topoCache.key === key) return topoCache;

  const termIndex = new Map<string, number>();
  const at = new Map<number, number>(); // packed grid position -> first terminal there
  const pairs: [number, number][] = [];
  let n = 0;
  for (const part of c.parts) {
    const def = PARTS[part.type];
    if (!def) continue;
    for (const pin of def.pins) {
      const idx = n++;
      termIndex.set(`${part.id}:${pin.id}`, idx);
      const [wx, wy] = toWorld(part, pin.x, pin.y);
      const pos = (Math.round(wx) + 100000) * 262144 + (Math.round(wy) + 100000);
      const other = at.get(pos);
      if (other === undefined) at.set(pos, idx);
      else pairs.push([other, idx]);
    }
    const groups = [...(def.internal ?? []), ...(def.shorts?.(part) ?? [])];
    for (const g of groups) {
      const first = termIndex.get(`${part.id}:${g[0]}`)!;
      for (let i = 1; i < g.length; i++) pairs.push([first, termIndex.get(`${part.id}:${g[i]}`)!]);
    }
  }
  for (const w of c.wires) {
    const a = termIndex.get(`${w.a.part}:${w.a.pin}`);
    const b = termIndex.get(`${w.b.part}:${w.b.pin}`);
    if (a !== undefined && b !== undefined) pairs.push([a, b]);
  }
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  for (const [a, b] of pairs) {
    const ra = find(parent, a);
    const rb = find(parent, b);
    if (ra !== rb) parent[rb] = ra;
  }
  const busy = new Set<number>();
  for (const part of c.parts) {
    if (part.type === 'esp32s3' || part.type === 'breadboard') continue;
    for (const pin of PARTS[part.type]?.pins ?? []) {
      const t = termIndex.get(`${part.id}:${pin.id}`);
      if (t !== undefined) busy.add(find(parent, t));
    }
  }
  topoCache = { key, termIndex, parent, busy };
  return topoCache;
}

/** Solve A x = b in place (dense, partial pivoting). */
function gauss(a: Float64Array, n: number, x: Float64Array) {
  const w = n + 1;
  for (let col = 0; col < n; col++) {
    let piv = col;
    let best = Math.abs(a[col * w + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(a[r * w + col]);
      if (v > best) {
        best = v;
        piv = r;
      }
    }
    if (piv !== col) {
      for (let k = col; k < w; k++) {
        const t = a[col * w + k];
        a[col * w + k] = a[piv * w + k];
        a[piv * w + k] = t;
      }
    }
    const d = a[col * w + col] || 1e-30;
    for (let r = col + 1; r < n; r++) {
      const f = a[r * w + col] / d;
      if (f === 0) continue;
      for (let k = col; k < w; k++) a[r * w + k] -= f * a[col * w + k];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = a[r * w + n];
    for (let k = r + 1; k < n; k++) s -= a[r * w + k] * x[k];
    x[r] = s / (a[r * w + r] || 1e-30);
  }
}

interface Source {
  n: number; // node, -1 = ground
  g: number;
  v: number;
  pwmDuty?: number; // if set, v applies while phase < duty, else 0
  tag: string; // '3V3' | '5V' | 'G<n>' | 'pull<n>'
}

export function solve(c: Circuit, version: number, gpio: GpioDrive[] | null): Solved {
  const topo = buildTopology(c, version);
  const { termIndex, parent } = topo;
  const board = c.parts.find((p) => p.type === 'esp32s3');
  const root = (part: string, pin: string) => {
    const t = termIndex.get(`${part}:${pin}`);
    return t === undefined ? -1 : find(parent, t);
  };
  const gndRoot = board ? root(board.id, 'GND1') : -2;

  // --- nodes
  const nodeOf = new Map<number, number>();
  const node = (part: string, pin: string): number => {
    const r = root(part, pin);
    if (r === gndRoot) return -1;
    let n = nodeOf.get(r);
    if (n === undefined) {
      n = nodeOf.size;
      nodeOf.set(r, n);
    }
    return n;
  };

  // --- elements
  const res: [number, number, number][] = []; // a, b, conductance
  const leds: { a: number; c: number; vf: number; key: string; part: string }[] = [];
  const mos: { g: number; d: number; s: number; key: string }[] = [];
  const outs: Source[] = [];
  const r33 = board ? root(board.id, '3V3a') : -3;
  const r5 = board ? root(board.id, '5V') : -3;
  for (const part of c.parts) {
    const els: El[] = PARTS[part.type]?.elements?.(part) ?? [];
    for (const e of els) {
      if (e.t === 'R') res.push([node(part.id, e.a), node(part.id, e.b), 1 / Math.max(e.r, 1e-3)]);
      else if (e.t === 'D') leds.push({ a: node(part.id, e.a), c: node(part.id, e.c), vf: e.vf, key: `${part.id}:${e.key}`, part: part.id });
      else if (e.t === 'M') mos.push({ g: node(part.id, e.g), d: node(part.id, e.d), s: node(part.id, e.s), key: `${part.id}:${e.key}` });
      else {
        // a module output only drives when the module is powered from a rail
        const vr = root(part.id, e.vcc);
        const rail = vr === r33 ? VDD : vr === r5 ? 5 : 0;
        if (rail && root(part.id, e.gnd) === gndRoot)
          outs.push({ n: node(part.id, e.a), g: 1 / e.rs, v: e.v ?? (e.ratio ?? 0) * rail, tag: `m:${part.id}:${e.a}` });
      }
    }
  }

  const warnings: Warning[] = [];
  const sources: Source[] = outs;
  const gpioByRoot = new Map<number, number>();
  const gpioNode: number[] = [];
  let anyPwm: Pwm | null = null;
  const pwmByRoot = new Map<number, Pwm>();
  if (board) {
    const def = PARTS.esp32s3;
    sources.push({ n: node(board.id, '3V3a'), g: 1 / R_RAIL, v: VDD, tag: '3V3' });
    sources.push({ n: node(board.id, '5V'), g: 1 / R_RAIL, v: 5, tag: '5V' });
    if (root(board.id, '3V3a') === root(board.id, '5V'))
      warnings.push({ part: board.id, text: '3V3 ve 5V birbirine bağlı' });
    for (const pin of def.pins) {
      if (pin.id[0] !== 'G' || pin.id[1] === 'N') continue;
      const num = Number(pin.id.slice(1));
      const n = node(board.id, pin.id);
      gpioNode[num] = n;
      if (!gpioByRoot.has(root(board.id, pin.id))) gpioByRoot.set(root(board.id, pin.id), num);
      const d = gpio?.[num];
      if (!d) continue;
      if (d.mode === 1) {
        if (d.freq > 0 && d.duty > 0 && d.duty < 65535) {
          sources.push({ n, g: 1 / R_GPIO, v: VDD, pwmDuty: d.duty / 65535, tag: pin.id });
          const pwm = { freq: d.freq, duty: d.duty };
          anyPwm ??= pwm;
          pwmByRoot.set(root(board.id, pin.id), pwm);
        } else {
          const high = d.freq > 0 ? d.duty >= 65535 : d.level !== 0;
          sources.push({ n, g: 1 / R_GPIO, v: high ? VDD : 0, tag: pin.id });
        }
      } else if (d.mode === 2) sources.push({ n, g: 1 / R_PULL, v: VDD, tag: `pull${num}` });
      else if (d.mode === 3) sources.push({ n, g: 1 / R_PULL, v: 0, tag: `pull${num}` });
    }
  }

  // --- PWM phases: boundaries are the distinct duties
  const cuts = [...new Set(sources.filter((s) => s.pwmDuty !== undefined).map((s) => s.pwmDuty!))].sort((a, b) => a - b);
  const bounds = [0, ...cuts, 1];
  const n = nodeOf.size;
  const w = n + 1;
  const A = new Float64Array(n * w);
  const x = new Float64Array(n);
  const avg = new Float64Array(n);
  const phaseV: Float64Array[] = [];
  const ledI = new Map<string, number>();
  const srcI = new Map<string, number>();
  const on = leds.map((l) => ledStates.get(l.key) ?? false);
  const mon = mos.map((m) => ledStates.get(m.key) ?? false);

  for (let ph = 0; ph + 1 < bounds.length; ph++) {
    const weight = bounds[ph + 1] - bounds[ph];
    const mid = (bounds[ph] + bounds[ph + 1]) / 2;
    const srcV = sources.map((s) => (s.pwmDuty === undefined ? s.v : mid < s.pwmDuty ? s.v : 0));
    for (let iter = 0; iter < 40; iter++) {
      A.fill(0);
      for (let i = 0; i < n; i++) A[i * w + i] = G_MIN;
      const stamp = (a: number, b: number, g: number) => {
        if (a >= 0) A[a * w + a] += g;
        if (b >= 0) A[b * w + b] += g;
        if (a >= 0 && b >= 0) {
          A[a * w + b] -= g;
          A[b * w + a] -= g;
        }
      };
      for (const [a, b, g] of res) stamp(a, b, g);
      sources.forEach((s, i) => {
        if (s.n >= 0) {
          A[s.n * w + s.n] += s.g;
          A[s.n * w + n] += s.g * srcV[i];
        }
      });
      leds.forEach((l, i) => {
        if (!on[i]) return stamp(l.a, l.c, 1e-9);
        const g = 1 / LED_RD;
        stamp(l.a, l.c, g);
        if (l.a >= 0) A[l.a * w + n] += l.vf * g;
        if (l.c >= 0) A[l.c * w + n] -= l.vf * g;
      });
      mos.forEach((m, i) => {
        stamp(m.d, m.s, mon[i] ? 20 : 1e-9);
        stamp(m.g, m.s, 1e-6);
      });
      if (n) gauss(A, n, x);
      let changed = false;
      mos.forEach((m, i) => {
        const vgs = (m.g >= 0 ? x[m.g] : 0) - (m.s >= 0 ? x[m.s] : 0);
        const want = mon[i] ? vgs > 1.5 : vgs > 2;
        if (want !== mon[i]) {
          mon[i] = want;
          changed = true;
        }
      });
      leds.forEach((l, i) => {
        const vd = (l.a >= 0 ? x[l.a] : 0) - (l.c >= 0 ? x[l.c] : 0);
        const want = on[i] ? vd - l.vf > -1e-9 : vd > l.vf + 1e-6;
        if (want !== on[i]) {
          on[i] = want;
          changed = true;
        }
      });
      if (!changed) break;
    }
    phaseV.push(Float64Array.from(x));
    for (let i = 0; i < n; i++) avg[i] += weight * x[i];
    leds.forEach((l, i) => {
      if (!on[i]) return;
      const vd = (l.a >= 0 ? x[l.a] : 0) - (l.c >= 0 ? x[l.c] : 0);
      ledI.set(l.key, (ledI.get(l.key) ?? 0) + weight * Math.max(0, (vd - l.vf) / LED_RD));
    });
    sources.forEach((s, i) => {
      const cur = Math.abs((srcV[i] - (s.n >= 0 ? x[s.n] : 0)) * s.g);
      srcI.set(s.tag, (srcI.get(s.tag) ?? 0) + weight * cur);
    });
  }
  leds.forEach((l, i) => ledStates.set(l.key, on[i]));
  mos.forEach((m, i) => ledStates.set(m.key, mon[i]));

  // --- which nodes are actually driven (reachable from a source or ground)?
  const driven = new Uint8Array(n);
  const adj: number[][] = Array.from({ length: n }, () => []);
  const queue: number[] = [];
  const link = (a: number, b: number) => {
    if (a >= 0 && b >= 0) {
      adj[a].push(b);
      adj[b].push(a);
    } else if (a >= 0) queue.push(a);
    else if (b >= 0) queue.push(b);
  };
  for (const [a, b] of res) link(a, b);
  leds.forEach((l, i) => on[i] && link(l.a, l.c));
  mos.forEach((m, i) => {
    link(m.g, m.s);
    if (mon[i]) link(m.d, m.s);
  });
  for (const s of sources) if (s.n >= 0) queue.push(s.n);
  while (queue.length) {
    const k = queue.pop()!;
    if (driven[k]) continue;
    driven[k] = 1;
    for (const m of adj[k]) if (!driven[m]) queue.push(m);
  }

  // --- warnings
  const mA = (a: number) => `${Math.round(a * 1000)} mA`;
  if (board) {
    for (const rail of ['3V3', '5V']) {
      const i = srcI.get(rail) ?? 0;
      if (i > 0.5)
        warnings.push({ part: board.id, text: `Kısa devre: ${rail} hattı GND'ye çok düşük dirençle bağlı` });
    }
    for (const [tag, i] of srcI) {
      if (tag[0] === 'G' && i > 0.04)
        warnings.push({ part: board.id, text: `GPIO ${tag.slice(1)} aşırı akım veriyor (${mA(i)}, sınır 40 mA)` });
    }
    gpioNode.forEach((nd, num) => {
      if (nd >= 0 && avg[nd] > 3.6)
        warnings.push({ part: board.id, text: `GPIO ${num} pinine ${avg[nd].toFixed(1)} V geliyor (en fazla 3.3 V)` });
    });
  }
  const seen = new Set<string>();
  for (const l of leds) {
    const i = ledI.get(l.key) ?? 0;
    if (i > 0.03 && !seen.has(l.part)) {
      seen.add(l.part);
      warnings.push({ part: l.part, text: `LED'den ${mA(i)} geçiyor, yanar. Seri direnç ekle (ör. 220 Ω)` });
    }
  }

  const vNode = (nd: number) => (nd >= 0 ? avg[nd] : 0);
  // lookups after solving must not create nodes
  const known = (part: string, pin: string): number => {
    const r = root(part, pin);
    return r === gndRoot ? -1 : nodeOf.get(r) ?? -1;
  };
  const gpioOut = gpioNode.map((nd, num) => {
    const floating = nd >= 0 && !driven[nd];
    const d = gpio?.[num];
    if (floating && d && d.mode === 0 && d.wasRead && board)
      warnings.push({
        part: board.id,
        text: `GPIO ${num} okunuyor ama boşta (hiçbir yere bağlı değil). INPUT_PULLUP kullan ya da direnç bağla`,
      });
    const busy = !!board && topo.busy.has(root(board.id, `G${num}`));
    const note = PIN_NOTES[num];
    // the onboard LED pin only matters once something else is hung on it
    if (note && board && (busy || (num !== 48 && d && (d.mode !== 0 || d.wasRead))))
      warnings.push({ part: board.id, level: 'info', text: `GPIO ${num}: ${note.text}` });
    if (d?.analogRead && isAdc2(num) && board)
      warnings.push({
        part: board.id,
        level: 'info',
        text: `GPIO ${num} ADC2'ye bağlı: Wi-Fi açıkken analog okuma çalışmaz. Wi-Fi kullanacaksan GPIO 1-10 arasından seç`,
      });
    return { mv: Math.round(Math.max(0, Math.min(VDD, vNode(nd))) * 1000), floating, busy };
  });

  return {
    v: (part, pin) => vNode(known(part, pin)),
    ledI,
    swing(part, a, b) {
      const na = known(part, a);
      const nb = known(part, b);
      let lo = Infinity;
      let hi = -Infinity;
      for (const pv of phaseV) {
        const d = (na >= 0 ? pv[na] : 0) - (nb >= 0 ? pv[nb] : 0);
        lo = Math.min(lo, d);
        hi = Math.max(hi, d);
      }
      return [lo, hi];
    },
    pwmAt: (part, pin) => pwmByRoot.get(root(part, pin)) ?? null,
    anyPwm,
    gpio: gpioOut,
    warnings,
    floating(part, pin) {
      const r = root(part, pin);
      if (r < 0) return true;
      if (r === gndRoot) return false;
      const nd = nodeOf.get(r);
      return nd === undefined || !driven[nd];
    },
    gpioAt: (part, pin) => gpioByRoot.get(root(part, pin)) ?? -1,
    sameNet: (a, b) => root(a[0], a[1]) === root(b[0], b[1]) && root(a[0], a[1]) >= 0,
  };
}

/** Every electrical net as a list of [partId, pinId], for wiring tables. */
export function nets(c: Circuit, version: number): [string, string][][] {
  const { termIndex, parent } = buildTopology(c, version);
  const groups = new Map<number, [string, string][]>();
  for (const [key, t] of termIndex) {
    const i = key.indexOf(':');
    const r = find(parent, t);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = []));
    g.push([key.slice(0, i), key.slice(i + 1)]);
  }
  return [...groups.values()];
}

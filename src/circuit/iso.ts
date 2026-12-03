// Isometric drawing kit. Parts describe themselves with a few 3D primitives
// (boxes, cylinders, details painted on horizontal faces) in their own local
// grid coordinates; this turns them into SVG, taking the part's rotation into
// account and ordering primitives back to front.
//
// Axes: x and y span the tabletop (the same grid the circuit model uses),
// z points up. Larger x + y is nearer to the viewer.
import type { Rot } from './model';

export const KX = 0.866; // cos 30°
export const KY = 0.5; // sin 30°

// The same drawing code serves two views: isometric, and straight down from
// above ("kuşbakışı"), where heights collapse and every label faces the viewer.
let top = false;
export const isTop = () => top;
export function setTop(v: boolean) {
  top = v;
}
/** radii of the ellipse a horizontal circle of radius r projects to */
export const ex = (r: number) => (top ? r : r * 1.2247);
export const ey = (r: number) => (top ? r : r * 0.7071);

export function proj(x: number, y: number, z = 0): [number, number] {
  return top ? [x, y] : [(x - y) * KX, (x + y) * KY - z];
}

/** Screen point -> tabletop point, assuming it lies at height z. */
export function unproj(sx: number, sy: number, z = 0): [number, number] {
  if (top) return [sx, sy];
  const a = sx / KX;
  const b = (sy + z) / KY;
  return [(a + b) / 2, (b - a) / 2];
}

export function rotate(rot: Rot, x: number, y: number): [number, number] {
  switch (rot) {
    case 90: return [-y, x];
    case 180: return [-x, -y];
    case 270: return [y, -x];
    default: return [x, y];
  }
}

/** Multiply a #rrggbb colour's brightness; k > 1 moves towards white. */
export function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => {
    const out = k <= 1 ? v * k : v + (255 - v) * (k - 1);
    return Math.max(0, Math.min(255, Math.round(out)));
  };
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

const f = (v: number) => (Math.round(v * 100) / 100).toString();

interface Opts {
  /** extra attributes for the wrapping element, e.g. data-role="x" */
  attrs?: string;
  /** draw before everything else in the part (a PCB that carries the other pieces) */
  base?: boolean;
  /** added to the depth key, to nudge ordering */
  bias?: number;
  stroke?: string;
}

export class Iso {
  private items: { key: number; svg: string }[] = [];

  constructor(public rot: Rot = 0) {}

  /** local 3D -> screen */
  pt(x: number, y: number, z = 0): [number, number] {
    const [rx, ry] = rotate(this.rot, x, y);
    return proj(rx, ry, z);
  }

  private s(x: number, y: number, z = 0) {
    const [sx, sy] = this.pt(x, y, z);
    return `${f(sx)},${f(sy)}`;
  }

  private depth(x: number, y: number, z: number) {
    const [rx, ry] = rotate(this.rot, x, y);
    // from above, whatever is higher simply covers what is lower
    return top ? z + (rx + ry) * 1e-4 : rx + ry + z * 0.02;
  }

  private push(key: number, svg: string, o?: Opts) {
    // base pieces (a PCB and what is printed on it) go first, in the order given by bias
    this.items.push({ key: o?.base ? -1e6 + (o.bias ?? 0) * 1000 + key * 1e-3 : key + (o?.bias ?? 0), svg });
  }

  /** Raw SVG (already in screen space) at a given depth. */
  raw(svg: string, x: number, y: number, z = 0, o?: Opts) {
    this.push(this.depth(x, y, z), svg, o);
    return this;
  }

  /** Soft contact shadow under a footprint. */
  shadow(x0: number, y0: number, x1: number, y1: number, opacity = 0.28) {
    const pts = [this.s(x0, y0), this.s(x1, y0), this.s(x1, y1), this.s(x0, y1)].join(' ');
    this.items.push({ key: -2e6, svg: `<polygon points="${pts}" fill="#000" opacity="${opacity}" filter="url(#soft)" transform="translate(3 4)" pointer-events="none"/>` });
    return this;
  }

  box(x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, color: string, o?: Opts) {
    // rotate, then re-derive the axis-aligned extents so the visible faces are always +x and +y
    const [ax, ay] = rotate(this.rot, x0, y0);
    const [bx, by] = rotate(this.rot, x1, y1);
    const X0 = Math.min(ax, bx), X1 = Math.max(ax, bx), Y0 = Math.min(ay, by), Y1 = Math.max(ay, by);
    const p = (x: number, y: number, z: number) => proj(x, y, z).map(f).join(',');
    const edge = o?.stroke ?? shade(color, 0.5);
    const top = `${p(X0, Y0, z1)} ${p(X1, Y0, z1)} ${p(X1, Y1, z1)} ${p(X0, Y1, z1)}`;
    const left = `${p(X0, Y1, z1)} ${p(X1, Y1, z1)} ${p(X1, Y1, z0)} ${p(X0, Y1, z0)}`;
    const right = `${p(X1, Y0, z1)} ${p(X1, Y1, z1)} ${p(X1, Y1, z0)} ${p(X1, Y0, z0)}`;
    const svg =
      `<g ${o?.attrs ?? ''} stroke="${edge}" stroke-width="0.6" stroke-linejoin="round">` +
      (z1 > z0 && !top ? `<polygon points="${left}" fill="${shade(color, 0.78)}"/><polygon points="${right}" fill="${shade(color, 0.6)}"/>` : '') +
      `<polygon points="${top}" fill="${color}"/></g>`;
    this.push(top ? z0 + ((X0 + X1) / 2 + (Y0 + Y1) / 2) * 1e-4 : (X0 + X1) / 2 + (Y0 + Y1) / 2 + z0 * 0.02, svg, o);
    return this;
  }

  /** Upright cylinder. */
  cyl(cx: number, cy: number, r: number, z0: number, z1: number, color: string, o?: Opts & { topColor?: string }) {
    const [bx, by] = this.pt(cx, cy, z0);
    const [, ty] = this.pt(cx, cy, z1);
    const rx = ex(r);
    const ry = ey(r);
    const edge = o?.stroke ?? shade(color, 0.5);
    const id = `cg${color.replace(/[^0-9a-z]/gi, '')}`;
    const svg =
      `<g ${o?.attrs ?? ''} stroke="${edge}" stroke-width="0.6">` +
      `<linearGradient id="${id}" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${shade(color, 0.92)}"/><stop offset="0.35" stop-color="${shade(color, 1.12)}"/><stop offset="1" stop-color="${shade(color, 0.55)}"/></linearGradient>` +
      `<path d="M${f(bx - rx)} ${f(ty)} V${f(by)} A${f(rx)} ${f(ry)} 0 0 0 ${f(bx + rx)} ${f(by)} V${f(ty)} Z" fill="url(#${id})"/>` +
      `<ellipse cx="${f(bx)}" cy="${f(ty)}" rx="${f(rx)}" ry="${f(ry)}" fill="${o?.topColor ?? shade(color, 1.08)}"/></g>`;
    this.push(this.depth(cx, cy, z0), svg, o);
    return this;
  }

  /** Cylinder with a rounded top, like an LED lens. */
  dome(cx: number, cy: number, r: number, z0: number, z1: number, color: string, o?: Opts) {
    const [bx, by] = this.pt(cx, cy, z0);
    const [, ty] = this.pt(cx, cy, z1);
    const rx = ex(r);
    const ry = ey(r);
    const svg =
      `<g ${o?.attrs ?? ''}>` +
      `<path d="M${f(bx - rx)} ${f(ty)} V${f(by)} A${f(rx)} ${f(ry)} 0 0 0 ${f(bx + rx)} ${f(by)} V${f(ty)} A${f(rx)} ${f(rx)} 0 0 0 ${f(bx - rx)} ${f(ty)} Z" fill="${color}" stroke="${shade(color, 0.6)}" stroke-width="0.7"/>` +
      `<path d="M${f(bx - rx * 0.55)} ${f(ty + (by - ty) * 0.55)} V${f(ty - rx * 0.1)} A${f(rx * 0.6)} ${f(rx * 0.6)} 0 0 1 ${f(bx - rx * 0.1)} ${f(ty - rx * 0.72)}" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="1.4" stroke-linecap="round"/></g>`;
    this.push(this.depth(cx, cy, z0), svg, o);
    return this;
  }

  /** Flat disc lying on a horizontal face. */
  disc(cx: number, cy: number, r: number, z: number, color: string, o?: Opts) {
    const [x, y] = this.pt(cx, cy, z);
    this.push(
      this.depth(cx, cy, z),
      `<ellipse ${o?.attrs ?? ''} cx="${f(x)}" cy="${f(y)}" rx="${f(ex(r))}" ry="${f(ey(r))}" fill="${color}"${o?.stroke ? ` stroke="${o.stroke}" stroke-width="0.6"` : ''}/>`,
      o,
    );
    return this;
  }

  /** A rod between two 3D points: wire legs, resistor bodies, horns. */
  rod(a: [number, number, number], b: [number, number, number], width: number, color: string, o?: Opts & { cap?: 'round' | 'butt' }) {
    const svg = `<line ${o?.attrs ?? ''} x1="${this.s(...a).replace(',', '" y1="')}" x2="${this.s(...b).replace(',', '" y2="')}" stroke="${color}" stroke-width="${width}" stroke-linecap="${o?.cap ?? 'round'}"/>`;
    this.push(Math.max(this.depth(...a), this.depth(...b)), svg, o);
    return this;
  }

  /** Polyline through 3D points (bent leads, cables). */
  path(pts: [number, number, number][], width: number, color: string, o?: Opts) {
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${this.s(...p).replace(',', ' ')}`).join('');
    this.push(
      Math.max(...pts.map((p) => this.depth(...p))),
      `<path ${o?.attrs ?? ''} d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`,
      o,
    );
    return this;
  }

  /** A metal lead rising from a pin on the table to a body. */
  leg(x: number, y: number, z1: number, tx = x, ty = y) {
    this.path([[x, y, 0], [x, y, z1 * 0.5], [tx, ty, z1]], 1.8, '#b9bec4', { bias: -0.6 });
    this.disc(x, y, 1.9, 0, '#7f858c', { bias: -0.7 });
    return this;
  }

  /**
   * Details painted on a horizontal face at height z. `content` is ordinary SVG
   * in the part's local x/y coordinates. `at` says where on the part the face
   * is, for depth ordering.
   */
  plane(z: number, content: string, at: [number, number] = [0, 0], o?: Opts) {
    const [ax, ay] = rotate(this.rot, 1, 0);
    const [cx, cy] = rotate(this.rot, 0, 1);
    const m = (top ? [ax, ay, cx, cy, 0, 0] : [KX * (ax - ay), KY * (ax + ay), KX * (cx - cy), KY * (cx + cy), 0, -z]).map(f).join(' ');
    this.push(this.depth(at[0], at[1], z) + 0.01, `<g ${o?.attrs ?? ''} transform="matrix(${m})">${content}</g>`, o);
    return this;
  }

  out(): string {
    return this.items
      .map((it, i) => ({ ...it, i }))
      .sort((a, b) => a.key - b.key || a.i - b.i)
      .map((it) => it.svg)
      .join('');
  }
}

/** SVG matrix for the bare tabletop plane (no rotation). */
export const planeMatrix = () => (top ? 'matrix(1 0 0 1 0 0)' : `matrix(${KX} ${KY} ${-KX} ${KY} 0 0)`);

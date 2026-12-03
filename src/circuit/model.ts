// Circuit data model: parts on a 0.1" grid, wires between part pins.

export const P = 12; // pixels per 0.1 inch

export type Rot = 0 | 90 | 180 | 270;

export interface Part {
  id: string;
  type: string;
  x: number;
  y: number;
  rot: Rot;
  props: Record<string, any>;
}

export interface Term {
  part: string;
  pin: string;
}

export interface Wire {
  id: string;
  a: Term;
  b: Term;
  color: string;
}

export interface Circuit {
  parts: Part[];
  wires: Wire[];
}

export const WIRE_COLORS = ['#e5484d', '#2f9e5b', '#3b82f6', '#f2b233', '#f97316', '#a855f7', '#e8e8e8', '#3b414a'];

let seq = 0;
export const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Local pin offset -> world position for a part (rotation is clockwise on screen). */
export function toWorld(part: Part, x: number, y: number): [number, number] {
  switch (part.rot) {
    case 90: return [part.x - y, part.y + x];
    case 180: return [part.x - x, part.y - y];
    case 270: return [part.x + y, part.y - x];
    default: return [part.x + x, part.y + y];
  }
}

export const snap = (v: number) => Math.round(v / P) * P;

export const cloneCircuit = (c: Circuit): Circuit => JSON.parse(JSON.stringify(c));

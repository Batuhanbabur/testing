// The part registry.
import { Iso, isTop, proj } from './iso';
import { toWorld, type Part } from './model';
import { moduleParts } from './modules';
import { coreParts, type PartDef } from './parts';

export const PARTS: Record<string, PartDef> = Object.fromEntries([...coreParts, ...moduleParts].map((d) => [d.type, d]));

export const PALETTE: { title: string; types: string[] }[] = [
  { title: 'Temel', types: ['breadboard', 'resistor', 'led', 'rgbled'] },
  { title: 'Giriş', types: ['button', 'switch', 'pot', 'joystick'] },
  { title: 'Sensör', types: ['ldr', 'ntc', 'tmp36', 'dht22', 'hcsr04', 'pir', 'soil'] },
  { title: 'Ekran ve ışık', types: ['oled', 'lcd1602', 'sevenseg', 'bargraph', 'neoring', 'neostrip'] },
  { title: 'Hareket ve ses', types: ['servo', 'motor', 'mosfet', 'relay', 'buzzer'] },
];

/** Bounding box of a part's drawing in screen space, relative to nothing (absolute iso coordinates). */
export function screenBounds(part: Part): [number, number, number, number] {
  const def = PARTS[part.type];
  const [bx, by, bw, bh] = def.box;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [cx, cy] of [[bx, by], [bx + bw, by], [bx, by + bh], [bx + bw, by + bh]]) {
    const [wx, wy] = toWorld(part, cx, cy);
    for (const z of [-10, def.height + 6]) {
      const [sx, sy] = proj(wx, wy, z);
      x0 = Math.min(x0, sx); y0 = Math.min(y0, sy); x1 = Math.max(x1, sx); y1 = Math.max(y1, sy);
    }
  }
  return [x0, y0, x1, y1];
}

/** Depth used to paint parts back to front. */
export function depthOf(part: Part): number {
  const [bx, by, bw, bh] = PARTS[part.type].box;
  const [cx, cy] = toWorld(part, bx + bw / 2, by + bh / 2);
  return isTop() ? PARTS[part.type].height : cx + cy;
}

export { Iso };

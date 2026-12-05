// Multimeter-style readings for the selected part.
import { PARTS } from './library';
import type { Part } from './model';
import type { Solved } from './solver';

const amps = (a: number) => {
  const m = Math.abs(a) * 1000;
  return m >= 100 ? `${m.toFixed(0)} mA` : m >= 0.1 ? `${m.toFixed(1)} mA` : `${(m * 1000).toFixed(0)} µA`;
};
const volts = (v: number) => `${v.toFixed(2)} V`;

export function readings(part: Part, s: Solved): string[] {
  const def = PARTS[part.type];
  if (!def || part.type === 'breadboard' || part.type === 'esp32s3') return [];
  const out: string[] = [];
  const els = def.elements?.(part) ?? [];
  const twoPin = def.pins.length === 2;
  if (twoPin) {
    const [a, b] = def.pins;
    if (s.floating(part.id, a.id) || s.floating(part.id, b.id)) out.push('Uçlardan biri boşta');
    else out.push(`Uçlar arası gerilim: ${volts(Math.abs(s.v(part.id, a.id) - s.v(part.id, b.id)))}`);
  } else if (def.pins.length <= 6) {
    for (const pin of def.pins)
      out.push(`${pin.name}: ${s.floating(part.id, pin.id) ? 'boşta' : volts(s.v(part.id, pin.id))}`);
  }
  for (const e of els) {
    if (e.t === 'D') {
      const i = s.ledI.get(`${part.id}:${e.key}`) ?? 0;
      out.push(`${els.filter((x) => x.t === 'D').length > 1 ? `${e.a} akımı` : 'Akım'}: ${amps(i)}${i > 0.02 ? ' (çok yüksek)' : ''}`);
    } else if (e.t === 'R' && twoPin && !s.floating(part.id, e.a) && !s.floating(part.id, e.b)) {
      const v = Math.abs(s.v(part.id, e.a) - s.v(part.id, e.b));
      out.push(`Akım: ${amps(v / e.r)}`);
      if (part.type === 'resistor') out.push(`Güç: ${((v * v) / e.r * 1000).toFixed(1)} mW`);
    }
  }
  return out;
}

// The workbench: an SVG canvas where parts are dragged on a 0.1" grid and
// wired pin to pin. Pins are hit-tested by position, so a pin always wins
// over whatever artwork happens to be drawn on top of it.
import {
  P, WIRE_COLORS, cloneCircuit, newId, snap, toWorld,
  type Circuit, type Part, type Rot, type Term, type Wire,
} from '../circuit/model';
import { PARTS, type Live, type PinDef } from '../circuit/parts';

const NS = 'http://www.w3.org/2000/svg';
const PIN_RADIUS = 5.5;

interface PinHit {
  part: Part;
  pin: PinDef;
  x: number;
  y: number;
}

type Selection = { kind: 'part' | 'wire'; id: string } | null;

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  | { kind: 'drag'; sx: number; sy: number; items: { part: Part; x: number; y: number }[]; moved: boolean; before: string }
  | { kind: 'wire'; from: PinHit; sx: number; sy: number; sticky: boolean }
  | { kind: 'knob'; part: Part }
  | { kind: 'press'; part: Part };

export class Editor {
  circuit: Circuit = { parts: [], wires: [] };
  /** bumped whenever connectivity may have changed */
  version = 1;
  selection: Selection = null;
  onChange: () => void = () => {};
  onSelect: () => void = () => {};

  private view = { x: 80, y: 80, k: 1.4 };
  private world: SVGGElement;
  private partsLayer: SVGGElement;
  private wiresLayer: SVGGElement;
  private overlay: SVGGElement;
  private hoverRing: SVGCircleElement;
  private rubber: SVGPathElement;
  private junctions: SVGGElement;
  private partEls = new Map<string, SVGGElement>();
  private pinIndex: Map<string, PinHit> | null = null;
  private gesture: Gesture | null = null;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private wireColor = 0;
  private warned = new Set<string>();

  constructor(private svg: SVGSVGElement, private tooltip: HTMLElement) {
    svg.innerHTML = `
      <defs>
        <pattern id="grid" width="${P}" height="${P}" patternUnits="userSpaceOnUse">
          <circle cx="0" cy="0" r="0.7" fill="var(--mat-dot)"/><circle cx="${P}" cy="0" r="0.7" fill="var(--mat-dot)"/>
          <circle cx="0" cy="${P}" r="0.7" fill="var(--mat-dot)"/><circle cx="${P}" cy="${P}" r="0.7" fill="var(--mat-dot)"/>
        </pattern>
        <pattern id="grid5" width="${P * 10}" height="${P * 10}" patternUnits="userSpaceOnUse">
          <rect width="${P * 10}" height="${P * 10}" fill="url(#grid)"/>
          <path d="M0 0H${P * 10}M0 0V${P * 10}" stroke="var(--mat-line)" stroke-width="0.6"/>
        </pattern>
        <filter id="glow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="5"/></filter>
      </defs>
      <g class="world">
        <rect class="mat" x="-6000" y="-6000" width="12000" height="12000" fill="url(#grid5)"/>
        <g class="parts"></g><g class="wires"></g>
        <g class="overlay">
          <g class="junctions"></g>
          <path class="rubber" fill="none"/>
          <circle class="hover-ring" r="${PIN_RADIUS}" visibility="hidden"/>
        </g>
      </g>`;
    this.world = svg.querySelector('.world')!;
    this.partsLayer = svg.querySelector('.parts')!;
    this.wiresLayer = svg.querySelector('.wires')!;
    this.overlay = svg.querySelector('.overlay')!;
    this.junctions = svg.querySelector('.junctions')!;
    this.hoverRing = svg.querySelector('.hover-ring')!;
    this.rubber = svg.querySelector('.rubber')!;

    svg.addEventListener('pointerdown', (e) => this.down(e));
    svg.addEventListener('pointermove', (e) => this.move(e));
    svg.addEventListener('pointerup', (e) => this.up(e));
    svg.addEventListener('pointercancel', (e) => this.up(e));
    svg.addEventListener('pointerleave', () => this.hover(null));
    svg.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    svg.addEventListener('contextmenu', (e) => e.preventDefault());
    this.applyView();
  }

  // ------------------------------------------------------------ data
  load(c: Circuit, recordUndo = false) {
    if (recordUndo) this.pushUndo();
    this.circuit = cloneCircuit(c);
    for (const p of this.circuit.parts) p.props = { ...PARTS[p.type]?.defaults, ...p.props };
    this.circuit.parts = this.circuit.parts.filter((p) => PARTS[p.type]);
    this.selection = null;
    this.rebuild();
    this.changed(false);
    this.onSelect();
  }

  serialize(): Circuit {
    const c = cloneCircuit(this.circuit);
    for (const p of c.parts) delete p.props.pressed;
    return c;
  }

  private snapshot() {
    return JSON.stringify(this.serialize());
  }

  private pushUndo(state = this.snapshot()) {
    this.undoStack.push(state);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(this.snapshot());
    this.restore(s);
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(this.snapshot());
    this.restore(s);
  }

  private restore(s: string) {
    this.circuit = JSON.parse(s);
    this.selection = null;
    this.rebuild();
    this.changed(false);
    this.onSelect();
  }

  private changed(topologyOnly: boolean) {
    this.version++;
    this.pinIndex = null;
    this.drawJunctions();
    if (!topologyOnly) this.onChange();
  }

  part(id: string) {
    return this.circuit.parts.find((p) => p.id === id);
  }

  selectedPart(): Part | undefined {
    return this.selection?.kind === 'part' ? this.part(this.selection.id) : undefined;
  }

  selectedWire(): Wire | undefined {
    const sel = this.selection;
    return sel?.kind === 'wire' ? this.circuit.wires.find((w) => w.id === sel.id) : undefined;
  }

  // ------------------------------------------------------------ commands
  addPart(type: string) {
    const def = PARTS[type];
    if (!def) return;
    this.pushUndo();
    const r = this.svg.getBoundingClientRect();
    const [cx, cy] = this.toWorldPt(r.left + r.width / 2, r.top + r.height / 2);
    const x0 = snap(cx - def.box[0] - def.box[2] / 2);
    const y0 = snap(cy - def.box[1] - def.box[3] / 2);
    const part: Part = { id: newId(type[0]), type, x: x0, y: y0, rot: 0, props: { ...def.defaults } };
    // Nearest free spot to the middle of the view, so a new part never lands on
    // (and silently connects to) something that is already there.
    const taken = this.circuit.parts.map((p) => this.bounds(p));
    const free = () => {
      const [ax0, ay0, ax1, ay1] = this.bounds(part);
      return !taken.some(([bx0, by0, bx1, by1]) => ax0 < bx1 + P && ax1 > bx0 - P && ay0 < by1 + P && ay1 > by0 - P);
    };
    search: for (let ring = 0; ring < 40; ring++) {
      for (let dy = -ring; dy <= ring; dy++)
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          part.x = x0 + dx * 2 * P;
          part.y = y0 + dy * 2 * P;
          if (free()) break search;
        }
    }
    this.circuit.parts.push(part);
    this.selection = { kind: 'part', id: part.id };
    this.rebuild();
    this.changed(false);
    this.onSelect();
  }

  /** World-space bounding box [x0, y0, x1, y1] of a part. */
  private bounds(p: Part): [number, number, number, number] {
    const [bx, by, bw, bh] = PARTS[p.type].box;
    const [ax, ay] = toWorld(p, bx, by);
    const [cx, cy] = toWorld(p, bx + bw, by + bh);
    return [Math.min(ax, cx), Math.min(ay, cy), Math.max(ax, cx), Math.max(ay, cy)];
  }

  deleteSelection() {
    const part = this.selectedPart();
    const wire = this.selectedWire();
    if (part) {
      if (part.type === 'esp32s3') return;
      this.pushUndo();
      this.circuit.parts = this.circuit.parts.filter((p) => p !== part);
      this.circuit.wires = this.circuit.wires.filter((w) => w.a.part !== part.id && w.b.part !== part.id);
    } else if (wire) {
      this.pushUndo();
      this.circuit.wires = this.circuit.wires.filter((w) => w !== wire);
    } else return;
    this.selection = null;
    this.rebuild();
    this.changed(false);
    this.onSelect();
  }

  rotateSelection() {
    const part = this.selectedPart();
    if (!part || PARTS[part.type].rotatable === false) return;
    this.pushUndo();
    part.rot = ((part.rot + 90) % 360) as Rot;
    this.placePart(part);
    this.drawWires();
    this.changed(false);
  }

  setProp(part: Part, key: string, value: any, commit = true) {
    if (commit) this.pushUndo();
    part.props[key] = value;
    this.drawPart(part);
    this.changed(!commit);
  }

  setWireColor(wire: Wire, color: string) {
    this.pushUndo();
    wire.color = color;
    this.drawWires();
    this.onChange();
  }

  fit() {
    const r = this.svg.getBoundingClientRect();
    if (!this.circuit.parts.length || !r.width) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of this.circuit.parts) {
      const b = this.bounds(p);
      x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
    }
    const pad = 40;
    const k = Math.max(0.5, Math.min(2.2, (r.width - pad * 2) / (x1 - x0), (r.height - pad * 2) / (y1 - y0)));
    this.view = { k, x: (r.width - (x0 + x1) * k) / 2, y: (r.height - (y0 + y1) * k) / 2 };
    this.applyView();
  }

  zoomBy(f: number) {
    const r = this.svg.getBoundingClientRect();
    this.zoomAt(r.left + r.width / 2, r.top + r.height / 2, f);
  }

  // ------------------------------------------------------------ drawing
  private applyView() {
    this.world.setAttribute('transform', `translate(${this.view.x} ${this.view.y}) scale(${this.view.k})`);
  }

  private rebuild() {
    this.partsLayer.textContent = '';
    this.partEls.clear();
    const ordered = [...this.circuit.parts].sort((a, b) => PARTS[a.type].layer - PARTS[b.type].layer);
    for (const part of ordered) {
      const g = document.createElementNS(NS, 'g') as SVGGElement;
      g.dataset.part = part.id;
      this.partsLayer.appendChild(g);
      this.partEls.set(part.id, g);
      this.drawPart(part);
    }
    this.drawWires();
  }

  private placePart(part: Part) {
    this.partEls.get(part.id)?.setAttribute('transform', `translate(${part.x} ${part.y}) rotate(${part.rot})`);
  }

  private drawPart(part: Part) {
    const g = this.partEls.get(part.id);
    if (!g) return;
    const def = PARTS[part.type];
    const [bx, by, bw, bh] = def.box;
    g.innerHTML =
      `<rect class="hit" x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="transparent"/>` +
      def.svg(part) +
      `<rect class="sel-outline" x="${bx - 2}" y="${by - 2}" width="${bw + 4}" height="${bh + 4}" rx="5"/>` +
      `<g class="warn-badge" transform="translate(${bx + bw - 4} ${by + 4})"><circle r="6.5"/><text y="3.2" text-anchor="middle">!</text></g>`;
    g.classList.toggle('selected', this.selection?.kind === 'part' && this.selection.id === part.id);
    g.classList.toggle('warned', this.warned.has(part.id));
    this.placePart(part);
  }

  private termPos(t: Term): [number, number] | null {
    const part = this.part(t.part);
    const pin = part && PARTS[part.type].pins.find((p) => p.id === t.pin);
    return part && pin ? toWorld(part, pin.x, pin.y) : null;
  }

  private wirePath(a: [number, number], b: [number, number]) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dist = Math.hypot(dx, dy);
    const sag = Math.min(46, dist * 0.22);
    // bow sideways for steep wires, downwards for flat ones
    const steep = Math.abs(dy) > Math.abs(dx) * 1.5;
    const mx = (a[0] + b[0]) / 2 + (steep ? sag * 0.8 : 0);
    const my = (a[1] + b[1]) / 2 + (steep ? 0 : sag);
    return `M${a[0]} ${a[1]} Q${mx} ${my} ${b[0]} ${b[1]}`;
  }

  private drawWires() {
    let html = '';
    for (const w of this.circuit.wires) {
      const a = this.termPos(w.a);
      const b = this.termPos(w.b);
      if (!a || !b) continue;
      const d = this.wirePath(a, b);
      const sel = this.selection?.kind === 'wire' && this.selection.id === w.id;
      html += `<g data-wire="${w.id}" class="wire${sel ? ' selected' : ''}">
        <path class="wire-hit" d="${d}"/><path class="wire-edge" d="${d}"/><path class="wire-core" d="${d}" stroke="${w.color}"/>
        <circle cx="${a[0]}" cy="${a[1]}" r="3.2" fill="${w.color}" class="wire-end"/><circle cx="${b[0]}" cy="${b[1]}" r="3.2" fill="${w.color}" class="wire-end"/>
      </g>`;
    }
    this.wiresLayer.innerHTML = html;
  }

  /** Small rings where pins of two different parts touch, i.e. are plugged together. */
  private drawJunctions() {
    const seen = new Map<string, string>();
    let html = '';
    for (const part of this.circuit.parts) {
      for (const pin of PARTS[part.type].pins) {
        const [x, y] = toWorld(part, pin.x, pin.y);
        const key = `${x},${y}`;
        const other = seen.get(key);
        if (other === undefined) seen.set(key, part.id);
        else if (other !== part.id && other !== '*') {
          seen.set(key, '*');
          html += `<circle cx="${x}" cy="${y}" r="3.6"/>`;
        }
      }
    }
    this.junctions.innerHTML = html;
  }

  private refreshSelection() {
    for (const [id, g] of this.partEls)
      g.classList.toggle('selected', this.selection?.kind === 'part' && this.selection.id === id);
    this.drawWires();
    this.onSelect();
  }

  /** Called every frame with the solved circuit. */
  updateLive(live: Live) {
    for (const part of this.circuit.parts) {
      const g = this.partEls.get(part.id);
      const def = PARTS[part.type];
      if (g && def.update) def.update(g, part, live);
    }
    if (live.warned.size !== this.warned.size || [...live.warned].some((id) => !this.warned.has(id))) {
      this.warned = new Set(live.warned);
      for (const [id, g] of this.partEls) g.classList.toggle('warned', this.warned.has(id));
    }
  }

  // ------------------------------------------------------------ hit testing
  private toWorldPt(clientX: number, clientY: number): [number, number] {
    const r = this.svg.getBoundingClientRect();
    return [(clientX - r.left - this.view.x) / this.view.k, (clientY - r.top - this.view.y) / this.view.k];
  }

  private pinAt(wx: number, wy: number): PinHit | null {
    if (!this.pinIndex) {
      this.pinIndex = new Map();
      const ordered = [...this.circuit.parts].sort((a, b) => PARTS[a.type].layer - PARTS[b.type].layer);
      for (const part of ordered)
        for (const pin of PARTS[part.type].pins) {
          const [x, y] = toWorld(part, pin.x, pin.y);
          this.pinIndex.set(`${x},${y}`, { part, pin, x, y });
        }
    }
    const hit = this.pinIndex.get(`${snap(wx)},${snap(wy)}`);
    return hit && Math.hypot(hit.x - wx, hit.y - wy) <= PIN_RADIUS ? hit : null;
  }

  private hover(hit: PinHit | null, e?: PointerEvent) {
    if (!hit || !e) {
      this.hoverRing.setAttribute('visibility', 'hidden');
      this.tooltip.hidden = true;
      this.svg.classList.remove('on-pin');
      return;
    }
    this.hoverRing.setAttribute('visibility', 'visible');
    this.hoverRing.setAttribute('cx', String(hit.x));
    this.hoverRing.setAttribute('cy', String(hit.y));
    this.svg.classList.add('on-pin');
    const r = this.svg.getBoundingClientRect();
    this.tooltip.hidden = false;
    this.tooltip.textContent = `${hit.pin.name} · ${PARTS[hit.part.type].label}`;
    this.tooltip.style.left = `${e.clientX - r.left + 14}px`;
    this.tooltip.style.top = `${e.clientY - r.top + 14}px`;
  }

  // ------------------------------------------------------------ gestures
  private down(e: PointerEvent) {
    if (e.button === 2) return;
    this.svg.setPointerCapture(e.pointerId);
    const [wx, wy] = this.toWorldPt(e.clientX, e.clientY);
    const target = e.target as Element;

    // finishing a click-to-click wire
    if (this.gesture?.kind === 'wire' && this.gesture.sticky) {
      const hit = this.pinAt(wx, wy);
      if (hit) this.finishWire(this.gesture.from, hit);
      this.cancelWire();
      return;
    }

    if (e.button === 1) {
      this.gesture = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y, moved: false };
      return;
    }

    const act = target.closest?.('[data-act]') as HTMLElement | null;
    const partEl = target.closest?.('[data-part]') as HTMLElement | null;
    const part = partEl ? this.part(partEl.dataset.part!) : undefined;
    if (act && part) {
      const kind = act.dataset.act;
      if (kind === 'press') {
        part.props.pressed = true;
        this.gesture = { kind: 'press', part };
      } else if (kind === 'toggle') {
        this.setProp(part, 'pos', part.props.pos ? 0 : 1);
      } else if (kind === 'knob') {
        this.pushUndo();
        this.gesture = { kind: 'knob', part };
        this.turnKnob(part, wx, wy);
      }
      return;
    }

    const hit = this.pinAt(wx, wy);
    if (hit) {
      this.gesture = { kind: 'wire', from: hit, sx: e.clientX, sy: e.clientY, sticky: false };
      return;
    }

    if (part) {
      this.selection = { kind: 'part', id: part.id };
      this.refreshSelection();
      const items = [part, ...this.riders(part)].map((p) => ({ part: p, x: p.x, y: p.y }));
      this.gesture = { kind: 'drag', sx: wx, sy: wy, items, moved: false, before: this.snapshot() };
      return;
    }

    const wireEl = target.closest?.('[data-wire]') as HTMLElement | null;
    if (wireEl) {
      this.selection = { kind: 'wire', id: wireEl.dataset.wire! };
      this.refreshSelection();
      return;
    }

    if (this.selection) {
      this.selection = null;
      this.refreshSelection();
    }
    this.gesture = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: this.view.x, vy: this.view.y, moved: false };
  }

  /** Parts plugged into a breadboard travel with it. */
  private riders(base: Part): Part[] {
    if (base.type !== 'breadboard') return [];
    const holes = new Set(PARTS.breadboard.pins.map((pin) => toWorld(base, pin.x, pin.y).join(',')));
    return this.circuit.parts.filter(
      (p) => p !== base && p.type !== 'breadboard' && PARTS[p.type].pins.some((pin) => holes.has(toWorld(p, pin.x, pin.y).join(','))),
    );
  }

  private move(e: PointerEvent) {
    const [wx, wy] = this.toWorldPt(e.clientX, e.clientY);
    const g = this.gesture;
    if (!g) {
      this.hover(this.pinAt(wx, wy), e);
      return;
    }
    switch (g.kind) {
      case 'pan':
        this.view.x = g.vx + e.clientX - g.sx;
        this.view.y = g.vy + e.clientY - g.sy;
        g.moved = true;
        this.applyView();
        break;
      case 'drag': {
        const dx = snap(wx - g.sx);
        const dy = snap(wy - g.sy);
        if (!g.moved && !dx && !dy) break;
        g.moved = true;
        for (const it of g.items) {
          it.part.x = it.x + dx;
          it.part.y = it.y + dy;
          this.placePart(it.part);
        }
        this.drawWires();
        this.changed(true);
        break;
      }
      case 'wire': {
        const hit = this.pinAt(wx, wy);
        this.hover(hit, e);
        const to: [number, number] = hit ? [hit.x, hit.y] : [wx, wy];
        this.rubber.setAttribute('d', this.wirePath([g.from.x, g.from.y], to));
        this.rubber.setAttribute('stroke', WIRE_COLORS[this.wireColor % WIRE_COLORS.length]);
        break;
      }
      case 'knob':
        this.turnKnob(g.part, wx, wy);
        break;
    }
  }

  private up(e: PointerEvent) {
    const g = this.gesture;
    if (!g) return;
    const [wx, wy] = this.toWorldPt(e.clientX, e.clientY);
    switch (g.kind) {
      case 'drag':
        if (g.moved) {
          this.pushUndo(g.before);
          this.changed(false);
        }
        break;
      case 'wire': {
        const hit = this.pinAt(wx, wy);
        const dragged = Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 6;
        if (!g.sticky && !dragged) {
          // a click on a pin: keep the wire attached to the cursor until the next click
          g.sticky = true;
          this.rubber.setAttribute('d', this.wirePath([g.from.x, g.from.y], [wx, wy]));
          this.rubber.setAttribute('stroke', WIRE_COLORS[this.wireColor % WIRE_COLORS.length]);
          return;
        }
        if (hit) this.finishWire(g.from, hit);
        this.cancelWire();
        return;
      }
      case 'press':
        g.part.props.pressed = false;
        break;
      case 'knob':
        this.onChange();
        break;
    }
    this.gesture = null;
  }

  cancelWire() {
    if (this.gesture?.kind === 'wire') this.gesture = null;
    this.rubber.setAttribute('d', '');
  }

  private finishWire(from: PinHit, to: PinHit) {
    if (from.part === to.part && from.pin === to.pin) return;
    const a = { part: from.part.id, pin: from.pin.id };
    const b = { part: to.part.id, pin: to.pin.id };
    const same = (w: Wire) =>
      (w.a.part === a.part && w.a.pin === a.pin && w.b.part === b.part && w.b.pin === b.pin) ||
      (w.a.part === b.part && w.a.pin === b.pin && w.b.part === a.part && w.b.pin === a.pin);
    if (this.circuit.wires.some(same)) return;
    this.pushUndo();
    // red for power, black for ground, otherwise cycle through the signal colours
    const names = `${from.pin.id} ${to.pin.id}`;
    let color: string;
    if (/GND|tn\.|bn\.|(^| )-( |$)/.test(names)) color = '#2b2f36';
    else if (/3V3|5V|tp\.|bp\.|V\+/.test(names)) color = '#e5484d';
    else {
      const signal = ['#2f9e5b', '#3b82f6', '#f2b233', '#f97316', '#a855f7', '#e8e8e8'];
      color = signal[this.wireColor++ % signal.length];
    }
    const wire: Wire = { id: newId('w'), a, b, color };
    this.circuit.wires.push(wire);
    this.selection = { kind: 'wire', id: wire.id };
    this.refreshSelection();
    this.changed(false);
  }

  private turnKnob(part: Part, wx: number, wy: number) {
    const [cx, cy] = toWorld(part, 12, -29);
    // angle measured clockwise from "up", in the part's own frame
    let a = (Math.atan2(wx - cx, -(wy - cy)) * 180) / Math.PI - part.rot;
    a = ((a + 540) % 360) - 180;
    part.props.pos = Math.max(0, Math.min(1, (Math.max(-135, Math.min(135, a)) + 135) / 270));
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= 50 || e.deltaMode !== 0) {
      this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    } else {
      this.view.x -= e.deltaX;
      this.view.y -= e.deltaY;
      this.applyView();
    }
  }

  private zoomAt(clientX: number, clientY: number, f: number) {
    const r = this.svg.getBoundingClientRect();
    const k = Math.max(0.4, Math.min(4, this.view.k * f));
    const px = clientX - r.left;
    const py = clientY - r.top;
    this.view.x = px - ((px - this.view.x) / this.view.k) * k;
    this.view.y = py - ((py - this.view.y) / this.view.k) * k;
    this.view.k = k;
    this.applyView();
  }
}

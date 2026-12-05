// The workbench: an SVG canvas where parts are dragged on a 0.1" grid and
// wired pin to pin. Pins are hit-tested by position, so a pin always wins
// over whatever artwork happens to be drawn on top of it.
import {
  P, WIRE_COLORS, cloneCircuit, newId, snap, toWorld,
  type Circuit, type Part, type Rot, type Term, type Wire,
} from '../circuit/model';
import { Iso, ex, ey, isTop, planeMatrix, proj, rotate, setTop, unproj } from '../circuit/iso';
import { PARTS, depthOf, screenBounds } from '../circuit/library';
import type { Live, PinDef } from '../circuit/parts';
import { PIN_NOTES } from '../circuit/pins';
import type { Solved } from '../circuit/solver';

const NS = 'http://www.w3.org/2000/svg';
const PIN_RADIUS = 5.5;

interface PinHit {
  part: Part;
  pin: PinDef;
  x: number;
  y: number;
  z: number;
}

type Selection = { kind: 'part' | 'wire'; id: string } | null;

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number; moved: boolean }
  | { kind: 'drag'; sx: number; sy: number; items: { part: Part; x: number; y: number }[]; moved: boolean; before: string }
  | { kind: 'wire'; from: PinHit; sx: number; sy: number; sticky: boolean }
  | { kind: 'knob'; part: Part }
  | { kind: 'stick'; part: Part }
  | { kind: 'press'; part: Part };

export class Editor {
  circuit: Circuit = { parts: [], wires: [] };
  /** bumped whenever connectivity may have changed */
  version = 1;
  selection: Selection = null;
  onChange: () => void = () => {};
  onSelect: () => void = () => {};
  /** width in pixels on the right of the canvas that fit() should leave free */
  rightInset = 0;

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
  private zLevels: number[] = [0];
  private gesture: Gesture | null = null;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private wireColor = 0;
  private warned = new Set<string>();
  private hovered: PinHit | null = null;
  private solved: Solved | null = null;
  private tipText = '';
  /** active pointers, for two-finger pan and pinch zoom */
  private pointers = new Map<number, { x: number; y: number }>();
  private pinch: { d: number; wx: number; wy: number } | null = null;
  private touch = false;

  constructor(private svg: SVGSVGElement, private tooltip: HTMLElement) {
    svg.innerHTML = `
      <defs>
        <pattern id="grid" width="${P}" height="${P}" patternUnits="userSpaceOnUse">
          <circle cx="0" cy="0" r="0.8" fill="var(--mat-dot)"/><circle cx="${P}" cy="0" r="0.8" fill="var(--mat-dot)"/>
          <circle cx="0" cy="${P}" r="0.8" fill="var(--mat-dot)"/><circle cx="${P}" cy="${P}" r="0.8" fill="var(--mat-dot)"/>
        </pattern>
        <pattern id="grid5" width="${P * 10}" height="${P * 10}" patternUnits="userSpaceOnUse">
          <rect width="${P * 10}" height="${P * 10}" fill="url(#grid)"/>
          <path d="M0 0H${P * 10}M0 0V${P * 10}" stroke="var(--mat-line)" stroke-width="0.7"/>
        </pattern>
        <filter id="glow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="5"/></filter>
        <filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3.5"/></filter>
      </defs>
      <g class="world">
        <g class="mat-plane" transform="${planeMatrix()}"><rect class="mat" x="-6000" y="-6000" width="12000" height="12000" fill="url(#grid5)"/></g>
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
    // Circuits also arrive from share links, so nothing in them is trusted:
    // ids and colours end up inside SVG markup and must be plain tokens.
    const raw = cloneCircuit(c);
    const safeId = (v: unknown) => typeof v === 'string' && /^[\w-]{1,40}$/.test(v);
    const num = (v: unknown) => (Number.isFinite(Number(v)) ? snap(Number(v)) : 0);
    const parts: Part[] = [];
    for (const p of Array.isArray(raw.parts) ? raw.parts : []) {
      if (!p || !PARTS[p.type] || !safeId(p.id) || parts.some((q) => q.id === p.id)) continue;
      const props: Record<string, any> = { ...PARTS[p.type].defaults };
      for (const [k, v] of Object.entries(p.props ?? {}))
        if (k in props && (typeof v === 'number' ? Number.isFinite(v) : typeof v === 'string' && /^[\w.-]{0,20}$/.test(v))) props[k] = v;
      parts.push({ id: p.id, type: p.type, x: num(p.x), y: num(p.y), rot: ([0, 90, 180, 270].includes(p.rot) ? p.rot : 0) as Rot, props });
    }
    if (!parts.some((p) => p.type === 'esp32s3')) parts.unshift({ id: 'esp', type: 'esp32s3', x: 0, y: 0, rot: 0, props: {} });
    const wires: Wire[] = [];
    for (const w of Array.isArray(raw.wires) ? raw.wires : []) {
      if (!w || !safeId(w.id) || !safeId(w.a?.part) || !safeId(w.b?.part)) continue;
      if (typeof w.a.pin !== 'string' || typeof w.b.pin !== 'string') continue;
      const color = typeof w.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(w.color) ? w.color : WIRE_COLORS[1];
      wires.push({ id: w.id, a: { part: w.a.part, pin: w.a.pin }, b: { part: w.b.part, pin: w.b.pin }, color });
    }
    this.circuit = { parts, wires };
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
    const [cx, cy] = this.toPlane(r.left + r.width / 2, r.top + r.height / 2);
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
    this.drawPart(part);
    this.sortParts();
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
      const b = screenBounds(p);
      x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
    }
    const pad = 40;
    // keep the circuit clear of anything docked on the right (the lesson card)
    const w = Math.max(200, r.width - this.rightInset);
    const k = Math.max(0.5, Math.min(2.4, (w - pad * 2) / (x1 - x0), (r.height - pad * 2) / (y1 - y0)));
    this.view = { k, x: (w - (x0 + x1) * k) / 2, y: (r.height - (y0 + y1) * k) / 2 };
    this.applyView();
  }

  get topView() {
    return isTop();
  }

  /** Switch between the isometric view and looking straight down. */
  setTopView(on: boolean) {
    if (on === isTop()) return;
    this.cancelWire();
    setTop(on);
    this.svg.querySelector('.mat-plane')!.setAttribute('transform', planeMatrix());
    this.rebuild();
    this.drawJunctions();
    this.fit();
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
    for (const part of this.circuit.parts) {
      const g = document.createElementNS(NS, 'g') as SVGGElement;
      g.dataset.part = part.id;
      this.partEls.set(part.id, g);
      this.drawPart(part);
    }
    this.sortParts();
    this.drawWires();
  }

  private ordered() {
    return [...this.circuit.parts].sort((a, b) => PARTS[a.type].layer - PARTS[b.type].layer || depthOf(a) - depthOf(b));
  }

  /** Paint order: flat things first, then back to front. */
  private sortParts() {
    for (const part of this.ordered()) {
      const g = this.partEls.get(part.id);
      if (g) this.partsLayer.appendChild(g);
    }
  }

  private placePart(part: Part) {
    const [sx, sy] = proj(part.x, part.y);
    this.partEls.get(part.id)?.setAttribute('transform', `translate(${sx.toFixed(2)} ${sy.toFixed(2)})`);
  }

  private drawPart(part: Part) {
    const g = this.partEls.get(part.id);
    if (!g) return;
    const def = PARTS[part.type];
    const [bx, by, bw, bh] = def.box;
    const flat = (cls: string, grow: number, rx: number) =>
      new Iso(part.rot).plane(0, `<rect class="${cls}" x="${bx - grow}" y="${by - grow}" width="${bw + grow * 2}" height="${bh + grow * 2}" rx="${rx}"/>`).out();
    const [wx, wy] = new Iso(part.rot).pt(bx + bw / 2, by + bh / 2, def.height + 12);
    g.innerHTML =
      flat('hit', 0, 0) +
      def.svg(part) +
      flat('sel-outline', 2, 4) +
      `<g class="warn-badge" transform="translate(${wx.toFixed(1)} ${wy.toFixed(1)})"><circle r="6.5"/><text y="3.2" text-anchor="middle">!</text></g>`;
    g.classList.toggle('selected', this.selection?.kind === 'part' && this.selection.id === part.id);
    g.classList.toggle('warned', this.warned.has(part.id));
    this.placePart(part);
  }

  private termPos(t: Term): [number, number] | null {
    return this.termInfo(t)?.p ?? null;
  }

  /** Screen position of a pin, and the direction a wire should leave it in (away from the part's body). */
  private termInfo(t: Term): { p: [number, number]; d: [number, number] } | null {
    const part = this.part(t.part);
    const def = part && PARTS[part.type];
    const pin = def?.pins.find((q) => q.id === t.pin);
    if (!part || !def || !pin) return null;
    return this.pinInfo(part, pin);
  }

  private pinInfo(part: Part, pin: PinDef): { p: [number, number]; d: [number, number] } {
    const def = PARTS[part.type];
    const [x, y] = toWorld(part, pin.x, pin.y);
    const p = proj(x, y, pin.z ?? 0);
    // boards and breadboards are flat: wires simply rise out of them
    if (def.layer < 3) return { p, d: [0, 0] };
    const [bx, by, bw, bh] = def.box;
    const [cx, cy] = toWorld(part, bx + bw / 2, by + bh / 2);
    const c = proj(cx, cy, pin.z ?? 0);
    const len = Math.hypot(p[0] - c[0], p[1] - c[1]);
    return { p, d: len < 1 ? [0, 0] : [(p[0] - c[0]) / len, (p[1] - c[1]) / len] };
  }

  /** Jumper wires leave their pins going up (and away from the part), then arc over to the other end. */
  private wireCurve(a: [number, number], b: [number, number], da: [number, number] = [0, 0], db: [number, number] = [0, 0]) {
    // seen from above there is no "up", so wires only bow gently
    const lift = isTop() ? Math.min(30, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.16) : Math.min(64, 16 + Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.28);
    const side = Math.min(26, lift * 0.6);
    return [a, [a[0] + da[0] * side, a[1] + da[1] * side * 0.6 - lift], [b[0] + db[0] * side, b[1] + db[1] * side * 0.6 - lift], b] as [number, number][];
  }

  private wirePath(a: [number, number], b: [number, number], da?: [number, number], db?: [number, number]) {
    const [p0, p1, p2, p3] = this.wireCurve(a, b, da, db);
    const f = (v: number) => v.toFixed(1);
    return `M${f(p0[0])} ${f(p0[1])} C${f(p1[0])} ${f(p1[1])} ${f(p2[0])} ${f(p2[1])} ${f(p3[0])} ${f(p3[1])}`;
  }

  /** Only the middle of a wire is clickable, so its ends never steal clicks from the parts they plug into. */
  private wireHitPath(a: [number, number], b: [number, number], da?: [number, number], db?: [number, number]) {
    const [p0, p1, p2, p3] = this.wireCurve(a, b, da, db);
    let d = '';
    for (let i = 0; i <= 12; i++) {
      const t = 0.22 + (0.56 * i) / 12;
      const u = 1 - t;
      const x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0];
      const y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1];
      d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
    }
    return d;
  }

  private drawWires() {
    let html = '';
    for (const w of this.circuit.wires) {
      const A = this.termInfo(w.a);
      const B = this.termInfo(w.b);
      if (!A || !B) continue;
      const [a, b] = [A.p, B.p];
      const d = this.wirePath(a, b, A.d, B.d);
      const sel = this.selection?.kind === 'wire' && this.selection.id === w.id;
      html += `<g data-wire="${w.id}" class="wire${sel ? ' selected' : ''}">
        <path class="wire-hit" d="${this.wireHitPath(a, b, A.d, B.d)}"/><path class="wire-edge" d="${d}"/><path class="wire-core" d="${d}" stroke="${w.color}"/><path class="wire-shine" d="${d}"/>
        <circle cx="${a[0].toFixed(1)}" cy="${a[1].toFixed(1)}" r="3.2" fill="${w.color}" class="wire-end"/><circle cx="${b[0].toFixed(1)}" cy="${b[1].toFixed(1)}" r="3.2" fill="${w.color}" class="wire-end"/>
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
          const [sx, sy] = proj(x, y, 0);
          html += `<ellipse cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" rx="${ex(3.4).toFixed(1)}" ry="${ey(3.4).toFixed(1)}"/>`;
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
    this.solved = live.solved;
    if (this.hovered) this.showTip();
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
  /** client pixels -> the canvas' own (isometric) drawing coordinates */
  private toScreenPt(clientX: number, clientY: number): [number, number] {
    const r = this.svg.getBoundingClientRect();
    return [(clientX - r.left - this.view.x) / this.view.k, (clientY - r.top - this.view.y) / this.view.k];
  }

  /** client pixels -> grid position on the table, for something at height z */
  private toPlane(clientX: number, clientY: number, z = 0): [number, number] {
    const [sx, sy] = this.toScreenPt(clientX, clientY);
    return unproj(sx, sy, z);
  }

  private pinAt(clientX: number, clientY: number): PinHit | null {
    if (!this.pinIndex) {
      this.pinIndex = new Map();
      const levels = new Set<number>([0]);
      for (const part of this.ordered())
        for (const pin of PARTS[part.type].pins) {
          const [x, y] = toWorld(part, pin.x, pin.y);
          const z = pin.z ?? 0;
          levels.add(z);
          this.pinIndex.set(`${x},${y},${z}`, { part, pin, x, y, z });
        }
      this.zLevels = [...levels].sort((a, b) => b - a);
    }
    // raised contacts (header tops) hide whatever is on the table behind them
    for (const z of this.zLevels) {
      const [wx, wy] = this.toPlane(clientX, clientY, z);
      const hit = this.pinIndex.get(`${snap(wx)},${snap(wy)},${z}`);
      // fingers are less precise than a mouse pointer
      if (hit && Math.hypot(hit.x - wx, hit.y - wy) <= (this.touch ? 8 : PIN_RADIUS)) return hit;
    }
    return null;
  }

  private hover(hit: PinHit | null, e?: PointerEvent) {
    this.hovered = hit && e ? hit : null;
    if (!hit || !e) {
      this.hoverRing.setAttribute('visibility', 'hidden');
      this.tooltip.hidden = true;
      this.svg.classList.remove('on-pin');
      return;
    }
    this.hoverRing.setAttribute('visibility', 'visible');
    const [hx, hy] = proj(hit.x, hit.y, hit.z);
    this.hoverRing.setAttribute('cx', String(hx));
    this.hoverRing.setAttribute('cy', String(hy));
    this.svg.classList.add('on-pin');
    const r = this.svg.getBoundingClientRect();
    this.tooltip.hidden = false;
    this.showTip();
    this.tooltip.style.left = `${e.clientX - r.left + 14}px`;
    this.tooltip.style.top = `${e.clientY - r.top + 14}px`;
  }

  /** Where a pin is on the page, in client pixels (used by the end-to-end tests). */
  pinClientPos(partId: string, pinId: string): { x: number; y: number } | null {
    const pos = this.termPos({ part: partId, pin: pinId });
    if (!pos) return null;
    const r = this.svg.getBoundingClientRect();
    return { x: r.left + this.view.x + pos[0] * this.view.k, y: r.top + this.view.y + pos[1] * this.view.k };
  }

  /** Tooltip for the hovered pin: what it is, what to watch out for, and a live voltage reading. */
  private showTip() {
    const hit = this.hovered;
    if (!hit) return;
    const lines = [`${hit.pin.name} · ${PARTS[hit.part.type].label}`];
    if (hit.part.type === 'esp32s3' && /^G\d+$/.test(hit.pin.id)) {
      const note = PIN_NOTES[Number(hit.pin.id.slice(1))];
      if (note) lines.push(`Dikkat: ${note.tag}`);
    }
    const s = this.solved;
    if (s && this.part(hit.part.id)) {
      if (s.floating(hit.part.id, hit.pin.id)) lines.push('Ölçüm: boşta (bir kaynağa bağlı değil)');
      else {
        const pwm = s.pwmAt(hit.part.id, hit.pin.id);
        lines.push(
          `Ölçüm: ${s.v(hit.part.id, hit.pin.id).toFixed(2)} V` +
            (pwm ? ` ortalama · PWM ${pwm.freq} Hz, %${Math.round((pwm.duty / 65535) * 100)}` : ''),
        );
      }
    }
    const text = lines.join('\n');
    if (text !== this.tipText) {
      this.tipText = text;
      this.tooltip.textContent = text;
    }
  }

  // ------------------------------------------------------------ gestures
  private down(e: PointerEvent) {
    if (e.button === 2) return;
    this.svg.setPointerCapture(e.pointerId);
    this.touch = e.pointerType === 'touch';
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) return this.beginPinch();
    if (this.pinch) return;
    const [wx, wy] = this.toPlane(e.clientX, e.clientY);
    const target = e.target as Element;

    // finishing a click-to-click wire
    if (this.gesture?.kind === 'wire' && this.gesture.sticky) {
      const hit = this.pinAt(e.clientX, e.clientY);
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
        const key = act.dataset.key ?? 'pos';
        this.pushUndo();
        part.props[key] = part.props[key] ? 0 : 1;
        this.changed(false);
      } else if (kind === 'knob') {
        this.pushUndo();
        this.gesture = { kind: 'knob', part };
        this.turnKnob(part, e);
      } else if (kind === 'stick') {
        this.gesture = { kind: 'stick', part };
      }
      return;
    }

    const hit = this.pinAt(e.clientX, e.clientY);
    if (hit) {
      this.gesture = { kind: 'wire', from: hit, sx: e.clientX, sy: e.clientY, sticky: false };
      // there is no hover on a touch screen, so name the pin when it is touched
      if (this.touch) this.hover(hit, e);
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

  /** A second finger landed: whatever the first one was doing becomes a pan/zoom instead. */
  private beginPinch() {
    const g = this.gesture;
    if (g?.kind === 'drag' && g.moved) {
      for (const it of g.items) {
        it.part.x = it.x;
        it.part.y = it.y;
        this.placePart(it.part);
      }
      this.sortParts();
      this.drawWires();
      this.changed(true);
    } else if (g?.kind === 'press') g.part.props.pressed = false;
    else if (g?.kind === 'stick') g.part.props.x = g.part.props.y = 0.5;
    this.gesture = null;
    this.cancelWire();
    this.hover(null);
    const [a, b] = [...this.pointers.values()];
    const r = this.svg.getBoundingClientRect();
    const cx = (a.x + b.x) / 2 - r.left;
    const cy = (a.y + b.y) / 2 - r.top;
    // remember which drawing point sits under the fingers so it stays there
    this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, wx: (cx - this.view.x) / this.view.k, wy: (cy - this.view.y) / this.view.k };
    this.pinchK = this.view.k;
  }
  private pinchK = 1;

  private movePinch() {
    const [a, b] = [...this.pointers.values()];
    if (!this.pinch || !b) return;
    const r = this.svg.getBoundingClientRect();
    const k = Math.max(0.4, Math.min(4, (this.pinchK * Math.hypot(a.x - b.x, a.y - b.y)) / this.pinch.d));
    this.view.k = k;
    this.view.x = (a.x + b.x) / 2 - r.left - this.pinch.wx * k;
    this.view.y = (a.y + b.y) / 2 - r.top - this.pinch.wy * k;
    this.applyView();
  }

  private move(e: PointerEvent) {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch) return this.movePinch();
    this.touch = e.pointerType === 'touch';
    const [wx, wy] = this.toPlane(e.clientX, e.clientY);
    const g = this.gesture;
    if (!g) {
      this.hover(this.pinAt(e.clientX, e.clientY), e);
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
        this.sortParts();
        this.drawWires();
        this.changed(true);
        break;
      }
      case 'wire': {
        const hit = this.pinAt(e.clientX, e.clientY);
        this.hover(hit, e);
        const to = hit ? proj(hit.x, hit.y, hit.z) : this.toScreenPt(e.clientX, e.clientY);
        this.rubber.setAttribute('d', this.wirePath(proj(g.from.x, g.from.y, g.from.z), to, this.pinInfo(g.from.part, g.from.pin).d, hit ? this.pinInfo(hit.part, hit.pin).d : undefined));
        this.rubber.setAttribute('stroke', WIRE_COLORS[this.wireColor % WIRE_COLORS.length]);
        break;
      }
      case 'knob':
        this.turnKnob(g.part, e);
        break;
      case 'stick': {
        const [lx, ly] = this.handleOffset(g.part, e);
        g.part.props.x = 0.5 + Math.max(-0.5, Math.min(0.5, lx / 22));
        g.part.props.y = 0.5 + Math.max(-0.5, Math.min(0.5, ly / 22));
        break;
      }
    }
  }

  private up(e: PointerEvent) {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      // the finger that stays down must not start dragging things
      return;
    }
    if (this.touch) this.hover(null);
    const g = this.gesture;
    if (!g) return;
    switch (g.kind) {
      case 'drag':
        if (g.moved) {
          this.pushUndo(g.before);
          this.changed(false);
        }
        break;
      case 'wire': {
        const hit = this.pinAt(e.clientX, e.clientY);
        const dragged = Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 6;
        if (!g.sticky && !dragged) {
          // a click on a pin: keep the wire attached to the cursor until the next click
          g.sticky = true;
          this.rubber.setAttribute('d', this.wirePath(proj(g.from.x, g.from.y, g.from.z), this.toScreenPt(e.clientX, e.clientY)));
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
      case 'stick':
        g.part.props.x = 0.5;
        g.part.props.y = 0.5;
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
    if (/GND|tn\.|bn\.|(^| )-( |$)/.test(names)) color = '#3b414a';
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

  /** Pointer position relative to a part's knob/stick, in the part's own (unrotated) frame. */
  private handleOffset(part: Part, e: PointerEvent): [number, number] {
    const h = PARTS[part.type].handle ?? { x: 0, y: 0, z: 0 };
    const [cx, cy] = toWorld(part, h.x, h.y);
    const [wx, wy] = this.toPlane(e.clientX, e.clientY, h.z);
    return rotate(((360 - part.rot) % 360) as Rot, wx - cx, wy - cy);
  }

  private turnKnob(part: Part, e: PointerEvent) {
    const [lx, ly] = this.handleOffset(part, e);
    if (Math.hypot(lx, ly) < 2) return;
    // angle measured clockwise from the side facing away from the pins
    const a = (Math.atan2(lx, -ly) * 180) / Math.PI;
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

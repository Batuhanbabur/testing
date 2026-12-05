// Serial plotter: every line of serial output that contains numbers becomes a
// sample, like the Arduino IDE's plotter. "name: 12" / "name=12" label a series.

const COLORS = ['#f2b233', '#4d9dff', '#3ddc68', '#ef5a5f', '#c08cff', '#ff9440', '#5fd4d0', '#e8e8e8'];
const MAX_POINTS = 400;
const MAX_SERIES = 8;

export function parseLine(line: string): { labels: (string | null)[]; values: number[] } | null {
  const values: number[] = [];
  const labels: (string | null)[] = [];
  const re = /(?:([A-Za-zÇĞİÖŞÜçğıöşü_][\wÇĞİÖŞÜçğıöşü]*)\s*[:=]\s*)?(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) && values.length < MAX_SERIES) {
    // skip digits that are part of a word, e.g. the "32" in "ESP32"
    const before = line[m.index + (m[0].length - m[2].length) - 1];
    if (!m[1] && before && /[\wÇĞİÖŞÜçğıöşü]/.test(before)) continue;
    labels.push(m[1] ?? null);
    values.push(Number(m[2]));
  }
  return values.length ? { labels, values } : null;
}

export class Plotter {
  private series: { label: string; data: number[] }[] = [];
  private partial = '';
  private dirty = true;
  private ctx: CanvasRenderingContext2D;

  constructor(private canvas: HTMLCanvasElement, private empty: HTMLElement) {
    this.ctx = canvas.getContext('2d')!;
    new ResizeObserver(() => (this.dirty = true)).observe(canvas);
  }

  clear() {
    this.series = [];
    this.partial = '';
    this.dirty = true;
  }

  feed(text: string) {
    const lines = (this.partial + text).split('\n');
    this.partial = lines.pop() ?? '';
    for (const line of lines) {
      const p = parseLine(line);
      if (!p) continue;
      p.values.forEach((v, i) => {
        let s = this.series[i];
        if (!s) this.series[i] = s = { label: p.labels[i] ?? `Değer ${i + 1}`, data: [] };
        if (p.labels[i]) s.label = p.labels[i]!;
        s.data.push(v);
        if (s.data.length > MAX_POINTS) s.data.shift();
      });
      this.dirty = true;
    }
  }

  /** Call every frame; redraws only when visible and something changed. */
  draw() {
    const { canvas, ctx } = this;
    if (!this.dirty || !canvas.offsetParent) return;
    this.dirty = false;
    const has = this.series.some((s) => s.data.length > 0);
    this.empty.hidden = has;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!has) return;

    let lo = Infinity;
    let hi = -Infinity;
    for (const s of this.series) for (const v of s.data) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (lo === hi) {
      lo -= 1;
      hi += 1;
    }
    const pad = (hi - lo) * 0.08;
    lo -= pad;
    hi += pad;
    const L = 46, R = 10, T = 24, B = 8;
    const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (h - T - B);
    const n = Math.max(...this.series.map((s) => s.data.length));
    const x = (i: number, len: number) => L + ((MAX_POINTS - len + i) / (MAX_POINTS - 1)) * (w - L - R);

    // grid: four horizontal lines labelled with the values they sit on
    ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
      const v = lo + ((hi - lo) * i) / 4;
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(L, Math.round(y(v)) + 0.5);
      ctx.lineTo(w - R, Math.round(y(v)) + 0.5);
      ctx.stroke();
      ctx.fillStyle = '#5d6874';
      const span = hi - lo;
      ctx.fillText(v.toFixed(span >= 20 ? 0 : span >= 2 ? 1 : 2), L - 6, y(v));
    }

    this.series.forEach((s, k) => {
      if (!s.data.length) return;
      ctx.strokeStyle = COLORS[k % COLORS.length];
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      s.data.forEach((v, i) => (i ? ctx.lineTo(x(i, s.data.length), y(v)) : ctx.moveTo(x(i, s.data.length), y(v))));
      ctx.stroke();
      ctx.fillStyle = COLORS[k % COLORS.length];
      ctx.beginPath();
      ctx.arc(x(s.data.length - 1, s.data.length), y(s.data[s.data.length - 1]), 2.6, 0, Math.PI * 2);
      ctx.fill();
    });

    // legend with the latest value of each series
    ctx.textAlign = 'left';
    ctx.font = '11.5px system-ui, sans-serif';
    let lx = L;
    this.series.forEach((s, k) => {
      if (!s.data.length) return;
      const text = `${s.label}: ${s.data[s.data.length - 1]}`;
      ctx.fillStyle = COLORS[k % COLORS.length];
      ctx.fillRect(lx, 8, 9, 3);
      ctx.fillStyle = '#c3ccd5';
      ctx.fillText(text, lx + 13, 10);
      lx += ctx.measureText(text).width + 30;
    });
    void n;
  }
}

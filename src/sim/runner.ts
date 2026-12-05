// Main-thread side of the code worker: starts/stops programs and exchanges
// pin state with them through shared memory.
import type { GpioDrive } from '../circuit/solver';
import {
  CTL, FRAME, WEB_BASE, WEB_LEN, WEB_MAX, WIFI, F_DEV, F_DEV_A, F_DEV_B, F_IN_DIG, F_IN_MV, F_LEVEL, F_MODE, F_PWM_DUTY, F_PWM_FREQ, F_WAS_READ, NEO, PIN_COUNT,
  RX_BASE, RX_HEAD, RX_SIZE, SAB_CELLS, pinCell,
  type Lang, type WorkerIn, type WorkerOut,
} from './shared';

export type RunState = 'idle' | 'running' | 'finished' | 'error';

export class Runner {
  readonly supported = typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated === true;
  state: RunState = 'idle';
  onSerial: (text: string) => void = () => {};
  onError: (text: string, line?: number) => void = () => {};
  onState: (s: RunState) => void = () => {};

  private mem: Int32Array | null = null;
  private sab: SharedArrayBuffer | null = null;
  private worker: Worker | null = null;
  private gen = 0;
  private devData = new Map<string, any>();
  private devSeq = 0;
  private drive: GpioDrive[] = Array.from({ length: PIN_COUNT }, () => ({ mode: 0, level: 0, freq: 0, duty: 0, wasRead: false }));

  constructor() {
    if (this.supported) {
      this.sab = new SharedArrayBuffer(SAB_CELLS * 4);
      this.mem = new Int32Array(this.sab);
    }
  }

  private setState(s: RunState) {
    this.state = s;
    this.onState(s);
  }

  start(lang: Lang, code: string) {
    this.stop();
    if (!this.mem || !this.sab) return;
    this.reset();
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = (ev: MessageEvent<WorkerOut>) => {
      if (this.worker !== worker) return;
      const m = ev.data;
      if (m.type === 'serial') this.onSerial(m.text);
      else if (m.type === 'dev') this.devData.set(m.key, { ...m.data, seq: ++this.devSeq });
      else if (m.type === 'error') {
        this.onError(m.text, m.line);
        this.setState('error');
      } else if (m.type === 'done') this.setState('finished');
    };
    worker.onerror = (ev) => {
      if (this.worker !== worker) return;
      this.onError(ev.message || 'Çalıştırıcı başlatılamadı');
      this.setState('error');
    };
    const msg: WorkerIn = {
      type: 'run',
      lang,
      code,
      sab: this.sab,
      gen: this.gen,
      mpUrl: new URL('mp/micropython.mjs', document.baseURI).href,
      wasmUrl: new URL('mp/micropython.wasm', document.baseURI).href,
    };
    worker.postMessage(msg);
    this.setState('running');
  }

  stop() {
    this.worker?.terminate();
    this.worker = null;
    this.reset();
    if (this.state !== 'idle') this.setState('idle');
  }

  /** Clear all registers and invalidate the previous run so a parked worker exits. */
  private reset() {
    if (!this.mem) return;
    this.devData.clear();
    const frame = Atomics.load(this.mem, FRAME);
    this.mem.fill(0);
    Atomics.store(this.mem, FRAME, frame);
    Atomics.store(this.mem, CTL, ++this.gen);
    Atomics.notify(this.mem, CTL);
  }

  /** Pin state as left by the program; null when nothing has been run. */
  gpio(): GpioDrive[] | null {
    const mem = this.mem;
    if (!mem || this.state === 'idle') return null;
    for (let p = 0; p < PIN_COUNT; p++) {
      const d = this.drive[p];
      d.mode = Atomics.load(mem, pinCell(p, F_MODE));
      d.level = Atomics.load(mem, pinCell(p, F_LEVEL));
      d.freq = Atomics.load(mem, pinCell(p, F_PWM_FREQ));
      d.duty = Atomics.load(mem, pinCell(p, F_PWM_DUTY));
      const read = Atomics.load(mem, pinCell(p, F_WAS_READ));
      d.wasRead = read > 0;
      d.analogRead = read === 2;
    }
    return this.drive;
  }

  /** Latest data the program sent to a display or pixel chain. */
  dev = (key: string) => this.devData.get(key);

  /** Tell the program which sensors are wired to which GPIO. */
  writeDevices(list: { gpio: number; kind: number; a: number; b: number }[]) {
    const mem = this.mem;
    if (!mem) return;
    const kinds = new Int32Array(PIN_COUNT);
    for (const d of list) {
      if (d.gpio < 0 || d.gpio >= PIN_COUNT) continue;
      kinds[d.gpio] = d.kind;
      Atomics.store(mem, pinCell(d.gpio, F_DEV_A), d.a);
      Atomics.store(mem, pinCell(d.gpio, F_DEV_B), d.b);
    }
    for (let p = 0; p < PIN_COUNT; p++) Atomics.store(mem, pinCell(p, F_DEV), kinds[p]);
  }

  /** 0 off, 2 connecting, 1 connected */
  wifi() {
    return this.mem && this.state !== 'idle' ? Atomics.load(this.mem, WIFI) : 0;
  }

  /** Hand a request line such as "GET /led?on=1" to the program's web server. */
  webRequest(line: string) {
    const mem = this.mem;
    if (!mem) return;
    const text = line.slice(0, WEB_MAX);
    for (let i = 0; i < text.length; i++) Atomics.store(mem, WEB_BASE + i, text.charCodeAt(i));
    Atomics.store(mem, WEB_LEN, text.length);
  }

  neo() {
    return this.mem ? Atomics.load(this.mem, NEO) : 0;
  }

  /** Feed solved voltages back to the program. Digital inputs have hysteresis like the real pins. */
  writeInputs(gpio: { mv: number; floating: boolean }[]) {
    const mem = this.mem;
    if (!mem) return;
    gpio.forEach((g, p) => {
      if (!g) return;
      Atomics.store(mem, pinCell(p, F_IN_MV), g.mv);
      const cell = pinCell(p, F_IN_DIG);
      if (g.floating) Atomics.store(mem, cell, 0);
      else if (g.mv > 2475) Atomics.store(mem, cell, 1);
      else if (g.mv < 825) Atomics.store(mem, cell, 0);
    });
    Atomics.add(mem, FRAME, 1);
    Atomics.notify(mem, FRAME);
  }

  sendSerial(text: string) {
    const mem = this.mem;
    if (!mem) return;
    for (const ch of text) {
      const head = Atomics.load(mem, RX_HEAD);
      Atomics.store(mem, RX_BASE + (head % RX_SIZE), ch.charCodeAt(0) & 255);
      Atomics.store(mem, RX_HEAD, head + 1);
    }
  }
}

// Worker-side view of the virtual ESP32-S3: pin registers in shared memory,
// blocking sleep, serial buffering. Used by both language runtimes.
import {
  ADC_MAX, CTL, WIFI, DEV_DHT, DEV_ECHO, DEV_I2C, FRAME, F_DEV, F_DEV_A, F_DEV_B, F_IN_DIG, F_IN_MV, F_LEVEL, F_MODE, F_PWM_DUTY, F_PWM_FREQ, F_WAS_READ,
  MODE_INPUT, MODE_OUTPUT, NEO, RGB_PIN, RX_BASE, RX_HEAD, RX_SIZE, RX_TAIL, pinCell,
  type WorkerOut,
} from './shared';

export class HwError extends Error {}
/** Thrown inside the program when the user pressed Stop. */
export class Stopped extends Error {}

const VALID = new Set<number>([...Array(22).keys(), ...Array.from({ length: 14 }, (_, i) => 35 + i)]);

export class HW {
  mem: Int32Array;
  private buf = '';
  private lastFlush = 0;
  private timers = new Map<number, number>(); // pin -> time at which its tone stops
  private ticks = 0;
  private irqs = new Map<number, { mode: number; fn: () => void; last: number }>();
  private inIrq = false;

  constructor(sab: SharedArrayBuffer, private post: (m: WorkerOut) => void, private gen = 0) {
    this.mem = new Int32Array(sab);
  }

  /** Terminating a worker that is parked in Atomics.wait is not reliable, so stopping is cooperative too. */
  alive() {
    if (Atomics.load(this.mem, CTL) !== this.gen) throw new Stopped();
  }

  now() {
    return performance.now();
  }

  check(pin: number, what = 'GPIO') {
    this.alive();
    if (!Number.isInteger(pin) || !VALID.has(pin))
      throw new HwError(`${what} ${pin} bu kartta yok (kullanılabilir: 0-21, 35-48)`);
    return pin;
  }

  setMode(pin: number, mode: number) {
    this.check(pin);
    Atomics.store(this.mem, pinCell(pin, F_MODE), mode);
    if (mode !== MODE_OUTPUT) {
      Atomics.store(this.mem, pinCell(pin, F_PWM_FREQ), 0);
      this.settle();
    }
  }

  /**
   * Wait until the circuit has been re-solved with the registers as they are now,
   * so a read right after pinMode(INPUT_PULLUP) sees the pulled-up level.
   */
  settle() {
    const f = Atomics.load(this.mem, FRAME);
    if (f === 0) return; // nobody is solving (unit tests)
    const deadline = this.now() + 100;
    while (Atomics.load(this.mem, FRAME) < f + 2 && this.now() < deadline) {
      Atomics.wait(this.mem, FRAME, Atomics.load(this.mem, FRAME), 20);
      this.alive();
    }
  }

  write(pin: number, level: number) {
    this.check(pin);
    Atomics.store(this.mem, pinCell(pin, F_PWM_FREQ), 0);
    Atomics.store(this.mem, pinCell(pin, F_LEVEL), level ? 1 : 0);
  }

  level(pin: number) {
    return Atomics.load(this.mem, pinCell(pin, F_LEVEL));
  }

  mode(pin: number) {
    return Atomics.load(this.mem, pinCell(pin, F_MODE));
  }

  read(pin: number) {
    this.check(pin);
    if (this.mode(pin) === MODE_OUTPUT) return this.level(pin);
    if (!Atomics.load(this.mem, pinCell(pin, F_WAS_READ))) Atomics.store(this.mem, pinCell(pin, F_WAS_READ), 1);
    return Atomics.load(this.mem, pinCell(pin, F_IN_DIG));
  }

  readMv(pin: number) {
    this.check(pin);
    if (pin < 1 || pin > 20)
      throw new HwError(`GPIO ${pin} analog okuyamaz. ESP32-S3'te ADC pinleri GPIO 1-20.`);
    Atomics.store(this.mem, pinCell(pin, F_WAS_READ), 2); // 2 = read as analog
    // ADC2 is shared with the radio: with Wi-Fi up, these reads fail on real hardware
    if (pin >= 11 && Atomics.load(this.mem, WIFI) === 1) return 0;
    return Atomics.load(this.mem, pinCell(pin, F_IN_MV));
  }

  readAdc(pin: number) {
    return Math.min(ADC_MAX, Math.round((this.readMv(pin) / 3300) * ADC_MAX));
  }

  /** duty is 0..65535 */
  pwm(pin: number, freq: number, duty: number) {
    this.check(pin);
    Atomics.store(this.mem, pinCell(pin, F_MODE), MODE_OUTPUT);
    Atomics.store(this.mem, pinCell(pin, F_PWM_DUTY), Math.max(0, Math.min(65535, Math.round(duty))));
    Atomics.store(this.mem, pinCell(pin, F_PWM_FREQ), Math.max(1, Math.round(freq)));
  }

  pwmOff(pin: number) {
    this.check(pin);
    Atomics.store(this.mem, pinCell(pin, F_PWM_FREQ), 0);
    Atomics.store(this.mem, pinCell(pin, F_LEVEL), 0);
  }

  pwmFreq(pin: number) {
    return Atomics.load(this.mem, pinCell(pin, F_PWM_FREQ));
  }

  pwmDuty(pin: number) {
    return Atomics.load(this.mem, pinCell(pin, F_PWM_DUTY));
  }

  release(pin: number) {
    this.pwmOff(pin);
    Atomics.store(this.mem, pinCell(pin, F_MODE), MODE_INPUT);
  }

  neo(pin: number, r: number, g: number, b: number) {
    this.alive();
    if (pin !== RGB_PIN) return; // only the onboard pixel is modelled
    const c = (v: number) => Math.max(0, Math.min(255, v | 0));
    Atomics.store(this.mem, NEO, (c(r) << 16) | (c(g) << 8) | c(b));
  }

  // ---- sensors and bus devices the circuit has wired to a pin
  private dev(pin: number, kind: number): { a: number; b: number } | null {
    this.alive();
    if (pin < 0 || pin > 48 || Atomics.load(this.mem, pinCell(pin, F_DEV)) !== kind) return null;
    return { a: Atomics.load(this.mem, pinCell(pin, F_DEV_A)), b: Atomics.load(this.mem, pinCell(pin, F_DEV_B)) };
  }

  /** DHT reading in °C and %, or null when no powered sensor is on the pin. */
  dht(pin: number): { t: number; h: number } | null {
    const d = this.dev(pin, DEV_DHT);
    return d && { t: d.a / 10, h: d.b / 10 };
  }

  /** Echo pulse length of an HC-SR04 in microseconds (0 = no sensor). Blocks for as long as the pulse. */
  echoUs(pin: number): number {
    const d = this.dev(pin, DEV_ECHO);
    if (!d) return 0;
    const us = Math.round((d.a / 10) * 58.3);
    this.sleep(us / 1000);
    return us;
  }

  /** Is an I2C device wired to these pins? Returns its address or 0. */
  i2c(sda: number, scl: number): number {
    const d = this.dev(sda, DEV_I2C);
    return d && d.b === scl ? d.a : 0;
  }

  /** Send display/pixel data to the circuit. */
  send(key: string, data: unknown) {
    this.alive();
    this.post({ type: 'dev', key, data });
  }

  // ---- pin interrupts, emulated by watching the input level between statements
  /** mode: 1 rising, 2 falling, 3 change */
  attachIrq(pin: number, fn: () => void, mode: number) {
    this.check(pin);
    this.irqs.set(pin, { mode, fn, last: Atomics.load(this.mem, pinCell(pin, F_IN_DIG)) });
  }

  detachIrq(pin: number) {
    this.irqs.delete(pin);
  }

  pollIrqs() {
    if (!this.irqs.size || this.inIrq) return;
    for (const [pin, irq] of this.irqs) {
      const cur = Atomics.load(this.mem, pinCell(pin, F_IN_DIG));
      if (cur === irq.last) continue;
      irq.last = cur;
      if (irq.mode === 3 || (irq.mode === 1 && cur === 1) || (irq.mode === 2 && cur === 0)) {
        this.inIrq = true;
        try {
          irq.fn();
        } finally {
          this.inIrq = false;
        }
      }
    }
  }

  toneFor(pin: number, ms: number) {
    this.timers.set(pin, this.now() + ms);
  }

  cancelTone(pin: number) {
    this.timers.delete(pin);
  }

  private service() {
    if (this.timers.size) {
      const t = this.now();
      for (const [pin, end] of this.timers) {
        if (t >= end) {
          this.timers.delete(pin);
          this.pwmOff(pin);
        }
      }
    }
  }

  sleep(ms: number) {
    this.flush();
    if (!(ms > 0)) {
      this.service();
      return;
    }
    const end = this.now() + ms;
    for (;;) {
      this.service();
      this.pollIrqs();
      let rem = end - this.now();
      if (rem <= 0) return;
      if (this.irqs.size) rem = Math.min(rem, 4);
      for (const t of this.timers.values()) rem = Math.min(rem, Math.max(1, t - this.now()));
      if (Atomics.wait(this.mem, CTL, this.gen, rem) !== 'timed-out') this.alive();
    }
  }

  /** Called from every loop iteration of the sketch. */
  tick() {
    if (this.irqs.size) this.pollIrqs();
    if ((++this.ticks & 255) === 0) {
      this.alive();
      this.service();
      if (this.buf && this.now() - this.lastFlush > 40) this.flush();
    }
  }

  serialWrite(text: string) {
    this.buf += text;
    if (this.buf.length > 8192 || this.now() - this.lastFlush > 40) this.flush();
  }

  flush() {
    if (this.buf && Atomics.load(this.mem, CTL) === this.gen) {
      this.post({ type: 'serial', text: this.buf });
      this.buf = '';
    }
    this.lastFlush = this.now();
  }

  rxAvailable() {
    return Atomics.load(this.mem, RX_HEAD) - Atomics.load(this.mem, RX_TAIL);
  }

  rxPeek() {
    if (this.rxAvailable() <= 0) return -1;
    return Atomics.load(this.mem, RX_BASE + (Atomics.load(this.mem, RX_TAIL) % RX_SIZE));
  }

  rxRead() {
    const v = this.rxPeek();
    if (v >= 0) Atomics.add(this.mem, RX_TAIL, 1);
    return v;
  }
}

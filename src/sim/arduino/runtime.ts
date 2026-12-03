// The Arduino API offered to transpiled sketches (ESP32 Arduino core flavour).
import { HW, HwError, Stopped } from '../hw';
import {
  MODE_INPUT, MODE_INPUT_PULLDOWN, MODE_INPUT_PULLUP, MODE_OUTPUT, RGB_PIN,
} from '../shared';
import { API_CONSTS, API_FUNCS, CompileError, transpile } from './transpile';

const BUILTIN = 97; // LED_BUILTIN / RGB_BUILTIN on the S3 DevKitC (48 + SOC_GPIO_PIN_COUNT)

function fmtFloat(v: number, digits = 2) {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  return v.toFixed(Math.max(0, Math.min(20, digits)));
}

function fmtVal(v: unknown, fmt: number | undefined, ty: string): string {
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v === 'string') return v;
  if (typeof v !== 'number') return String(v);
  if (ty === 'char' && fmt === undefined) return String.fromCharCode(v);
  if (ty === 'float' || (ty !== 'int' && ty !== 'char' && !Number.isInteger(v))) return fmtFloat(v, fmt);
  if (fmt === 16 || fmt === 2 || fmt === 8) return (v >>> 0).toString(fmt).toUpperCase();
  return String(v);
}

function sprintf(fmt: string, args: unknown[]): string {
  let i = 0;
  return fmt.replace(/%([-0 +]*)(\d+)?(?:\.(\d+))?(?:l|ll|h)?([diufFsScxXeg%])/g, (_m, flags: string, width, prec, conv) => {
    if (conv === '%') return '%';
    const a = args[i++];
    let s: string;
    const n = Number(a);
    switch (conv) {
      case 'd': case 'i': case 'u': s = String(Math.trunc(n)); break;
      case 'f': case 'F': s = fmtFloat(n, prec === undefined ? 6 : Number(prec)); break;
      case 'e': s = n.toExponential(prec === undefined ? 6 : Number(prec)); break;
      case 'g': s = String(n); break;
      case 'x': s = (n >>> 0).toString(16); break;
      case 'X': s = (n >>> 0).toString(16).toUpperCase(); break;
      case 'c': s = typeof a === 'string' ? a : String.fromCharCode(n); break;
      default: s = typeof a === 'boolean' ? (a ? '1' : '0') : String(a);
    }
    const w = Number(width ?? 0);
    if (s.length < w) {
      if (flags.includes('-')) s = s.padEnd(w);
      else if (flags.includes('0') && conv !== 's') s = s.padStart(w, '0');
      else s = s.padStart(w);
    }
    return s;
  });
}

export function makeRuntime(hw: HW) {
  const start = hw.now();
  let adcBits = 12;
  let awBits = 8;
  let awFreq = 1000;
  const channels = new Map<number, { freq: number; bits: number; pins: Set<number> }>();
  const pinCfg = new Map<number, { freq: number; bits: number }>();

  const isBuiltin = (pin: number) => pin === BUILTIN;
  const dutyOf = (v: number, bits: number) => (Math.max(0, Math.min(v, (1 << bits) - 1)) / ((1 << bits) - 1)) * 65535;

  class Servo {
    pin = -1;
    us = 1500;
    attach(pin: number, _min?: number, _max?: number) {
      this.pin = hw.check(pin);
      this.apply();
      return 1;
    }
    detach() {
      if (this.pin >= 0) hw.pwmOff(this.pin);
      this.pin = -1;
    }
    attached() {
      return this.pin >= 0;
    }
    setPeriodHertz(_hz: number) {}
    write(angle: number) {
      if (angle > 200) return this.writeMicroseconds(angle);
      this.us = 500 + (Math.max(0, Math.min(180, angle)) / 180) * 2000;
      this.apply();
    }
    writeMicroseconds(us: number) {
      this.us = Math.max(500, Math.min(2500, us));
      this.apply();
    }
    read() {
      return Math.round(((this.us - 500) / 2000) * 180);
    }
    readMicroseconds() {
      return Math.round(this.us);
    }
    private apply() {
      if (this.pin >= 0) hw.pwm(this.pin, 50, (this.us / 20000) * 65535);
    }
  }

  const readLine = (until: number) => {
    let s = '';
    const deadline = hw.now() + 1000;
    for (;;) {
      const c = hw.rxRead();
      if (c < 0) {
        if (hw.now() > deadline) break;
        hw.sleep(5);
        continue;
      }
      if (c === until) break;
      s += String.fromCharCode(c);
    }
    return s;
  };

  const Serial = {
    begin(_baud?: number) {},
    end() {},
    flush() {},
    setTimeout(_ms: number) {},
    print(v: unknown, fmt?: number, ty = 'num') {
      hw.serialWrite(fmtVal(v, fmt, ty));
    },
    println(v: unknown, fmt?: number, ty = 'num') {
      hw.serialWrite(fmtVal(v, fmt, ty) + '\n');
    },
    printf(fmt: string, ...args: unknown[]) {
      hw.serialWrite(sprintf(fmt, args));
    },
    write(v: number | string) {
      hw.serialWrite(typeof v === 'string' ? v : String.fromCharCode(v));
    },
    available: () => hw.rxAvailable(),
    read: () => hw.rxRead(),
    peek: () => hw.rxPeek(),
    readString: () => readLine(-2),
    readStringUntil: (ch: number) => readLine(ch),
    parseInt() {
      const m = /-?\d+/.exec(readLine(10));
      return m ? Number(m[0]) : 0;
    },
    parseFloat() {
      const m = /-?\d+(\.\d+)?/.exec(readLine(10));
      return m ? Number(m[0]) : 0;
    },
  };

  const rt: Record<string, unknown> = {
    HIGH: 1, LOW: 0, INPUT: MODE_INPUT, OUTPUT: MODE_OUTPUT, INPUT_PULLUP: MODE_INPUT_PULLUP,
    INPUT_PULLDOWN: MODE_INPUT_PULLDOWN, LED_BUILTIN: BUILTIN, RGB_BUILTIN: BUILTIN, RGB_BRIGHTNESS: 64,
    PI: Math.PI, HALF_PI: Math.PI / 2, TWO_PI: Math.PI * 2, HEX: 16, DEC: 10, BIN: 2, OCT: 8,
    Serial, Servo,

    pinMode(pin: number, mode: number) {
      if (!isBuiltin(pin)) hw.setMode(pin, mode);
    },
    digitalWrite(pin: number, v: number | boolean) {
      if (isBuiltin(pin)) hw.neo(RGB_PIN, v ? 64 : 0, v ? 64 : 0, v ? 64 : 0);
      else hw.write(pin, v ? 1 : 0);
    },
    digitalRead: (pin: number) => hw.read(pin),
    analogRead: (pin: number) => hw.readAdc(pin) >> (12 - adcBits),
    analogReadMilliVolts: (pin: number) => hw.readMv(pin),
    analogReadResolution(bits: number) {
      adcBits = Math.max(9, Math.min(12, bits));
    },
    analogSetAttenuation() {},
    analogWrite(pin: number, v: number) {
      hw.pwm(pin, awFreq, dutyOf(v, awBits));
    },
    analogWriteResolution(a: number, b?: number) {
      awBits = b ?? a;
    },
    analogWriteFrequency(a: number, b?: number) {
      awFreq = b ?? a;
    },
    // LEDC, core 2.x style (channels) and 3.x style (pins)
    ledcSetup(ch: number, freq: number, bits: number) {
      channels.set(ch, { freq, bits, pins: channels.get(ch)?.pins ?? new Set() });
    },
    ledcAttachPin(pin: number, ch: number) {
      hw.check(pin);
      const c = channels.get(ch);
      if (!c) throw new HwError(`ledcAttachPin: önce ledcSetup(${ch}, ...) çağır`);
      c.pins.add(pin);
      hw.pwm(pin, c.freq, 0);
    },
    ledcAttach(pin: number, freq: number, bits: number) {
      pinCfg.set(hw.check(pin), { freq, bits });
      hw.pwm(pin, freq, 0);
      return true;
    },
    ledcWrite(target: number, duty: number) {
      const c = channels.get(target);
      if (c && !pinCfg.has(target)) {
        for (const p of c.pins) hw.pwm(p, c.freq, dutyOf(duty, c.bits));
        return;
      }
      const cfg = pinCfg.get(target);
      if (!cfg) throw new HwError(`ledcWrite: GPIO ${target} için önce ledcAttach() çağır`);
      hw.pwm(target, cfg.freq, dutyOf(duty, cfg.bits));
    },
    ledcWriteTone(target: number, freq: number) {
      const c = channels.get(target);
      const pins = c && !pinCfg.has(target) ? [...c.pins] : [target];
      for (const p of pins) freq > 0 ? hw.pwm(p, freq, 32768) : hw.pwmOff(p);
    },
    ledcDetach: (pin: number) => hw.pwmOff(pin),
    ledcDetachPin: (pin: number) => hw.pwmOff(pin),
    tone(pin: number, freq: number, ms?: number) {
      hw.cancelTone(pin);
      if (!(freq > 0)) return hw.pwmOff(pin);
      hw.pwm(pin, freq, 32768);
      if (ms !== undefined && ms > 0) hw.toneFor(pin, ms);
    },
    noTone(pin: number) {
      hw.cancelTone(pin);
      hw.pwmOff(pin);
    },
    neopixelWrite: (pin: number, r: number, g: number, b: number) => hw.neo(isBuiltin(pin) ? RGB_PIN : pin, r, g, b),
    rgbLedWrite: (pin: number, r: number, g: number, b: number) => hw.neo(isBuiltin(pin) ? RGB_PIN : pin, r, g, b),

    delay: (ms: number) => hw.sleep(ms),
    delayMicroseconds: (us: number) => hw.sleep(us / 1000),
    yield: () => hw.tick(),
    millis: () => Math.floor(hw.now() - start),
    micros: () => Math.floor((hw.now() - start) * 1000),

    map: (x: number, a: number, b: number, c: number, d: number) =>
      b === a ? c : Math.trunc(((x - a) * (d - c)) / (b - a) + c),
    constrain: (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x),
    min: Math.min, max: Math.max, abs: Math.abs, sq: (x: number) => x * x,
    sqrt: Math.sqrt, pow: Math.pow, sin: Math.sin, cos: Math.cos, tan: Math.tan, atan: Math.atan,
    atan2: Math.atan2, log: Math.log, exp: Math.exp, floor: Math.floor, ceil: Math.ceil,
    fabs: Math.abs, round: Math.round, isnan: Number.isNaN,
    radians: (d: number) => (d * Math.PI) / 180,
    degrees: (r: number) => (r * 180) / Math.PI,
    random(a: number, b?: number) {
      const lo = b === undefined ? 0 : a;
      const hi = b === undefined ? a : b;
      return hi <= lo ? lo : lo + Math.floor(Math.random() * (hi - lo));
    },
    randomSeed() {},
    bitRead: (v: number, b: number) => (v >> b) & 1,
    bit: (b: number) => 1 << b,
    lowByte: (v: number) => v & 255,
    highByte: (v: number) => (v >> 8) & 255,

    // helpers used by generated code
    __tick: () => hw.tick(),
    __arr(dims: number[], defJs: string, init?: unknown[]) {
      const def = JSON.parse(defJs === 'new Servo()' ? 'null' : defJs);
      const build = (d: number, src: unknown): unknown => {
        const given = Array.isArray(src) ? src : [];
        const len = Math.max(dims[d] || 0, given.length);
        return Array.from({ length: len }, (_, i) =>
          d + 1 < dims.length ? build(d + 1, given[i]) : i < given.length ? given[i] : defJs === 'new Servo()' ? new Servo() : def,
        );
      };
      return build(0, init);
    },
    __ix(arr: unknown[], i: number) {
      if (!Number.isInteger(i) || i < 0 || i >= arr.length)
        throw new HwError(`Dizi sınırı aşıldı: indeks ${i}, dizi boyutu ${arr.length}`);
      return i;
    },
    __at: (s: string, i: number) => (i >= 0 && i < s.length ? s.charCodeAt(i) : 0),
    __fmt: (v: number) => fmtFloat(v, 2),
    __str2: (v: number, n: number, ty: string) => fmtVal(v, n, ty === 'float' || !Number.isInteger(v) ? 'float' : 'int'),
    __toInt: (s: string) => parseInt(s, 10) || 0,
    __toFloat: (s: string) => parseFloat(s) || 0,
    __remove: (s: string, i: number, n?: number) => s.slice(0, i) + (n === undefined ? '' : s.slice(i + n)),
  };

  for (let i = 0; i < 20; i++) rt[`A${i}`] = i + 1;
  return rt;
}

/** Names the transpiler assumes exist; checked by the tests. */
export const requiredNames = [...Object.keys(API_FUNCS), ...Object.keys(API_CONSTS)];

export class SketchError extends Error {
  constructor(msg: string, public line?: number) {
    super(msg);
  }
}

export function compileSketch(code: string, hw: HW): { setup: () => void; loop: () => void } {
  let body: string;
  try {
    body = transpile(code);
  } catch (e) {
    if (e instanceof CompileError) throw new SketchError(e.message, e.line);
    throw e;
  }
  try {
    return new Function('__rt', body)(makeRuntime(hw));
  } catch (e) {
    throw runtimeError(e);
  }
}

export function runtimeError(e: unknown): SketchError {
  if (e instanceof SketchError || e instanceof Stopped) return e as SketchError;
  const err = e as Error;
  // `new Function` wraps the body in a two-line header, so generated line N is stack line N + 2.
  const m = /<anonymous>:(\d+):\d+/.exec(err?.stack ?? '');
  const line = m ? Number(m[1]) - 2 : undefined;
  let msg = err?.message ?? String(e);
  if (err instanceof RangeError && /call stack/i.test(msg)) msg = 'Sonsuz özyineleme (fonksiyon kendini durmadan çağırıyor)';
  return new SketchError(msg, line && line > 0 ? line : undefined);
}

export function runSketch(code: string, hw: HW, maxLoops = Infinity) {
  const { setup, loop } = compileSketch(code, hw);
  try {
    setup();
    for (let i = 0; i < maxLoops; i++) {
      loop();
      hw.tick();
    }
  } catch (e) {
    throw runtimeError(e);
  }
}

// The Arduino API offered to transpiled sketches (ESP32 Arduino core flavour).
import { CharLcd, Gfx } from '../devices';
import { HW, HwError, Stopped } from '../hw';
import { Net, fillTm, strftime, type Tm } from '../net';
import {
  I2C_SCL, I2C_SDA, MODE_INPUT, MODE_INPUT_PULLDOWN, MODE_INPUT_PULLUP, MODE_OUTPUT, RGB_PIN,
} from '../shared';
import { API_CONSTS, API_FUNCS, CLASSES, CompileError, transpile } from './transpile';

const BUILTIN = 97; // LED_BUILTIN / RGB_BUILTIN on the S3 DevKitC (48 + SOC_GPIO_PIN_COUNT)

function fmtFloat(v: number, digits = 2) {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  return v.toFixed(Math.max(0, Math.min(20, digits)));
}

function fmtVal(v: unknown, fmt: number | string | undefined, ty: string): string {
  // Serial.println(&timeinfo, "%H:%M:%S")
  if (v && typeof v === 'object' && 'tm_hour' in v) return strftime(typeof fmt === 'string' ? fmt : '%A, %B %d %Y %H:%M:%S', v as Tm);
  if (typeof fmt === 'string') fmt = undefined;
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

  // ---- Wi-Fi, HTTP, a tiny web server, and network time
  const net = new Net(hw);
  const WiFi = {
    begin(ssid?: string, _pass?: string) {
      net.begin(ssid ?? '');
      return 6;
    },
    status: () => (net.connected() ? 3 : 6),
    isConnected: () => net.connected(),
    localIP: () => net.ip(),
    RSSI: () => (net.connected() ? -52 : 0),
    macAddress: () => '34:85:18:00:53:33',
    SSID: () => net.ssid,
    disconnect() {
      net.disconnect();
      return true;
    },
    reconnect() {
      net.begin(net.ssid);
      return true;
    },
    mode: () => true,
    setSleep() {},
  };

  class WiFiClient {
    setInsecure() {}
    setCACert() {}
    stop() {}
  }

  class HTTPClient {
    private url = '';
    private headers: [string, string][] = [];
    private last = { code: 0, body: '' };
    begin(a: unknown, b?: unknown) {
      this.url = String(typeof b === 'string' ? b : a);
      this.headers = [];
      return true;
    }
    addHeader(k: string, v: string) {
      this.headers.push([k, v]);
    }
    setTimeout() {}
    private run(method: string, body?: string) {
      this.last = net.request(method, this.url, body, this.headers);
      return this.last.code;
    }
    GET() {
      return this.run('GET');
    }
    POST(body: string) {
      return this.run('POST', String(body ?? ''));
    }
    PUT(body: string) {
      return this.run('PUT', String(body ?? ''));
    }
    getString() {
      return this.last.body;
    }
    getSize() {
      return this.last.body.length;
    }
    errorToString(code: number) {
      return code < 0 ? 'connection refused' : '';
    }
    end() {}
  }

  class WebServer {
    private routes = new Map<string, () => void>();
    private fallback: (() => void) | null = null;
    private req: { path: string; args: Map<string, string> } | null = null;
    private sent = false;
    constructor(_port = 80) {}
    on(path: string, a: unknown, b?: unknown) {
      this.routes.set(path, (typeof b === 'function' ? b : a) as () => void);
    }
    onNotFound(fn: () => void) {
      this.fallback = fn;
    }
    begin() {
      hw.send('web', { ready: true });
    }
    handleClient() {
      const r = net.pollRequest();
      if (!r) return;
      this.req = r;
      this.sent = false;
      const fn = this.routes.get(r.path) ?? this.fallback;
      if (fn) fn();
      if (!this.sent) net.respond(r.path, 404, 'text/plain', fn ? 'Handler server.send() cagirmadi' : `Not found: ${r.path}`);
      this.req = null;
    }
    send(code: number, type?: string, body?: string) {
      if (!this.req) return;
      this.sent = true;
      net.respond(this.req.path, code, type ?? 'text/html', String(body ?? ''));
    }
    sendHeader() {}
    arg(name: string) {
      return this.req?.args.get(String(name)) ?? '';
    }
    hasArg(name: string) {
      return !!this.req?.args.has(String(name));
    }
    args() {
      return this.req?.args.size ?? 0;
    }
    uri() {
      return this.req?.path ?? '';
    }
  }

  let timeOffset: number | null = null;

  // ---- I2C bus and the libraries that sit on it
  const Wire = {
    sda: I2C_SDA,
    scl: I2C_SCL,
    begin(sda?: number, scl?: number) {
      if (sda !== undefined && scl !== undefined) {
        this.sda = hw.check(sda);
        this.scl = hw.check(scl);
      }
      return true;
    },
    setClock() {},
    end() {},
  };

  class DHT {
    constructor(private pin = -1, _type = 22) {}
    begin() {}
    readTemperature(fahrenheit = false) {
      const d = hw.dht(this.pin);
      return d ? (fahrenheit ? d.t * 1.8 + 32 : d.t) : NaN;
    }
    readHumidity() {
      return hw.dht(this.pin)?.h ?? NaN;
    }
    computeHeatIndex(t: number, _h: number) {
      return t;
    }
  }

  class Adafruit_NeoPixel {
    private px: Uint8Array;
    private bright = 255;
    constructor(private n = 0, private pin = -1, _type = 0) {
      this.px = new Uint8Array(Math.max(0, n) * 3);
    }
    begin() {
      if (this.pin !== RGB_PIN) hw.setMode(this.pin, MODE_OUTPUT);
    }
    numPixels() {
      return this.n;
    }
    Color(r: number, g: number, b: number) {
      return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
    }
    ColorHSV(hue: number, sat = 255, val = 255) {
      const h = (((hue % 65536) + 65536) % 65536) / 65536 * 6;
      const c = (val * sat) / 255;
      const x = c * (1 - Math.abs((h % 2) - 1));
      const m = val - c;
      const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
      return this.Color(Math.round(r + m), Math.round(g + m), Math.round(b + m));
    }
    gamma32(c: number) {
      return c;
    }
    setPixelColor(i: number, r: number, g?: number, b?: number) {
      if (i < 0 || i >= this.n) return;
      if (g === undefined) [r, g, b] = [(r >> 16) & 255, (r >> 8) & 255, r & 255];
      this.px.set([r, g, b ?? 0], i * 3);
    }
    getPixelColor(i: number) {
      return i < 0 || i >= this.n ? 0 : this.Color(this.px[i * 3], this.px[i * 3 + 1], this.px[i * 3 + 2]);
    }
    fill(c = 0, first = 0, count = 0) {
      const end = count ? Math.min(this.n, first + count) : this.n;
      for (let i = first; i < end; i++) this.setPixelColor(i, c);
    }
    clear() {
      this.px.fill(0);
    }
    setBrightness(b: number) {
      this.bright = Math.max(0, Math.min(255, b));
    }
    getBrightness() {
      return this.bright;
    }
    show() {
      const out = this.px.map((v) => (v * this.bright) / 255);
      if (this.pin === RGB_PIN) hw.neo(RGB_PIN, out[0], out[1], out[2]);
      hw.send(`px:${this.pin}`, { px: out });
    }
  }

  class Adafruit_SSD1306 {
    private g: Gfx;
    private ok = false;
    constructor(w = 128, h = 64, _wire?: unknown, _rst?: number) {
      this.g = new Gfx(w, h);
    }
    begin(_vcc?: number, _addr?: number) {
      this.ok = hw.i2c(Wire.sda, Wire.scl) !== 0;
      return this.ok;
    }
    display() {
      if (hw.i2c(Wire.sda, Wire.scl)) hw.send(`oled:${Wire.sda}`, { fb: this.g.fb.slice(), scl: Wire.scl });
    }
    clearDisplay() {
      this.g.clear();
      this.g.cx = this.g.cy = 0;
    }
    fillScreen(c: number) {
      this.g.fillRect(0, 0, this.g.w, this.g.h, c);
    }
    invertDisplay() {}
    dim() {}
    setRotation() {}
    width() {
      return this.g.w;
    }
    height() {
      return this.g.h;
    }
    getCursorX() {
      return this.g.cx;
    }
    getCursorY() {
      return this.g.cy;
    }
    setCursor(x: number, y: number) {
      this.g.cx = x | 0;
      this.g.cy = y | 0;
    }
    setTextSize(s: number) {
      this.g.size = Math.max(1, s | 0);
    }
    setTextColor(c: number, bg?: number) {
      this.g.fg = c;
      this.g.bg = bg ?? -1;
    }
    setTextWrap(w: boolean) {
      this.g.wrap = !!w;
    }
    print(v: unknown, fmt?: number, ty = 'num') {
      this.g.write(fmtVal(v, fmt, ty));
    }
    println(v: unknown, fmt?: number, ty = 'num') {
      this.g.write(fmtVal(v, fmt, ty) + '\n');
    }
    drawPixel(x: number, y: number, c: number) {
      this.g.pixel(x, y, c);
    }
    drawLine(x0: number, y0: number, x1: number, y1: number, c: number) {
      this.g.line(x0, y0, x1, y1, c);
    }
    drawFastHLine(x: number, y: number, w: number, c: number) {
      this.g.fillRect(x, y, w, 1, c);
    }
    drawFastVLine(x: number, y: number, h: number, c: number) {
      this.g.fillRect(x, y, 1, h, c);
    }
    drawRect(x: number, y: number, w: number, h: number, c: number) {
      this.g.rect(x, y, w, h, c);
    }
    fillRect(x: number, y: number, w: number, h: number, c: number) {
      this.g.fillRect(x, y, w, h, c);
    }
    drawCircle(x: number, y: number, r: number, c: number) {
      this.g.circle(x, y, r, c);
    }
    fillCircle(x: number, y: number, r: number, c: number) {
      this.g.circle(x, y, r, c, true);
    }
  }

  class LiquidCrystal_I2C {
    private lcd: CharLcd;
    private on = false;
    constructor(_addr = 0x27, cols = 16, rows = 2) {
      this.lcd = new CharLcd(cols, rows);
    }
    private push() {
      if (this.on && hw.i2c(Wire.sda, Wire.scl)) this.lcd.send(hw, Wire.sda, Wire.scl);
    }
    init() {
      this.on = true;
      this.push();
    }
    begin() {
      this.init();
    }
    backlight() {
      this.lcd.bl = true;
      this.push();
    }
    noBacklight() {
      this.lcd.bl = false;
      this.push();
    }
    clear() {
      this.lcd.clear();
      this.push();
    }
    home() {
      this.lcd.setCursor(0, 0);
    }
    setCursor(col: number, row: number) {
      this.lcd.setCursor(col, row);
    }
    print(v: unknown, fmt?: number, ty = 'num') {
      this.lcd.write(fmtVal(v, fmt, ty));
      this.push();
    }
    println(v: unknown, fmt?: number, ty = 'num') {
      this.print(v, fmt, ty);
    }
    write(v: number | string) {
      this.lcd.write(typeof v === 'string' ? v : String.fromCharCode(v));
      this.push();
    }
    display() {}
    noDisplay() {}
    cursor() {}
    noCursor() {}
    blink() {}
    noBlink() {}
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
    Serial, Servo, Wire, WiFi, WiFiClient, WiFiClientSecure: WiFiClient, HTTPClient, WebServer, DHT, Adafruit_NeoPixel, Adafruit_SSD1306, LiquidCrystal_I2C,
    SDA: I2C_SDA, SCL: I2C_SCL, DHT11: 11, DHT22: 22, DHT21: 21,
    NEO_GRB: 0, NEO_RGB: 0, NEO_RGBW: 0, NEO_KHZ800: 0, NEO_KHZ400: 0,
    SSD1306_SWITCHCAPVCC: 2, SSD1306_WHITE: 1, SSD1306_BLACK: 0, SSD1306_INVERSE: 2, WHITE: 1, BLACK: 0,
    pulseIn: (pin: number, _level?: number, _timeout?: number) => hw.echoUs(pin),
    RISING: 1, FALLING: 2, CHANGE: 3,
    WL_CONNECTED: 3, WL_DISCONNECTED: 6, WL_IDLE_STATUS: 0, WL_CONNECT_FAILED: 4, WL_NO_SSID_AVAIL: 1,
    WIFI_STA: 1, WIFI_AP: 2, WIFI_OFF: 0, HTTP_CODE_OK: 200, HTTP_GET: 1, HTTP_POST: 3,
    attachInterrupt(pin: number, fn: () => void, mode: number) {
      if (typeof fn !== 'function') throw new HwError('attachInterrupt: ikinci parametre bir fonksiyon adı olmalı');
      hw.attachIrq(pin, fn, mode);
    },
    detachInterrupt: (pin: number) => hw.detachIrq(pin),
    digitalPinToInterrupt: (pin: number) => pin,
    noInterrupts() {},
    interrupts() {},
    configTime(gmtOffset: number, dstOffset: number) {
      timeOffset = (gmtOffset || 0) + (dstOffset || 0);
    },
    getLocalTime(t: Tm) {
      // the clock is only known once the board has reached a time server
      if (timeOffset === null || !net.connected()) return false;
      fillTm(t, timeOffset);
      return true;
    },
    strlen: (s: string) => String(s).length,
    strcmp: (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0),
    atoi: (s: string) => parseInt(s, 10) || 0,
    atof: (s: string) => parseFloat(s) || 0,
    isDigit: (c: number) => c >= 48 && c <= 57,
    isAlpha: (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122),
    isSpace: (c: number) => c === 32 || (c >= 9 && c <= 13),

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
    __arr(dims: number[], make: () => unknown, init?: unknown[]) {
      const build = (d: number, src: unknown): unknown => {
        const given = Array.isArray(src) ? src : [];
        const len = Math.max(dims[d] || 0, given.length);
        return Array.from({ length: len }, (_, i) => (d + 1 < dims.length ? build(d + 1, given[i]) : i < given.length ? given[i] : make()));
      };
      return build(0, init);
    },
    __copy: function copy(v: unknown): unknown {
      if (Array.isArray(v)) return v.map(copy);
      if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype)
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)]));
      return v;
    },
    __sprintf: (fmt: string, ...args: unknown[]) => sprintf(String(fmt), args),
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
export const requiredNames = [...Object.keys(API_FUNCS), ...Object.keys(API_CONSTS), ...Object.keys(CLASSES)];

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

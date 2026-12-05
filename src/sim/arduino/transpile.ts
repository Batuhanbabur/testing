// Arduino C++ (a beginner-friendly subset) -> JavaScript.
//
// This is a behavioural simulator, not a compiler: the sketch is parsed with a
// small recursive-descent parser and re-emitted as JS that calls the Arduino
// runtime in runtime.ts. Types are tracked just enough to keep C semantics
// where beginners notice them (integer division, float->int truncation,
// printing chars/floats). Output lines are kept aligned with source lines so
// runtime errors can point back at the sketch.

export class CompileError extends Error {
  constructor(msg: string, public line: number) {
    super(msg);
  }
}

type Ty = string; // int | float | bool | char | String | void | num | <class name> | <t>[]

interface Tok {
  k: 'id' | 'num' | 'str' | 'chr' | 'op' | 'eof';
  v: string;
  line: number;
  isFloat?: boolean;
}

interface Expr {
  js: string;
  ty: Ty;
  lv?: boolean;
}

interface Sym {
  ty: Ty;
  js: string;
  fn?: { ret: Ty; params: Ty[] };
}

const TYPE_WORDS = new Set([
  'void', 'int', 'long', 'short', 'char', 'float', 'double', 'bool', 'boolean', 'byte', 'word',
  'String', 'uint8_t', 'int8_t', 'uint16_t', 'int16_t', 'uint32_t', 'int32_t', 'uint64_t',
  'int64_t', 'size_t', 'auto', 'unsigned', 'signed',
]);
// Library classes the runtime provides: method name -> return type.
// print/println get the argument's type appended, like Serial.
export const CLASSES: Record<string, Record<string, Ty>> = {
  Serial: {
    begin: 'void', end: 'void', print: 'void', println: 'void', printf: 'void', write: 'void', flush: 'void',
    setTimeout: 'void', available: 'int', read: 'int', peek: 'int', parseInt: 'int', parseFloat: 'float',
    readString: 'String', readStringUntil: 'String',
  },
  Wire: { begin: 'bool', setClock: 'void', end: 'void' },
  WiFi: {
    begin: 'int', status: 'int', isConnected: 'bool', localIP: 'String', RSSI: 'int', macAddress: 'String', SSID: 'String',
    disconnect: 'bool', mode: 'bool', setSleep: 'void', reconnect: 'bool',
  },
  HTTPClient: {
    begin: 'bool', GET: 'int', POST: 'int', PUT: 'int', getString: 'String', addHeader: 'void', end: 'void',
    setTimeout: 'void', errorToString: 'String', getSize: 'int',
  },
  WiFiClient: { setInsecure: 'void', stop: 'void' },
  WiFiClientSecure: { setInsecure: 'void', stop: 'void', setCACert: 'void' },
  WebServer: {
    on: 'void', onNotFound: 'void', begin: 'void', handleClient: 'void', send: 'void', arg: 'String', hasArg: 'bool',
    uri: 'String', args: 'int', sendHeader: 'void',
  },
  Servo: {
    attach: 'int', detach: 'void', write: 'void', writeMicroseconds: 'void', read: 'int',
    readMicroseconds: 'int', attached: 'bool', setPeriodHertz: 'void',
  },
  DHT: { begin: 'void', readTemperature: 'float', readHumidity: 'float', computeHeatIndex: 'float' },
  Adafruit_NeoPixel: {
    begin: 'void', show: 'void', setPixelColor: 'void', getPixelColor: 'int', Color: 'int', ColorHSV: 'int',
    fill: 'void', clear: 'void', setBrightness: 'void', getBrightness: 'int', numPixels: 'int', gamma32: 'int',
  },
  Adafruit_SSD1306: {
    begin: 'bool', display: 'void', clearDisplay: 'void', print: 'void', println: 'void', setCursor: 'void',
    setTextSize: 'void', setTextColor: 'void', setTextWrap: 'void', drawPixel: 'void', drawLine: 'void',
    drawRect: 'void', fillRect: 'void', drawCircle: 'void', fillCircle: 'void', drawFastHLine: 'void',
    drawFastVLine: 'void', fillScreen: 'void', invertDisplay: 'void', width: 'int', height: 'int',
    getCursorX: 'int', getCursorY: 'int', setRotation: 'void', dim: 'void',
  },
  LiquidCrystal_I2C: {
    init: 'void', begin: 'void', backlight: 'void', noBacklight: 'void', clear: 'void', home: 'void',
    setCursor: 'void', print: 'void', println: 'void', write: 'void', display: 'void', noDisplay: 'void',
    cursor: 'void', noCursor: 'void', blink: 'void', noBlink: 'void',
  },
};
/** Classes a sketch can declare variables of (Serial and Wire are ready-made objects). */
const DECLARABLE = Object.keys(CLASSES).filter((c) => c !== 'Serial' && c !== 'Wire' && c !== 'WiFi');
for (const c of DECLARABLE) TYPE_WORDS.add(c);

const QUALIFIERS = new Set(['const', 'static', 'volatile', 'constexpr', 'inline', 'extern']);
const UNSUPPORTED: Record<string, string> = {
  class: 'class', template: 'template',
  namespace: 'namespace', union: 'union', goto: 'goto', new: 'new', delete: 'delete',
  try: 'try/catch', throw: 'throw',
};
const JS_RESERVED = new Set([
  'let', 'var', 'function', 'in', 'of', 'typeof', 'instanceof', 'yield', 'await', 'arguments',
  'eval', 'this', 'null', 'undefined', 'with', 'export', 'import', 'super', 'debugger', 'async',
  'static', 'interface', 'package', 'private', 'protected', 'public', 'implements', 'enum',
]);

// Runtime functions the sketch may call, with their return type.
// 'arg' means "same type as the arguments".
export const API_FUNCS: Record<string, Ty> = {
  pinMode: 'void', digitalWrite: 'void', digitalRead: 'int', analogRead: 'int',
  analogReadMilliVolts: 'int', analogWrite: 'void', analogReadResolution: 'void',
  analogWriteResolution: 'void', analogWriteFrequency: 'void', analogSetAttenuation: 'void',
  ledcSetup: 'void', ledcAttachPin: 'void', ledcAttach: 'bool', ledcWrite: 'void',
  ledcWriteTone: 'void', ledcDetach: 'void', ledcDetachPin: 'void',
  tone: 'void', noTone: 'void',
  delay: 'void', delayMicroseconds: 'void', millis: 'int', micros: 'int', yield: 'void',
  map: 'int', constrain: 'arg', min: 'arg', max: 'arg', abs: 'arg', sq: 'arg',
  sqrt: 'float', pow: 'float', sin: 'float', cos: 'float', tan: 'float', atan: 'float',
  atan2: 'float', log: 'float', exp: 'float', floor: 'float', ceil: 'float', fabs: 'float',
  round: 'int', radians: 'float', degrees: 'float', isnan: 'bool',
  random: 'int', randomSeed: 'void',
  neopixelWrite: 'void', rgbLedWrite: 'void', pulseIn: 'int',
  attachInterrupt: 'void', detachInterrupt: 'void', digitalPinToInterrupt: 'int', noInterrupts: 'void', interrupts: 'void',
  configTime: 'void', getLocalTime: 'bool', strlen: 'int', strcmp: 'int', atoi: 'int', atof: 'float',
  isDigit: 'bool', isAlpha: 'bool', isSpace: 'bool',
  bitRead: 'int', bit: 'int', lowByte: 'int', highByte: 'int',
};

export const API_CONSTS: Record<string, Ty> = {
  HIGH: 'int', LOW: 'int', INPUT: 'int', OUTPUT: 'int', INPUT_PULLUP: 'int', INPUT_PULLDOWN: 'int',
  LED_BUILTIN: 'int', RGB_BUILTIN: 'int', RGB_BRIGHTNESS: 'int',
  PI: 'float', HALF_PI: 'float', TWO_PI: 'float',
  HEX: 'int', DEC: 'int', BIN: 'int', OCT: 'int',
  Serial: 'Serial', Wire: 'Wire', WiFi: 'WiFi', SDA: 'int', SCL: 'int',
  RISING: 'int', FALLING: 'int', CHANGE: 'int',
  WL_CONNECTED: 'int', WL_DISCONNECTED: 'int', WL_IDLE_STATUS: 'int', WL_CONNECT_FAILED: 'int', WL_NO_SSID_AVAIL: 'int',
  WIFI_STA: 'int', WIFI_AP: 'int', WIFI_OFF: 'int', HTTP_CODE_OK: 'int', HTTP_GET: 'int', HTTP_POST: 'int',
  DHT11: 'int', DHT22: 'int', DHT21: 'int', NEO_GRB: 'int', NEO_RGB: 'int', NEO_RGBW: 'int', NEO_KHZ800: 'int', NEO_KHZ400: 'int',
  SSD1306_SWITCHCAPVCC: 'int', SSD1306_WHITE: 'int', SSD1306_BLACK: 'int', SSD1306_INVERSE: 'int', WHITE: 'int', BLACK: 'int',
  ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`A${i}`, 'int'])),
};

const intLike = (t: Ty) => t === 'int' || t === 'char' || t === 'bool';
const isNum = (t: Ty) => intLike(t) || t === 'float' || t === 'num';

function joinTy(a: Ty, b: Ty): Ty {
  if (a === 'String' || b === 'String') return 'String';
  if (a === 'float' || b === 'float') return 'float';
  if (intLike(a) && intLike(b)) return 'int';
  return 'num';
}

function lex(src: string): Tok[] {
  const toks: Tok[] = [];
  const macros = new Map<string, Tok[]>();
  let i = 0;
  let line = 1;
  let lineStart = true;
  const n = src.length;
  const ops = [
    '<<=', '>>=', '++', '--', '->', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=',
    '*=', '/=', '%=', '&=', '|=', '^=', '::',
  ];
  const push = (t: Tok, out: Tok[]) => {
    if (t.k === 'id' && macros.has(t.v)) {
      for (const m of macros.get(t.v)!) out.push({ ...m, line: t.line });
    } else out.push(t);
  };
  const lexInto = (out: Tok[], stopAtNewline: boolean) => {
    while (i < n) {
      const c = src[i];
      if (c === '\n') {
        if (stopAtNewline) return;
        line++;
        i++;
        lineStart = true;
        continue;
      }
      if (c === ' ' || c === '\t' || c === '\r') {
        i++;
        continue;
      }
      if (c === '\\' && src[i + 1] === '\n') {
        i += 2;
        line++;
        continue;
      }
      if (c === '/' && src[i + 1] === '/') {
        while (i < n && src[i] !== '\n') i++;
        continue;
      }
      if (c === '/' && src[i + 1] === '*') {
        i += 2;
        while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
          if (src[i] === '\n') line++;
          i++;
        }
        i += 2;
        continue;
      }
      if (c === '#' && lineStart && !stopAtNewline) {
        const m = /^#\s*(\w+)/.exec(src.slice(i, i + 40));
        const dir = m ? m[1] : '';
        i += m ? m[0].length : 1;
        if (dir === 'define') {
          const nm = /^[ \t]+([A-Za-z_]\w*)/.exec(src.slice(i, i + 200));
          if (!nm) throw new CompileError('#define için bir isim gerekli', line);
          i += nm[0].length;
          if (src[i] === '(')
            throw new CompileError(
              `Parametreli makrolar desteklenmiyor (#define ${nm[1]}(...)). Bunun yerine fonksiyon yaz.`,
              line,
            );
          const body: Tok[] = [];
          lexInto(body, true);
          macros.set(nm[1], body);
        } else {
          while (i < n && src[i] !== '\n') i++;
        }
        continue;
      }
      lineStart = false;
      if (/[A-Za-z_]/.test(c)) {
        let j = i + 1;
        while (j < n && /\w/.test(src[j])) j++;
        push({ k: 'id', v: src.slice(i, j), line }, out);
        i = j;
        continue;
      }
      if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1] ?? ''))) {
        const m = /^(0[xX][0-9a-fA-F]+|0[bB][01]+|(?:\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?))([uUlLfF]*)/.exec(
          src.slice(i, i + 64),
        )!;
        const body = m[1];
        const hexOrBin = /^0[xXbB]/.test(body);
        const isFloat = !hexOrBin && (/[.eE]/.test(body) || /[fF]/.test(m[2]));
        out.push({ k: 'num', v: String(Number(body)), line, isFloat });
        i += m[0].length;
        continue;
      }
      if (c === '"' || c === "'") {
        let j = i + 1;
        let s = '';
        while (j < n && src[j] !== c) {
          if (src[j] === '\n') throw new CompileError('Metin kapatılmamış', line);
          if (src[j] === '\\') {
            const e = src[j + 1];
            const map: Record<string, string> = { n: '\n', t: '\t', r: '\r', '0': '\0', '\\': '\\', '"': '"', "'": "'" };
            if (e === 'x') {
              const h = /^[0-9a-fA-F]{1,2}/.exec(src.slice(j + 2, j + 4));
              s += String.fromCharCode(parseInt(h ? h[0] : '0', 16));
              j += 2 + (h ? h[0].length : 0);
            } else {
              s += map[e] ?? e;
              j += 2;
            }
          } else s += src[j++];
        }
        if (j >= n) throw new CompileError('Metin kapatılmamış', line);
        if (c === '"') out.push({ k: 'str', v: s, line });
        else out.push({ k: 'chr', v: String(s.charCodeAt(0) || 0), line });
        i = j + 1;
        continue;
      }
      const three = src.slice(i, i + 3);
      const two = src.slice(i, i + 2);
      if (ops.includes(three)) {
        out.push({ k: 'op', v: three, line });
        i += 3;
      } else if (ops.includes(two)) {
        out.push({ k: 'op', v: two, line });
        i += 2;
      } else if ('+-*/%<>=!&|^~?:;,.(){}[]'.includes(c)) {
        out.push({ k: 'op', v: c, line });
        i++;
      } else throw new CompileError(`Beklenmeyen karakter '${c}'`, line);
    }
  };
  lexInto(toks, false);
  toks.push({ k: 'eof', v: '<dosya sonu>', line });
  return toks;
}

class Parser {
  pos = 0;
  out: string[] = [];
  outLine = 1;
  statics: string[] = [];
  scopes: Map<string, Sym>[] = [new Map()];
  enumTypes = new Set<string>();
  /** struct name -> field name -> type */
  structs = new Map<string, Map<string, Ty>>([
    ['tm', new Map(['tm_sec', 'tm_min', 'tm_hour', 'tm_mday', 'tm_mon', 'tm_year', 'tm_wday', 'tm_yday', 'tm_isdst'].map((f) => [f, 'int']))],
  ]);
  curRet: Ty = 'void';
  uid = 0;

  constructor(public toks: Tok[]) {}

  // --- token helpers
  get t() {
    return this.toks[this.pos];
  }
  peek(o = 1) {
    return this.toks[Math.min(this.pos + o, this.toks.length - 1)];
  }
  err(msg: string, tok: Tok = this.t): never {
    throw new CompileError(msg, tok.line);
  }
  is(v: string, tok: Tok = this.t) {
    return (tok.k === 'op' || tok.k === 'id') && tok.v === v;
  }
  eat(v: string) {
    if (this.is(v)) {
      this.pos++;
      return true;
    }
    return false;
  }
  expect(v: string) {
    if (!this.eat(v)) this.err(`'${v}' bekleniyordu, '${this.t.v}' bulundu`);
  }
  ident(): string {
    if (this.t.k !== 'id') this.err(`İsim bekleniyordu, '${this.t.v}' bulundu`);
    return this.toks[this.pos++].v;
  }
  isTypeStart(tok: Tok = this.t) {
    return tok.k === 'id' && (TYPE_WORDS.has(tok.v) || QUALIFIERS.has(tok.v) || this.enumTypes.has(tok.v) || this.structs.has(tok.v) || tok.v === 'struct');
  }

  // --- output helpers (keep JS lines aligned with source lines)
  emit(s: string, line?: number) {
    if (line !== undefined) {
      while (this.outLine < line) {
        this.out.push('\n');
        this.outLine++;
      }
    }
    this.out.push(s);
  }

  // --- scopes
  lookup(name: string): Sym | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const s = this.scopes[i].get(name);
      if (s) return s;
    }
    return undefined;
  }
  declare(name: string, ty: Ty, tok: Tok, js?: string): Sym {
    const scope = this.scopes[this.scopes.length - 1];
    const sym: Sym = { ty, js: js ?? (JS_RESERVED.has(name) ? name + '$' : name) };
    scope.set(name, sym);
    return sym;
  }

  // --- types
  parseType(): { ty: Ty; isStatic: boolean; byRef?: boolean } {
    let isStatic = false;
    let byRef = false;
    const words: string[] = [];
    const start = this.t;
    while (this.isTypeStart()) {
      const w = this.toks[this.pos++].v;
      if (w === 'static') isStatic = true;
      else if (!QUALIFIERS.has(w) && w !== 'struct') words.push(w);
    }
    if (!words.length) this.err('Tür bekleniyordu', start);
    let ty: Ty;
    const has = (w: string) => words.includes(w);
    if (has('void')) ty = 'void';
    else if (has('float') || has('double')) ty = 'float';
    else if (has('bool') || has('boolean')) ty = 'bool';
    else if (has('String')) ty = 'String';
    else if (words.some((w) => DECLARABLE.includes(w))) ty = words.find((w) => DECLARABLE.includes(w))!;
    else if (words.some((w) => this.structs.has(w))) ty = words.find((w) => this.structs.has(w))!;
    else if (has('auto')) ty = 'auto';
    else if (has('char') && !has('unsigned')) ty = 'char';
    else ty = 'int';
    if (this.is('*')) {
      if (ty === 'char') {
        this.pos++;
        ty = 'String';
        while (this.t.k === 'id' && QUALIFIERS.has(this.t.v)) this.pos++;
      } else this.err('İşaretçiler (pointer) desteklenmiyor');
    }
    if (this.is('&')) {
      // a struct is handed over by reference anyway, so `Nokta &p` just works
      if (this.structs.has(ty)) {
        this.pos++;
        byRef = true;
      } else this.err('Referans parametreler (&) yalnızca struct türleri için destekleniyor');
    }
    return { ty, isStatic, byRef };
  }

  defaultFor(ty: Ty): string {
    if (ty === 'bool') return 'false';
    if (ty === 'String') return '""';
    if (DECLARABLE.includes(ty)) return `new ${ty}()`;
    if (this.structs.has(ty)) return `${ty}$new()`;
    return '0';
  }

  coerce(e: Expr, target: Ty): string {
    if (target === 'int' || target === 'char') {
      if (e.ty === 'float' || e.ty === 'num' || e.ty === 'auto') return `Math.trunc(${e.js})`;
      return e.js;
    }
    if (target === 'bool') return e.ty === 'bool' ? e.js : `!!(${e.js})`;
    if (target === 'String' && isNum(e.ty)) return this.toStr(e);
    // structs are values in C: assigning or passing one copies it
    if (this.structs.has(target) && e.ty === target) return `__copy(${e.js})`;
    return e.js;
  }

  toStr(e: Expr): string {
    if (e.ty === 'float') return `__fmt(${e.js})`;
    if (e.ty === 'char') return `String.fromCharCode(${e.js})`;
    if (e.ty === 'bool') return `String(+(${e.js}))`;
    if (e.ty === 'String') return e.js;
    return `String(${e.js})`;
  }

  // --- program
  prescan() {
    for (let i = 0; i + 1 < this.toks.length; i++) {
      const t = this.toks[i];
      if (t.k !== 'id' || t.v !== 'struct') continue;
      const n = this.toks[i + 1];
      if (n.k === 'id' && this.is('{', this.toks[i + 2]) && !this.structs.has(n.v)) this.structs.set(n.v, new Map());
      else if (this.is('{', n)) {
        // typedef struct { ... } Name;
        let d = 0;
        for (let k = i + 1; k < this.toks.length; k++) {
          if (this.is('{', this.toks[k])) d++;
          else if (this.is('}', this.toks[k]) && --d === 0) {
            const nm = this.toks[k + 1];
            if (nm?.k === 'id' && !this.structs.has(nm.v)) this.structs.set(nm.v, new Map());
            break;
          }
        }
      }
    }
    // Register user functions up front so they can be called before their definition.
    let depth = 0;
    for (let i = 0; i < this.toks.length; i++) {
      const t = this.toks[i];
      if (t.k === 'op' && t.v === '{') depth++;
      else if (t.k === 'op' && t.v === '}') depth--;
      else if (depth === 0 && t.k === 'id' && !this.isTypeStart(t) && this.is('(', this.toks[i + 1])) {
        // walk back over the return type
        let j = i - 1;
        const tyWords: string[] = [];
        while (j >= 0 && (this.isTypeStart(this.toks[j]) || this.toks[j].v === 'IRAM_ATTR' || this.toks[j].v === '*')) {
          tyWords.push(this.toks[j].v);
          j--;
        }
        if (!tyWords.some((w) => TYPE_WORDS.has(w)) || tyWords.some((w) => DECLARABLE.includes(w))) continue;
        if (!this.looksLikeParams(i + 2)) continue;
        const tyOf = (ws: string[]): Ty =>
          ws.some((w) => this.structs.has(w)) ? ws.find((w) => this.structs.has(w))! + (ws.includes('&') ? '&' : '')
          : ws.includes('[') || ws.includes('*')
            ? ws.includes('char') && ws.includes('*') ? 'String' : 'arr'
            : ws.includes('void') ? 'void'
            : ws.includes('float') || ws.includes('double') ? 'float'
            : ws.includes('bool') || ws.includes('boolean') ? 'bool'
            : ws.includes('String') ? 'String'
            : ws.includes('char') && !ws.includes('unsigned') ? 'char'
            : 'int';
        const params: Ty[] = [];
        let k = i + 2;
        let cur: string[] = [];
        let d = 0;
        for (; k < this.toks.length; k++) {
          const p = this.toks[k];
          if (p.v === '(' && p.k === 'op') d++;
          if (p.v === ')' && p.k === 'op') {
            if (d === 0) break;
            d--;
          }
          if (p.v === ',' && d === 0) {
            params.push(tyOf(cur));
            cur = [];
          } else cur.push(p.v);
        }
        if (cur.length && !(cur.length === 1 && cur[0] === 'void')) params.push(tyOf(cur));
        const after = this.toks[k + 1];
        if (!after || !(this.is('{', after) || this.is(';', after))) continue;
        const sym = this.declare(t.v, 'fn', t);
        sym.fn = { ret: tyOf(tyWords), params };
        i = k;
      }
    }
  }

  parseProgram(): string {
    this.prescan();
    while (this.t.k !== 'eof') this.parseTopLevel();
    for (const need of ['setup', 'loop']) {
      if (!this.lookup(need)?.fn)
        throw new CompileError(`Arduino kodunda ${need}() fonksiyonu olmalı`, 1);
    }
    return this.statics.join('') + this.out.join('');
  }

  checkUnsupported() {
    if (this.t.k === 'id' && UNSUPPORTED[this.t.v])
      this.err(`'${UNSUPPORTED[this.t.v]}' bu simülatörde desteklenmiyor`);
  }

  parseTopLevel() {
    this.checkUnsupported();
    if (this.eat(';')) return;
    if (this.is('enum')) return this.parseEnum();
    if (this.isStructDecl()) return this.parseStruct();
    if (!this.isTypeStart()) this.err(`Beklenmeyen '${this.t.v}'`);
    const line = this.t.line;
    const { ty, isStatic } = this.parseType();
    if (this.is('IRAM_ATTR')) this.pos++;
    const nameTok = this.t;
    const name = this.ident();
    if (this.is('(') && !DECLARABLE.includes(ty) && this.looksLikeParams(this.pos + 1)) {
      this.parseFunction(name, nameTok, ty, line);
    } else {
      this.pos--; // parseDeclarators re-reads the name
      const s = this.parseDeclarators(ty, false);
      this.expect(';');
      if (s) this.emit(s + ';', line);
    }
  }

  isStructDecl() {
    if (this.is('typedef')) {
      if (this.is('struct', this.peek())) return true;
      this.err("'typedef' yalnızca 'typedef struct { ... } Ad;' biçiminde destekleniyor");
    }
    return this.is('struct') && (this.is('{', this.peek()) || this.is('{', this.peek(2)));
  }

  /** struct Ad { ... };  or  typedef struct { ... } Ad;  -> a JS factory function Ad$new() */
  parseStruct() {
    const line = this.t.line;
    const isTypedef = this.eat('typedef');
    this.expect('struct');
    let name = this.t.k === 'id' && !this.is('{') ? this.ident() : '';
    this.expect('{');
    const fields = new Map<string, Ty>();
    const inits: string[] = [];
    while (!this.is('}')) {
      if (this.t.k === 'eof') this.err("'}' eksik");
      if (!this.isTypeStart()) this.err(`struct içinde yalnızca alan tanımları olabilir, '${this.t.v}' bulundu`);
      const { ty } = this.parseType();
      if (this.is('(', this.peek())) this.err('struct içinde fonksiyon (metot) desteklenmiyor');
      // reuse the variable-declaration parser in a throwaway scope
      this.scopes.push(new Map());
      const decl = this.parseDeclarators(ty, false);
      for (const [fname, sym] of this.scopes.pop()!) fields.set(fname, sym.ty);
      this.expect(';');
      inits.push(decl.replace(/^let /, ''));
    }
    this.expect('}');
    if (isTypedef || (!name && this.t.k === 'id')) name = this.ident();
    if (!name) this.err('struct için bir ad gerekli');
    this.expect(';');
    this.structs.set(name, fields);
    // fields are built as locals so later defaults can refer to earlier ones, then packed into an object
    const names = [...fields.keys()].map((f) => (JS_RESERVED.has(f) ? `${f}: ${f}$` : f));
    this.emit(`function ${name}$new() { ${inits.length ? `let ${inits.join(', ')};` : ''} return { ${names.join(', ')} }; }`, line);
  }

  /** `{ 1, 2.5, "x" }` for a struct, in field order */
  structInit(name: string): string {
    const fields = [...this.structs.get(name)!];
    this.expect('{');
    const parts: string[] = [];
    for (let i = 0; !this.is('}'); i++) {
      if (i >= fields.length) this.err(`${name} yalnızca ${fields.length} alana sahip`);
      const [fname, fty] = fields[i];
      if (this.eat('.')) this.err('Adlandırılmış başlatıcı (.alan = değer) desteklenmiyor; değerleri sırayla yaz');
      let value: string;
      if (fty.endsWith('[]')) value = this.parseInitList(fty.replace(/(\[\])+$/, ''), (fty.match(/\[\]/g) ?? []).length);
      else if (this.structs.has(fty) && this.is('{')) value = this.structInit(fty);
      else value = this.coerce(this.parseAssign(), fty);
      parts.push(`${fname}: ${value}`);
      if (!this.eat(',')) break;
    }
    this.expect('}');
    return `Object.assign(${name}$new(), { ${parts.join(', ')} })`;
  }

  /** After a '(' at top level: parameter list (function) or constructor arguments (variable)? */
  looksLikeParams(i: number) {
    const t = this.toks[i];
    return this.is(')', t) || (this.isTypeStart(t) && !this.is('(', this.toks[i + 1]));
  }

  parseEnum() {
    const line = this.t.line;
    this.expect('enum');
    if (this.is('class')) this.err("'enum class' desteklenmiyor, düz 'enum' kullan");
    if (this.t.k === 'id') this.enumTypes.add(this.ident());
    this.expect('{');
    let base: string | null = null;
    let off = 0;
    const parts: string[] = [];
    while (!this.is('}')) {
      const tok = this.t;
      const nm = this.ident();
      if (this.eat('=')) {
        base = this.parseAssign().js;
        off = 0;
      }
      const val = base === null ? String(off) : `(${base}) + ${off}`;
      off++;
      const sym = this.declare(nm, 'int', tok);
      parts.push(`${sym.js} = ${val}`);
      if (!this.eat(',')) break;
    }
    this.expect('}');
    this.eat(';');
    if (parts.length) this.emit(`const ${parts.join(', ')};`, line);
  }

  parseFunction(name: string, nameTok: Tok, ret: Ty, line: number) {
    this.expect('(');
    const params: { name: string; ty: Ty; tok: Tok; byRef?: boolean }[] = [];
    if (this.is('void') && this.is(')', this.peek())) this.pos++;
    while (!this.is(')')) {
      let { ty, byRef } = this.parseType();
      const tok = this.t;
      const pname = this.t.k === 'id' ? this.ident() : `_p${params.length}`;
      while (this.eat('[')) {
        if (!this.is(']')) this.parseAssign();
        this.expect(']');
        ty += '[]';
      }
      if (this.is('=')) this.err('Varsayılan parametre değerleri desteklenmiyor');
      params.push({ name: pname, ty, tok, byRef });
      if (!this.eat(',')) break;
    }
    this.expect(')');
    let sym = this.scopes[0].get(name);
    if (!sym) sym = this.declare(name, 'fn', nameTok);
    // `Nokta&` marks a by-reference struct parameter, so callers do not copy the argument
    sym.fn = { ret, params: params.map((p) => (p.byRef ? `${p.ty}&` : p.ty)) };
    if (this.eat(';')) return; // prototype
    if (!this.is('{')) this.err("Fonksiyon gövdesi için '{' bekleniyordu");
    this.scopes.push(new Map());
    const jsParams = params.map((p) => this.declare(p.name, p.ty, p.tok).js);
    this.curRet = ret;
    this.emit(`function ${sym.js}(${jsParams.join(', ')}) `, line);
    this.parseBlock(false);
    this.scopes.pop();
    this.curRet = 'void';
  }

  // Parses "name [dims] [= init], ..." for an already-parsed base type.
  // Returns a JS "let ..." string (no trailing semicolon), or '' if nothing to emit.
  parseDeclarators(baseTy: Ty, isStatic: boolean): string {
    const decls: string[] = [];
    do {
      const tok = this.t;
      if (this.is('*')) this.err('İşaretçiler (pointer) desteklenmiyor');
      const name = this.ident();
      let ty = baseTy;
      const dims: (string | null)[] = [];
      while (this.eat('[')) {
        dims.push(this.is(']') ? null : this.parseAssign().js);
        this.expect(']');
      }
      let init: string;
      if (dims.length) {
        if (ty === 'char' && dims.length === 1) {
          // char buf[] = "text"  -> treated as a String
          if (this.eat('=')) {
            const e = this.parseAssign();
            if (e.ty !== 'String') this.err('char dizisi yalnızca bir metinle başlatılabilir', tok);
            init = e.js;
          } else init = '""';
          ty = 'String';
        } else {
          if (ty === 'auto' || ty === 'void') this.err('Dizi türü geçersiz', tok);
          const def = `() => ${this.defaultFor(ty)}`;
          const dimList = `[${dims.map((d) => d ?? '0').join(', ')}]`;
          if (this.eat('=')) {
            const list = this.parseInitList(ty, dims.length);
            init = `__arr(${dimList}, ${def}, ${list})`;
          } else {
            if (dims.some((d) => d === null)) this.err('Dizi boyutu gerekli', tok);
            init = `__arr(${dimList}, ${def})`;
          }
          ty = ty + '[]'.repeat(dims.length);
        }
      } else if (this.structs.has(ty) && this.is('=') && this.is('{', this.peek())) {
        this.pos++;
        init = this.structInit(ty);
      } else if (this.eat('=')) {
        const e = this.parseAssign();
        if (ty === 'auto') ty = e.ty === 'auto' ? 'num' : e.ty;
        init = this.coerce(e, ty);
      } else if (this.is('(') && DECLARABLE.includes(ty)) {
        init = `new ${ty}(${this.parseArgs().map((a) => a.js).join(', ')})`;
      } else if (this.is('(') && (ty === 'String' || isNum(ty))) {
        this.pos++;
        const e = this.parseAssign();
        this.expect(')');
        init = this.coerce(e, ty);
      } else {
        if (ty === 'auto') this.err("'auto' için başlangıç değeri gerekli", tok);
        init = this.defaultFor(ty);
      }
      if (isStatic) {
        const mangled = `${name}$s${this.uid++}`;
        this.declare(name, ty, tok, mangled);
        this.statics.push(`let ${mangled} = ${init};`);
      } else {
        const sym = this.declare(name, ty, tok);
        decls.push(`${sym.js} = ${init}`);
      }
    } while (this.eat(','));
    return decls.length ? `let ${decls.join(', ')}` : '';
  }

  parseInitList(elemTy: Ty, depth: number): string {
    if (!this.is('{')) {
      const e = this.parseAssign();
      return this.coerce(e, elemTy);
    }
    this.expect('{');
    const items: string[] = [];
    while (!this.is('}')) {
      items.push(
        depth > 1 ? this.parseInitList(elemTy, depth - 1)
        : this.structs.has(elemTy) && this.is('{') ? this.structInit(elemTy)
        : this.coerce(this.parseAssign(), elemTy),
      );
      if (!this.eat(',')) break;
    }
    this.expect('}');
    return `[${items.join(', ')}]`;
  }

  // --- statements
  parseBlock(newScope = true) {
    const open = this.t;
    this.expect('{');
    if (newScope) this.scopes.push(new Map());
    this.emit('{', open.line);
    while (!this.is('}')) {
      if (this.t.k === 'eof') this.err("'}' eksik", open);
      this.parseStatement();
    }
    this.emit('}', this.t.line);
    this.pos++;
    if (newScope) this.scopes.pop();
  }

  // A loop/if body: always emitted as a braced block.
  parseBody(tick: boolean) {
    this.emit(tick ? '{__tick();' : '{');
    this.scopes.push(new Map());
    this.parseStatement();
    this.scopes.pop();
    this.emit('}');
  }

  parseStatement() {
    this.checkUnsupported();
    const tok = this.t;
    const line = tok.line;
    if (this.is('{')) return this.parseBlock();
    if (this.eat(';')) return;
    if (tok.k === 'id') {
      switch (tok.v) {
        case 'if': {
          this.pos++;
          this.expect('(');
          const c = this.parseExpr();
          this.expect(')');
          this.emit(`if (${c.js}) `, line);
          this.parseBody(false);
          if (this.is('else')) {
            this.emit(' else ', this.t.line);
            this.pos++;
            this.parseBody(false);
          }
          return;
        }
        case 'while': {
          this.pos++;
          this.expect('(');
          const c = this.parseExpr();
          this.expect(')');
          this.emit(`while (${c.js}) `, line);
          this.parseBody(true);
          return;
        }
        case 'do': {
          this.pos++;
          this.emit('do ', line);
          this.parseBody(true);
          this.expect('while');
          this.expect('(');
          const c = this.parseExpr();
          this.expect(')');
          this.expect(';');
          this.emit(` while (${c.js});`);
          return;
        }
        case 'for': {
          this.pos++;
          this.expect('(');
          this.scopes.push(new Map());
          let init = '';
          if (!this.is(';')) {
            if (this.isTypeStart()) {
              const { ty } = this.parseType();
              init = this.parseDeclarators(ty, false);
            } else init = this.parseExpr().js;
          }
          this.expect(';');
          const cond = this.is(';') ? '' : this.parseExpr().js;
          this.expect(';');
          const step = this.is(')') ? '' : this.parseExpr().js;
          this.expect(')');
          this.emit(`for (${init}; ${cond}; ${step}) `, line);
          this.parseBody(true);
          this.scopes.pop();
          return;
        }
        case 'switch': {
          this.pos++;
          this.expect('(');
          const c = this.parseExpr();
          this.expect(')');
          this.expect('{');
          this.emit(`switch (${c.js}) {`, line);
          this.scopes.push(new Map());
          while (!this.is('}')) {
            if (this.t.k === 'eof') this.err("'}' eksik", tok);
            if (this.is('case')) {
              const l = this.t.line;
              this.pos++;
              const v = this.parseTernary();
              this.expect(':');
              this.emit(`case ${v.js}: `, l);
            } else if (this.is('default')) {
              const l = this.t.line;
              this.pos++;
              this.expect(':');
              this.emit('default: ', l);
            } else this.parseStatement();
          }
          this.pos++;
          this.scopes.pop();
          this.emit('}');
          return;
        }
        case 'break':
        case 'continue':
          this.pos++;
          this.expect(';');
          this.emit(`${tok.v};`, line);
          return;
        case 'return': {
          this.pos++;
          if (this.eat(';')) {
            this.emit('return;', line);
            return;
          }
          const e = this.parseExpr();
          this.expect(';');
          this.emit(`return ${this.coerce(e, this.curRet)};`, line);
          return;
        }
        case 'enum':
          return this.parseEnum();
        case 'struct':
        case 'typedef':
          if (this.isStructDecl()) return this.parseStruct();
          break;
        case 'else':
          this.err("'else' öncesinde 'if' yok");
      }
      // declaration?  (a type word followed by '(' is a cast expression, e.g. int(x))
      if (this.isTypeStart() && !this.is('(', this.peek())) {
        const { ty, isStatic } = this.parseType();
        const s = this.parseDeclarators(ty, isStatic);
        this.expect(';');
        if (s) this.emit(s + ';', line);
        return;
      }
    }
    const e = this.parseExpr();
    this.expect(';');
    this.emit(e.js + ';', line);
  }

  // --- expressions
  parseExpr(): Expr {
    let e = this.parseAssign();
    while (this.eat(',')) {
      const r = this.parseAssign();
      e = { js: `${e.js}, ${r.js}`, ty: r.ty };
    }
    return e;
  }

  parseAssign(): Expr {
    const start = this.t;
    const lhs = this.parseTernary();
    const op = this.t;
    if (op.k === 'op' && ['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='].includes(op.v)) {
      if (!lhs.lv) this.err('Atamanın sol tarafı bir değişken olmalı', start);
      this.pos++;
      const rhs = this.parseAssign();
      if (op.v === '=') return { js: `(${lhs.js} = ${this.coerce(rhs, lhs.ty)})`, ty: lhs.ty };
      const bop = op.v.slice(0, -1);
      if (lhs.ty === 'String' && bop === '+')
        return { js: `(${lhs.js} += ${this.toStr(rhs)})`, ty: 'String' };
      if (intLike(lhs.ty) && (bop === '/' || !intLike(rhs.ty)) && '+-*/'.includes(bop))
        return { js: `(${lhs.js} = Math.trunc(${lhs.js} ${bop} ${rhs.js}))`, ty: lhs.ty };
      return { js: `(${lhs.js} ${op.v} ${rhs.js})`, ty: lhs.ty };
    }
    return lhs;
  }

  parseTernary(): Expr {
    const c = this.parseBinary(0);
    if (this.eat('?')) {
      const a = this.parseAssign();
      this.expect(':');
      const b = this.parseAssign();
      return { js: `(${c.js} ? ${a.js} : ${b.js})`, ty: a.ty === b.ty ? a.ty : joinTy(a.ty, b.ty) };
    }
    return c;
  }

  static LEVELS: string[][] = [
    ['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'],
    ['+', '-'], ['*', '/', '%'],
  ];

  parseBinary(level: number): Expr {
    if (level >= Parser.LEVELS.length) return this.parseUnary();
    let l = this.parseBinary(level + 1);
    for (;;) {
      const op = this.t;
      if (op.k !== 'op' || !Parser.LEVELS[level].includes(op.v)) return l;
      this.pos++;
      const r = this.parseBinary(level + 1);
      l = this.binary(op.v, l, r);
    }
  }

  binary(op: string, l: Expr, r: Expr): Expr {
    switch (op) {
      case '||':
      case '&&':
      case '==':
      case '!=':
      case '<':
      case '>':
      case '<=':
      case '>=':
        return { js: `(${l.js} ${op} ${r.js})`, ty: 'bool' };
      case '|':
      case '^':
      case '&':
      case '<<':
      case '>>':
        return { js: `(${l.js} ${op} ${r.js})`, ty: 'int' };
      case '+':
        if (l.ty === 'String' || r.ty === 'String')
          return { js: `(${this.toStr(l)} + ${this.toStr(r)})`, ty: 'String' };
        return { js: `(${l.js} + ${r.js})`, ty: joinTy(l.ty, r.ty) };
      case '/':
        if (intLike(l.ty) && intLike(r.ty)) return { js: `Math.trunc(${l.js} / ${r.js})`, ty: 'int' };
        return { js: `(${l.js} / ${r.js})`, ty: joinTy(l.ty, r.ty) };
      default:
        return { js: `(${l.js} ${op} ${r.js})`, ty: joinTy(l.ty, r.ty) };
    }
  }

  castTo(ty: Ty, words: string[], e: Expr): Expr {
    if (ty === 'int' || ty === 'char') {
      const narrow = words.some((w) => w === 'byte' || w === 'uint8_t');
      const js = intLike(e.ty) ? e.js : `Math.trunc(${e.js})`;
      return { js: narrow ? `(${js} & 255)` : js, ty };
    }
    if (ty === 'float') return { js: `(+(${e.js}))`, ty };
    if (ty === 'bool') return { js: `!!(${e.js})`, ty };
    if (ty === 'String') return { js: this.toStr(e), ty };
    this.err('Bu türe dönüştürme desteklenmiyor');
  }

  parseUnary(): Expr {
    const tok = this.t;
    if (tok.k === 'op') {
      switch (tok.v) {
        case '!': {
          this.pos++;
          const e = this.parseUnary();
          return { js: `!${e.js}`, ty: 'bool' };
        }
        case '-':
        case '+': {
          this.pos++;
          const e = this.parseUnary();
          return { js: `(${tok.v}${e.js})`, ty: e.ty === 'bool' || e.ty === 'char' ? 'int' : e.ty };
        }
        case '~': {
          this.pos++;
          const e = this.parseUnary();
          return { js: `(~${e.js})`, ty: 'int' };
        }
        case '++':
        case '--': {
          this.pos++;
          const e = this.parseUnary();
          if (!e.lv) this.err(`'${tok.v}' yalnızca değişkenlere uygulanır`, tok);
          return { js: `(${tok.v}${e.js})`, ty: e.ty };
        }
        case '&':
          // &Wire is how display libraries are handed the I2C bus
          if (this.is('Wire', this.peek())) {
            this.pos += 2;
            return { js: 'Wire', ty: 'Wire' };
          }
          {
            // &yapi: structs and library objects are shared by reference, which is all a pointer to one is used for
            this.pos++;
            const e = this.parseUnary();
            if (this.structs.has(e.ty) || CLASSES[e.ty]) return { js: e.js, ty: e.ty };
            this.err('İşaretçiler (pointer) yalnızca struct ve kütüphane nesneleri için destekleniyor', tok);
          }
        case '*':
          this.err('İşaretçiler (pointer) desteklenmiyor');
        case '(':
          if (this.isTypeStart(this.peek())) {
            // C-style cast
            this.pos++;
            const wordsStart = this.pos;
            const { ty } = this.parseType();
            const words = this.toks.slice(wordsStart, this.pos).map((t) => t.v);
            this.expect(')');
            return this.castTo(ty, words, this.parseUnary());
          }
      }
    }
    if (this.is('sizeof')) {
      this.pos++;
      const size = (t: Ty) => (t === 'char' || t === 'bool' ? 1 : 4);
      this.expect('(');
      let js: string;
      if (this.isTypeStart()) js = String(size(this.parseType().ty));
      else {
        const e = this.parseExpr();
        if (e.ty.endsWith('[]')) js = `(${e.js}.length * ${size(e.ty.slice(0, -2))})`;
        else if (e.ty === 'String') js = `(${e.js}.length + 1)`;
        else js = String(size(e.ty));
      }
      this.expect(')');
      return { js, ty: 'int' };
    }
    return this.parsePostfix();
  }

  parseArgs(): Expr[] {
    this.expect('(');
    const args: Expr[] = [];
    while (!this.is(')')) {
      args.push(this.parseAssign());
      if (!this.eat(',')) break;
    }
    this.expect(')');
    return args;
  }

  parsePostfix(): Expr {
    let e = this.parsePrimary();
    for (;;) {
      const tok = this.t;
      if (this.eat('[')) {
        const idx = this.parseExpr();
        this.expect(']');
        if (e.ty === 'String') e = { js: `__at(${e.js}, ${idx.js})`, ty: 'char' };
        else if (e.ty.endsWith('[]')) e = { js: `${e.js}[__ix(${e.js}, ${idx.js})]`, ty: e.ty.slice(0, -2), lv: true };
        else this.err('Bu bir dizi değil', tok);
      } else if (this.eat('.')) {
        const name = this.ident();
        const fields = this.structs.get(e.ty);
        if (fields) {
          const fty = fields.get(name);
          if (!fty) this.err(`${e.ty} içinde '${name}' adında bir alan yok`, tok);
          e = { js: `${e.js}.${JS_RESERVED.has(name) ? name + '$' : name}`, ty: fty, lv: true };
        } else e = this.member(e, name, tok);
      } else if (this.is('++') || this.is('--')) {
        if (!e.lv) this.err(`'${tok.v}' yalnızca değişkenlere uygulanır`);
        this.pos++;
        e = { js: `(${e.js}${tok.v})`, ty: e.ty };
      } else if (this.is('->') || this.is('::')) {
        this.err(`'${tok.v}' desteklenmiyor`);
      } else return e;
    }
  }

  member(obj: Expr, name: string, tok: Tok): Expr {
    if (!this.is('(')) this.err(`'.${name}' bir fonksiyon olarak çağrılmalı`, tok);
    const args = this.parseArgs();
    const a = args.map((x) => x.js);
    const cls = CLASSES[obj.ty];
    if (cls) {
      if (!(name in cls)) this.err(`${obj.ty}.${name}() desteklenmiyor`, tok);
      if (name === 'print' || name === 'println') {
        if (!args.length) return { js: `${obj.js}.${name}("")`, ty: 'void' };
        return { js: `${obj.js}.${name}(${a[0]}, ${a[1] ?? 'undefined'}, ${JSON.stringify(args[0].ty)})`, ty: 'void' };
      }
      return { js: `${obj.js}.${name}(${a.join(', ')})`, ty: cls[name] };
    }
    if (obj.ty === 'String') {
      const s = obj.js;
      const mutate = (expr: string): Expr => {
        if (!obj.lv) this.err(`.${name}() yalnızca bir String değişkeninde çağrılabilir`, tok);
        return { js: `(${s} = ${expr})`, ty: 'void' };
      };
      switch (name) {
        case 'length': return { js: `${s}.length`, ty: 'int' };
        case 'toInt': return { js: `__toInt(${s})`, ty: 'int' };
        case 'toFloat': case 'toDouble': return { js: `__toFloat(${s})`, ty: 'float' };
        case 'charAt': return { js: `__at(${s}, ${a[0]})`, ty: 'char' };
        case 'substring': return { js: `${s}.substring(${a.join(', ')})`, ty: 'String' };
        case 'indexOf': case 'lastIndexOf':
          return { js: `${s}.${name}(${[this.toStr(args[0]), ...a.slice(1)].join(', ')})`, ty: 'int' };
        case 'equals': return { js: `(${s} === ${a[0]})`, ty: 'bool' };
        case 'equalsIgnoreCase': return { js: `(${s}.toLowerCase() === ${a[0]}.toLowerCase())`, ty: 'bool' };
        case 'startsWith': case 'endsWith': return { js: `${s}.${name}(${a[0]})`, ty: 'bool' };
        case 'isEmpty': return { js: `(${s}.length === 0)`, ty: 'bool' };
        case 'toUpperCase': case 'toLowerCase': case 'trim': return mutate(`${s}.${name}()`);
        case 'concat': return mutate(`${s} + ${this.toStr(args[0])}`);
        case 'replace': return mutate(`${s}.split(${this.toStr(args[0])}).join(${this.toStr(args[1])})`);
        case 'remove': return mutate(`__remove(${s}, ${a.join(', ')})`);
        case 'c_str': return { js: s, ty: 'String' };
      }
      this.err(`String.${name}() desteklenmiyor`, tok);
    }
    this.err(`'.${name}' bilinmiyor`, tok);
  }

  parsePrimary(): Expr {
    const tok = this.t;
    if (tok.k === 'num') {
      this.pos++;
      return { js: tok.v, ty: tok.isFloat ? 'float' : 'int' };
    }
    if (tok.k === 'str') {
      let s = '';
      while (this.t.k === 'str') s += this.toks[this.pos++].v;
      return { js: JSON.stringify(s), ty: 'String' };
    }
    if (tok.k === 'chr') {
      this.pos++;
      return { js: tok.v, ty: 'char' };
    }
    if (this.eat('(')) {
      const e = this.parseExpr();
      this.expect(')');
      return { js: `(${e.js})`, ty: e.ty, lv: e.lv };
    }
    if (tok.k !== 'id') this.err(`Beklenmeyen '${tok.v}'`);
    this.checkUnsupported();
    this.pos++;
    const name = tok.v;
    if (name === 'true' || name === 'false') return { js: name, ty: 'bool' };
    if (name === 'NULL' || name === 'nullptr') return { js: '0', ty: 'int' };
    if (name === 'F' && this.is('(')) {
      // F("text") flash-string helper
      const args = this.parseArgs();
      return args[0];
    }
    if ((TYPE_WORDS.has(name) || this.enumTypes.has(name)) && this.is('(')) {
      // function-style cast: int(x), float(x), String(x), String(x, digits)
      const args = this.parseArgs();
      if (name === 'String') {
        if (!args.length) return { js: '""', ty: 'String' };
        if (args.length === 2)
          return { js: `__str2(${args[0].js}, ${args[1].js}, ${JSON.stringify(args[0].ty)})`, ty: 'String' };
        return { js: this.toStr(args[0]), ty: 'String' };
      }
      if (args.length !== 1) this.err(`${name}(...) tek değer alır`, tok);
      const ty: Ty =
        name === 'float' || name === 'double' ? 'float' : name === 'bool' || name === 'boolean' ? 'bool' : name === 'char' ? 'char' : 'int';
      return this.castTo(ty, [name], args[0]);
    }
    const sym = this.lookup(name);
    if (sym) {
      if (sym.fn) {
        // a bare function name is a callback (attachInterrupt, server.on, ...)
        if (!this.is('(')) return { js: sym.js, ty: 'fn' };
        const args = this.parseArgs();
        if (args.length !== sym.fn.params.length)
          this.err(`${name}() ${sym.fn.params.length} parametre bekliyor, ${args.length} verildi`, tok);
        const js = args.map((a, i) => this.coerce(a, sym.fn!.params[i]));
        return { js: `${sym.js}(${js.join(', ')})`, ty: sym.fn.ret };
      }
      return { js: sym.js, ty: sym.ty, lv: true };
    }
    if (this.is('(')) {
      if (name === 'sprintf' || name === 'snprintf') {
        // sprintf(buf, "fmt", ...) writes into a char array, which we keep as a String
        const args = this.parseArgs();
        const [dst, ...rest] = name === 'snprintf' ? [args[0], ...args.slice(2)] : args;
        if (!dst?.lv || dst.ty !== 'String') this.err(`${name}() ilk parametresi bir char dizisi olmalı`, tok);
        return { js: `(${dst.js} = __sprintf(${rest.map((a) => a.js).join(', ')})).length`, ty: 'int' };
      }
      if (name === 'bitSet' || name === 'bitClear' || name === 'bitWrite' || name === 'bitToggle') {
        const args = this.parseArgs();
        if (!args[0]?.lv) this.err(`${name}() ilk parametresi bir değişken olmalı`, tok);
        const [x, n, v] = args.map((a) => a.js);
        const js =
          name === 'bitSet' ? `(${x} |= (1 << ${n}))`
          : name === 'bitClear' ? `(${x} &= ~(1 << ${n}))`
          : name === 'bitToggle' ? `(${x} ^= (1 << ${n}))`
          : `(${x} = (${v}) ? (${x} | (1 << ${n})) : (${x} & ~(1 << ${n})))`;
        return { js, ty: 'int' };
      }
      if (!(name in API_FUNCS)) this.err(`Bilinmeyen fonksiyon '${name}'`, tok);
      const args = this.parseArgs();
      let ty = API_FUNCS[name];
      if (ty === 'arg') ty = args.length ? args.map((a) => a.ty).reduce(joinTy) : 'int';
      return { js: `${name}(${args.map((a) => a.js).join(', ')})`, ty };
    }
    if (name in API_CONSTS) return { js: name, ty: API_CONSTS[name] };
    this.err(`'${name}' tanımlanmamış`, tok);
  }
}

/** Translate a sketch. The result is the body of a function taking `__rt`. */
export function transpile(src: string): string {
  const parser = new Parser(lex(src));
  const body = parser.parseProgram();
  // No newline before the user code: generated line N must stay source line N.
  return `const {${[...Object.keys(API_FUNCS), ...Object.keys(API_CONSTS), ...DECLARABLE, '__tick', '__arr', '__ix', '__at', '__fmt', '__str2', '__toInt', '__toFloat', '__remove', '__copy', '__sprintf'].join(', ')}} = __rt; const tm$new = () => ({ tm_sec: 0, tm_min: 0, tm_hour: 0, tm_mday: 1, tm_mon: 0, tm_year: 70, tm_wday: 4, tm_yday: 0, tm_isdst: 0 }); return (function () { ${body}\nreturn { setup, loop }; })();`;
}

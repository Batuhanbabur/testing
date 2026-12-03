import { Ssd1306Wire } from '../devices';
import { HW } from '../hw';
import { PY_FILES } from './pylib';

export class PyError extends Error {
  constructor(msg: string, public line?: number) {
    super(msg);
  }
}

export function hwModule(hw: HW) {
  const px: number[] = [];
  const lcdRows: string[] = [];
  const oleds = new Map<number, Ssd1306Wire>();
  let bus = { sda: -1, scl: -1, addr: 0, bytes: [] as number[] };
  return {
    px_set(i: number, r: number, g: number, b: number) {
      px[i * 3] = r;
      px[i * 3 + 1] = g;
      px[i * 3 + 2] = b;
    },
    px_show: (pin: number, n: number) => hw.send(`px:${pin}`, { px: Uint8Array.from(px.slice(0, n * 3)) }),
    dht_ok: (p: number) => (hw.dht(p) ? 1 : 0),
    dht_t: (p: number) => hw.dht(p)?.t ?? 0,
    dht_h: (p: number) => hw.dht(p)?.h ?? 0,
    pulse_us: (p: number) => hw.echoUs(p),
    i2c_addr: (sda: number, scl: number) => hw.i2c(sda, scl),
    i2c_begin(sda: number, scl: number, addr: number) {
      bus = { sda, scl, addr, bytes: [] };
      return hw.i2c(sda, scl) ? 1 : 0;
    },
    i2c_byte(b: number) {
      bus.bytes.push(b & 255);
    },
    i2c_end() {
      if (bus.addr !== 0x3c && bus.addr !== 0x3d) return;
      let dev = oleds.get(bus.sda);
      if (!dev) oleds.set(bus.sda, (dev = new Ssd1306Wire()));
      if (dev.transaction(bus.bytes)) hw.send(`oled:${bus.sda}`, { fb: dev.fb.slice(), scl: bus.scl });
    },
    lcd_row(i: number, text: string) {
      lcdRows[i] = String(text);
    },
    lcd_show: (sda: number, scl: number, n: number, bl: number) => {
      if (hw.i2c(sda, scl)) hw.send(`lcd:${sda}`, { rows: lcdRows.slice(0, n), bl: !!bl, scl });
    },
    check: (p: number) => hw.check(p),
    mode: (p: number, m: number) => hw.setMode(p, m),
    write: (p: number, v: number) => hw.write(p, v),
    read: (p: number) => hw.read(p),
    level: (p: number) => hw.level(p),
    adc_mv: (p: number) => hw.readMv(p),
    pwm: (p: number, f: number, d: number) => hw.pwm(p, f, d),
    pwm_off: (p: number) => hw.pwmOff(p),
    neo: (p: number, r: number, g: number, b: number) => hw.neo(p, r, g, b),
    sleep_ms: (ms: number) => hw.sleep(ms),
  };
}

type LoadMicroPython = (opts: Record<string, unknown>) => Promise<any>;

export async function runPython(code: string, hw: HW, load: LoadMicroPython, wasmUrl?: string) {
  const dec = new TextDecoder();
  const mp = await load({
    url: wasmUrl,
    linebuffer: false,
    heapsize: 8 * 1024 * 1024,
    pystack: 64 * 1024,
    stdout: (chunk: Uint8Array | string) =>
      hw.serialWrite(typeof chunk === 'string' ? chunk : dec.decode(chunk, { stream: true })),
  });
  mp.registerJsModule('_hw', hwModule(hw));
  try {
    mp.FS.mkdir('/lib');
  } catch {
    /* exists */
  }
  for (const [path, src] of Object.entries(PY_FILES)) mp.FS.writeFile(path, src);
  try {
    mp.runPython(code);
  } catch (e) {
    const err = e as Error & { type?: string };
    if (err.type === 'SystemExit') return;
    const text = String(err.message ?? e).trim();
    const lines = [...text.matchAll(/File "<stdin>", line (\d+)/g)];
    throw new PyError(text, lines.length ? Number(lines[lines.length - 1][1]) : undefined);
  }
}

import { HW } from '../hw';
import { PY_FILES } from './pylib';

export class PyError extends Error {
  constructor(msg: string, public line?: number) {
    super(msg);
  }
}

export function hwModule(hw: HW) {
  return {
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

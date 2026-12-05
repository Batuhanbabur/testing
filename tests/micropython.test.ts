import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { loadMicroPython } from '@micropython/micropython-webassembly-pyscript';
import { HW } from '../src/sim/hw';
import { runPython } from '../src/sim/micropython/run';
import { F_IN_DIG, F_LEVEL, SAB_CELLS, pinCell } from '../src/sim/shared';

async function py(code: string, prep?: (mem: Int32Array, hw: HW) => void) {
  const sab = new SharedArrayBuffer(SAB_CELLS * 4);
  const mem = new Int32Array(sab);
  let out = '';
  const dev = new Map<string, any>();
  const hw = new HW(sab, (m) => {
    if (m.type === 'serial') out += m.text;
    if (m.type === 'dev') dev.set(m.key, m.data);
  });
  // never let a broken program hang the test run
  const t0 = Date.now();
  const sleep = hw.sleep.bind(hw);
  hw.sleep = (ms: number) => {
    if (Date.now() - t0 > 8000) throw new Error('watchdog');
    sleep(ms);
  };
  prep?.(mem, hw);
  let error = '';
  try {
    await runPython(code, hw, loadMicroPython as any);
  } catch (e) {
    error = (e as Error).message;
  }
  hw.flush();
  return { out, error, mem, dev };
}

describe('micropython', () => {
  it('drives pins and uses our sleep (which flushes output and services timers)', async () => {
    const r = await py(`
from machine import Pin, Timer
import time
led = Pin(4, Pin.OUT)
n = 0
def tik(t):
    global n
    n += 1
    led.toggle()
    print("tik", n)
Timer(0).init(period=40, mode=Timer.PERIODIC, callback=tik)
time.sleep(0.15)
print("bitti", n >= 3, time._hook is not None)
`);
    expect(r.error).toBe('');
    expect(r.out).toMatch(/^tik 1\ntik 2\ntik 3\n/);
    expect(r.out).toMatch(/bitti True True\n$/);
    expect(r.mem[pinCell(4, F_LEVEL)]).toBeLessThanOrEqual(1);
  }, 20000);

  it('calls Pin.irq handlers on the requested edge', async () => {
    const r = await py(
      `
from machine import Pin
import time
def basildi(pin):
    print("kesme", pin)
b = Pin(5, Pin.IN, Pin.PULL_UP)
b.irq(handler=basildi, trigger=Pin.IRQ_FALLING)
time.sleep(0.2)
print("son")
`,
      (mem) => {
        mem[pinCell(5, F_IN_DIG)] = 1;
        // press and release while the program sleeps
        setTimeout(() => {}, 0);
        const w = new Worker(
          `const { workerData: m } = require('node:worker_threads'); const a = new Int32Array(m.sab);
           setTimeout(() => (a[m.cell] = 0), 60); setTimeout(() => (a[m.cell] = 1), 110);`,
          { eval: true, workerData: { sab: mem.buffer, cell: pinCell(5, F_IN_DIG) } } as any,
        );
        void w;
      },
    );
    expect(r.error).toBe('');
    expect(r.out).toBe('kesme Pin(5)\nson\n');
  }, 20000);

  it('gates the network on a Wi-Fi connection', async () => {
    const r = await py(`
import network, urequests, time
w = network.WLAN(network.STA_IF)
w.active(True)
print(w.isconnected(), w.ifconfig()[0])
try:
    urequests.get("https://example.com/")
except OSError as e:
    print("hata", e)
w.connect("ag", "sifre")
t = time.ticks_ms()
while not w.isconnected():
    time.sleep_ms(50)
print(time.ticks_diff(time.ticks_ms(), t) > 500, w.ifconfig()[0])
`);
    expect(r.error).toBe('');
    expect(r.out).toBe('False 0.0.0.0\nhata -202\nTrue 192.168.1.42\n');
    expect(r.dev.get('net').message).toMatch(/Wi-Fi/);
  }, 20000);
});

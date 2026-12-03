// Runs the user's program. One worker per run; "stop" terminates it.
import { HW, Stopped } from './hw';
import { SketchError, runSketch } from './arduino/runtime';
import { PyError, runPython } from './micropython/run';
import type { WorkerIn, WorkerOut } from './shared';

const post = (m: WorkerOut) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  if (msg.type !== 'run') return;
  const hw = new HW(msg.sab, post, msg.gen);
  try {
    post({ type: 'started' });
    if (msg.lang === 'arduino') {
      runSketch(msg.code, hw);
    } else {
      const { loadMicroPython } = await import(/* @vite-ignore */ msg.mpUrl);
      await runPython(msg.code, hw, loadMicroPython, msg.wasmUrl);
    }
    hw.flush();
    post({ type: 'done' });
  } catch (e) {
    if (e instanceof Stopped || Atomics.load(hw.mem, 0) !== msg.gen) return self.close();
    hw.flush();
    if (e instanceof SketchError || e instanceof PyError) post({ type: 'error', text: e.message, line: e.line });
    else post({ type: 'error', text: String((e as Error)?.message ?? e) });
  }
};

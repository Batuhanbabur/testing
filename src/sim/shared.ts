// Layout of the SharedArrayBuffer that connects the code worker (which runs
// the user's sketch and may block) to the main thread (which owns the circuit).
// Everything is an Int32 cell.

export const SAB_CELLS = 1024;

export const CTL = 0; // run generation; sleeping waits on it, and a change means "stop"
export const NEO = 1; // onboard RGB LED colour, 0xRRGGBB
export const RX_HEAD = 2; // serial RX ring: written by main
export const RX_TAIL = 3; // serial RX ring: written by worker
export const FRAME = 4; // incremented by main after every solved frame
export const RX_BASE = 512;
export const RX_SIZE = 256;

export const PIN_BASE = 16;
export const PIN_STRIDE = 8;
export const PIN_COUNT = 49; // GPIO0..GPIO48

// per-pin fields
export const F_MODE = 0;
export const F_LEVEL = 1;
export const F_PWM_FREQ = 2; // Hz, 0 = no PWM
export const F_PWM_DUTY = 3; // 0..65535
export const F_IN_DIG = 4; // written by main
export const F_IN_MV = 5; // written by main, millivolts
export const F_WAS_READ = 6; // set by worker when the sketch reads the pin

export const MODE_INPUT = 0;
export const MODE_OUTPUT = 1;
export const MODE_INPUT_PULLUP = 2;
export const MODE_INPUT_PULLDOWN = 3;

export const pinCell = (pin: number, field: number) => PIN_BASE + pin * PIN_STRIDE + field;

export const RGB_PIN = 48; // WS2812 on the DevKitC-1 v1.0
export const VDD = 3.3;
export const ADC_MAX = 4095;

export type Lang = 'arduino' | 'micropython';

export type WorkerIn = {
  type: 'run';
  lang: Lang;
  code: string;
  sab: SharedArrayBuffer;
  gen: number;
  mpUrl: string;
  wasmUrl: string;
};

export type WorkerOut =
  | { type: 'serial'; text: string }
  | { type: 'error'; text: string; line?: number }
  | { type: 'started' }
  | { type: 'done' };

// Layout of the SharedArrayBuffer that connects the code worker (which runs
// the user's sketch and may block) to the main thread (which owns the circuit).
// Everything is an Int32 cell.

export const SAB_CELLS = 2048;

export const CTL = 0; // run generation; sleeping waits on it, and a change means "stop"
export const NEO = 1; // onboard RGB LED colour, 0xRRGGBB
export const RX_HEAD = 2; // serial RX ring: written by main
export const RX_TAIL = 3; // serial RX ring: written by worker
export const FRAME = 4; // incremented by main after every solved frame
export const WIFI = 5; // 0 off, 2 connecting, 1 connected (written by worker)
export const WEB_LEN = 6; // length of a pending HTTP request line for the sketch's web server (written by main)
export const WEB_BASE = 1024;
export const WEB_MAX = 1000;
export const BOARD_IP = '192.168.1.42';
export const RX_BASE = 700;
export const RX_SIZE = 256;

export const PIN_BASE = 16;
export const PIN_STRIDE = 12;
export const PIN_COUNT = 49; // GPIO0..GPIO48

// per-pin fields
export const F_MODE = 0;
export const F_LEVEL = 1;
export const F_PWM_FREQ = 2; // Hz, 0 = no PWM
export const F_PWM_DUTY = 3; // 0..65535
export const F_IN_DIG = 4; // written by main
export const F_IN_MV = 5; // written by main, millivolts
export const F_WAS_READ = 6; // set by worker when the sketch reads the pin
export const F_DEV = 7; // kind of sensor/bus device wired to this pin (written by main), 0 = none
export const F_DEV_A = 8;
export const F_DEV_B = 9;

export const DEV_DHT = 1; // a = temperature x10, b = humidity x10
export const DEV_ECHO = 2; // a = distance in mm
export const DEV_I2C = 3; // on the SDA pin: a = address, b = SCL gpio
export const I2C_SDA = 8; // default I2C pins of the ESP32-S3 Arduino core
export const I2C_SCL = 9;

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
  | { type: 'dev'; key: string; data: any }
  | { type: 'started' }
  | { type: 'done' };

// Python-side hardware modules, written into MicroPython's filesystem before
// the user's script runs. They forward to the `_hw` JS module (see worker.ts).

const machine = `
import _hw

def _pid(p):
    return p._id if isinstance(p, Pin) else int(p)

class Pin:
    IN = 0
    OUT = 1
    OPEN_DRAIN = 1
    PULL_UP = 2
    PULL_DOWN = 3
    IRQ_RISING = 1
    IRQ_FALLING = 2

    def __init__(self, id, mode=-1, pull=None, *, value=None):
        self._id = _pid(id)
        _hw.check(self._id)
        self.init(mode, pull, value=value)

    def init(self, mode=-1, pull=None, *, value=None):
        if mode == Pin.OUT:
            if value is not None:
                _hw.write(self._id, 1 if value else 0)
            _hw.mode(self._id, 1)
        elif mode == Pin.IN or pull is not None:
            m = 0
            if pull == Pin.PULL_UP:
                m = 2
            elif pull == Pin.PULL_DOWN:
                m = 3
            _hw.mode(self._id, m)

    def value(self, v=None):
        if v is None:
            return _hw.read(self._id)
        _hw.write(self._id, 1 if v else 0)

    def __call__(self, v=None):
        return self.value(v)

    def on(self):
        _hw.write(self._id, 1)

    def off(self):
        _hw.write(self._id, 0)

    def toggle(self):
        _hw.write(self._id, 0 if _hw.level(self._id) else 1)

    def irq(self, *args, **kwargs):
        raise NotImplementedError("Pin.irq bu simulatorde desteklenmiyor; pini dongu icinde oku")

    def __repr__(self):
        return "Pin(%d)" % self._id


class PWM:
    def __init__(self, dest, freq=5000, duty=None, duty_u16=None, duty_ns=None):
        self._pin = _pid(dest)
        self._freq = int(freq)
        self._duty = 32768
        self._set(duty, duty_u16, duty_ns)
        self._apply()

    def _set(self, duty, duty_u16, duty_ns):
        if duty is not None:
            self._duty = min(65535, max(0, int(duty) * 65535 // 1023))
        if duty_u16 is not None:
            self._duty = min(65535, max(0, int(duty_u16)))
        if duty_ns is not None:
            self._duty = min(65535, max(0, int(duty_ns * self._freq * 65535 // 1000000000)))

    def _apply(self):
        _hw.pwm(self._pin, self._freq, self._duty)

    def init(self, freq=None, duty=None, duty_u16=None, duty_ns=None):
        if freq is not None:
            self._freq = int(freq)
        self._set(duty, duty_u16, duty_ns)
        self._apply()

    def freq(self, f=None):
        if f is None:
            return self._freq
        self._freq = int(f)
        self._apply()

    def duty(self, d=None):
        if d is None:
            return self._duty * 1023 // 65535
        self._set(d, None, None)
        self._apply()

    def duty_u16(self, d=None):
        if d is None:
            return self._duty
        self._set(None, d, None)
        self._apply()

    def duty_ns(self, ns=None):
        if ns is None:
            return self._duty * 1000000000 // (65535 * self._freq)
        self._set(None, None, ns)
        self._apply()

    def deinit(self):
        _hw.pwm_off(self._pin)


class ADC:
    ATTN_0DB = 0
    ATTN_2_5DB = 1
    ATTN_6DB = 2
    ATTN_11DB = 3
    WIDTH_9BIT = 9
    WIDTH_10BIT = 10
    WIDTH_11BIT = 11
    WIDTH_12BIT = 12

    def __init__(self, pin, *, atten=None):
        self._pin = _pid(pin)
        _hw.adc_mv(self._pin)

    def atten(self, a):
        pass

    def width(self, w):
        pass

    def init(self, *, atten=None):
        pass

    def read(self):
        return min(4095, _hw.adc_mv(self._pin) * 4095 // 3300)

    def read_u16(self):
        return min(65535, _hw.adc_mv(self._pin) * 65535 // 3300)

    def read_uv(self):
        return _hw.adc_mv(self._pin) * 1000


def _unsupported(name):
    class _U:
        def __init__(self, *a, **k):
            raise NotImplementedError("machine.%s bu simulatorde henuz desteklenmiyor" % name)
    return _U

I2C = _unsupported("I2C")
SoftI2C = _unsupported("SoftI2C")
SPI = _unsupported("SPI")
UART = _unsupported("UART")
Timer = _unsupported("Timer")
RTC = _unsupported("RTC")

def freq(f=None):
    return 240000000

def unique_id():
    return b"\\x34\\x85\\x18\\x00\\x53\\x33"

def idle():
    _hw.sleep_ms(1)

def reset():
    raise SystemExit

soft_reset = reset
`;

const neopixel = `
import _hw

class NeoPixel:
    def __init__(self, pin, n, bpp=3, timing=1):
        self._pin = pin._id if hasattr(pin, "_id") else int(pin)
        self.n = n
        self._px = [(0, 0, 0)] * n

    def __len__(self):
        return self.n

    def __setitem__(self, i, c):
        self._px[i] = (int(c[0]), int(c[1]), int(c[2]))

    def __getitem__(self, i):
        return self._px[i]

    def fill(self, c):
        for i in range(self.n):
            self[i] = c

    def write(self):
        r, g, b = self._px[0]
        _hw.neo(self._pin, r, g, b)
`;

// The built-in sleep busy-waits; this one parks the worker instead.
const time = `
from utime import *
import _hw

def sleep(s):
    _hw.sleep_ms(s * 1000)

def sleep_ms(ms):
    _hw.sleep_ms(ms)

def sleep_us(us):
    _hw.sleep_ms(us / 1000)
`;

export const PY_FILES: Record<string, string> = {
  '/lib/machine.py': machine,
  '/lib/neopixel.py': neopixel,
  '/lib/time.py': time,
};

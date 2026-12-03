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

class I2C:
    def __init__(self, id=0, *, scl=None, sda=None, freq=400000):
        self._scl = _pid(scl) if scl is not None else 9
        self._sda = _pid(sda) if sda is not None else 8

    def scan(self):
        a = _hw.i2c_addr(self._sda, self._scl)
        return [a] if a else []

    def _begin(self, addr):
        if not _hw.i2c_begin(self._sda, self._scl, addr):
            raise OSError(19)  # ENODEV: nothing answers on these pins

    def writeto(self, addr, buf, stop=True):
        self._begin(addr)
        for b in buf:
            _hw.i2c_byte(b)
        _hw.i2c_end()
        return len(buf)

    def writevto(self, addr, vector, stop=True):
        self._begin(addr)
        n = 0
        for buf in vector:
            for b in buf:
                _hw.i2c_byte(b)
            n += len(buf)
        _hw.i2c_end()
        return n

    def writeto_mem(self, addr, memaddr, buf, *, addrsize=8):
        self.writevto(addr, (bytes([memaddr & 0xFF]), buf))

    def readfrom(self, addr, nbytes, stop=True):
        self._begin(addr)
        _hw.i2c_end()
        return bytes(nbytes)

    def readfrom_mem(self, addr, memaddr, nbytes, *, addrsize=8):
        return self.readfrom(addr, nbytes)


class SoftI2C(I2C):
    def __init__(self, scl, sda, *, freq=400000, timeout=50000):
        self._scl = _pid(scl)
        self._sda = _pid(sda)


def time_pulse_us(pin, pulse_level, timeout_us=1000000):
    us = _hw.pulse_us(_pid(pin))
    return us if us > 0 else -2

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
        if self._pin != 48:
            _hw.mode(self._pin, 1)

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
        for i in range(self.n):
            c = self._px[i]
            _hw.px_set(i, c[0], c[1], c[2])
        _hw.px_show(self._pin, self.n)
`;

const dht = `
import _hw

class _DHT:
    def __init__(self, pin):
        self._pin = pin._id if hasattr(pin, "_id") else int(pin)
        self._t = 0
        self._h = 0

    def measure(self):
        if not _hw.dht_ok(self._pin):
            raise OSError(110)  # ETIMEDOUT, as on a real board with no sensor
        self._t = _hw.dht_t(self._pin)
        self._h = _hw.dht_h(self._pin)

    def temperature(self):
        return self._t

    def humidity(self):
        return self._h

class DHT22(_DHT):
    pass

class DHT11(_DHT):
    def temperature(self):
        return int(self._t)

    def humidity(self):
        return int(self._h)
`;

// Same API as the driver shipped with MicroPython (micropython-lib ssd1306).
const ssd1306 = `
import framebuf

class SSD1306(framebuf.FrameBuffer):
    def __init__(self, width, height, external_vcc=False):
        self.width = width
        self.height = height
        self.external_vcc = external_vcc
        self.pages = height // 8
        self.buffer = bytearray(self.pages * width)
        super().__init__(self.buffer, width, height, framebuf.MONO_VLSB)
        self.init_display()

    def init_display(self):
        for cmd in (0xAE, 0x20, 0x00, 0x40, 0xA1, 0xA8, self.height - 1, 0xC8, 0xD3, 0x00, 0x8D, 0x14, 0xAF):
            self.write_cmd(cmd)
        self.fill(0)
        self.show()

    def poweroff(self):
        self.write_cmd(0xAE)

    def poweron(self):
        self.write_cmd(0xAF)

    def contrast(self, contrast):
        self.write_cmd(0x81)
        self.write_cmd(contrast)

    def invert(self, invert):
        self.write_cmd(0xA6 | (invert & 1))

    def show(self):
        self.write_cmd(0x21)
        self.write_cmd(0)
        self.write_cmd(self.width - 1)
        self.write_cmd(0x22)
        self.write_cmd(0)
        self.write_cmd(self.pages - 1)
        self.write_data(self.buffer)


class SSD1306_I2C(SSD1306):
    def __init__(self, width, height, i2c, addr=0x3C, external_vcc=False):
        self.i2c = i2c
        self.addr = addr
        self.temp = bytearray(2)
        super().__init__(width, height, external_vcc)

    def write_cmd(self, cmd):
        self.temp[0] = 0x80
        self.temp[1] = cmd
        self.i2c.writeto(self.addr, self.temp)

    def write_data(self, buf):
        self.i2c.writevto(self.addr, (b"\\x40", buf))
`;

// API of the widely used dhylands I2cLcd driver.
const i2cLcd = `
import _hw

class I2cLcd:
    def __init__(self, i2c, i2c_addr, num_lines, num_columns):
        self._sda = i2c._sda
        self._scl = i2c._scl
        self.num_lines = num_lines
        self.num_columns = num_columns
        self.cursor_x = 0
        self.cursor_y = 0
        self._bl = True
        self._rows = [" " * num_columns for _ in range(num_lines)]
        self._push()

    def _push(self):
        for i in range(self.num_lines):
            _hw.lcd_row(i, self._rows[i])
        _hw.lcd_show(self._sda, self._scl, self.num_lines, 1 if self._bl else 0)

    def clear(self):
        self._rows = [" " * self.num_columns for _ in range(self.num_lines)]
        self.cursor_x = 0
        self.cursor_y = 0
        self._push()

    def move_to(self, cursor_x, cursor_y):
        self.cursor_x = cursor_x
        self.cursor_y = cursor_y

    def _put(self, ch):
        if ch == "\\n":
            self.cursor_x = 0
            self.cursor_y = (self.cursor_y + 1) % self.num_lines
            return
        if self.cursor_x >= self.num_columns:
            self.cursor_x = 0
            self.cursor_y = (self.cursor_y + 1) % self.num_lines
        r = self._rows[self.cursor_y]
        self._rows[self.cursor_y] = r[:self.cursor_x] + ch + r[self.cursor_x + 1:]
        self.cursor_x += 1

    def putchar(self, char):
        self._put(char)
        self._push()

    def putstr(self, string):
        for ch in string:
            self._put(ch)
        self._push()

    def backlight_on(self):
        self._bl = True
        self._push()

    def backlight_off(self):
        self._bl = False
        self._push()

    def display_on(self):
        pass

    def display_off(self):
        pass

    def show_cursor(self):
        pass

    def hide_cursor(self):
        pass

    def blink_cursor_on(self):
        pass

    def blink_cursor_off(self):
        pass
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
  '/lib/dht.py': dht,
  '/lib/ssd1306.py': ssd1306,
  '/lib/i2c_lcd.py': i2cLcd,
  '/lib/time.py': time,
};

// Python-side hardware modules, written into MicroPython's filesystem before
// the user's script runs. They forward to the `_hw` JS module (see worker.ts).

const machine = `
import _hw
import time as _t

# Pin interrupts and timers have no real hardware behind them here: they are
# checked whenever the program sleeps (time.sleep*, machine.idle).
_irqs = []
_timers = []
_busy = False

def _poll():
    global _busy
    if _busy:
        return
    _busy = True
    try:
        for q in _irqs:
            cur = _hw.peek(q[0]._id)
            if cur != q[3]:
                q[3] = cur
                if (cur and q[1] & 1) or ((not cur) and q[1] & 2):
                    q[2](q[0])
        now = _t.ticks_ms()
        for tm in _timers:
            if tm._cb is not None and _t.ticks_diff(now, tm._next) >= 0:
                if tm._mode == Timer.ONE_SHOT:
                    cb = tm._cb
                    tm._cb = None
                    cb(tm)
                else:
                    tm._next = _t.ticks_add(tm._next, tm._period)
                    if _t.ticks_diff(now, tm._next) > 0:
                        tm._next = _t.ticks_add(now, tm._period)
                    tm._cb(tm)
    finally:
        _busy = False

def _watch():
    _t._hook = _poll if (_irqs or _timers) else None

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

    def irq(self, handler=None, trigger=3, **kwargs):
        for q in _irqs[:]:
            if q[0]._id == self._id:
                _irqs.remove(q)
        if handler is not None:
            _irqs.append([self, trigger, handler, _hw.peek(self._id)])
        _watch()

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
class Timer:
    ONE_SHOT = 0
    PERIODIC = 1

    def __init__(self, id=-1, **kwargs):
        self._cb = None
        self._mode = Timer.PERIODIC
        self._period = 1000
        self._next = 0
        if kwargs:
            self.init(**kwargs)

    def init(self, *, mode=1, period=-1, freq=-1, callback=None):
        if freq > 0:
            period = int(1000 / freq)
        self._mode = mode
        self._period = max(1, int(period))
        self._cb = callback
        self._next = _t.ticks_add(_t.ticks_ms(), self._period)
        if self not in _timers:
            _timers.append(self)
        _watch()

    def deinit(self):
        self._cb = None
        if self in _timers:
            _timers.remove(self)
        _watch()

RTC = _unsupported("RTC")

def freq(f=None):
    return 240000000

def unique_id():
    return b"\\x34\\x85\\x18\\x00\\x53\\x33"

def idle():
    _poll()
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

# set by machine while pin interrupts or timers are active
_hook = None

def _wait(ms):
    if _hook is None:
        _hw.sleep_ms(ms)
        return
    end = ticks_add(ticks_ms(), int(ms))
    while True:
        _hook()
        rem = ticks_diff(end, ticks_ms())
        if rem <= 0:
            break
        _hw.sleep_ms(min(rem, 5))

def sleep(s):
    _wait(s * 1000)

def sleep_ms(ms):
    _wait(ms)

def sleep_us(us):
    _wait(us / 1000)
`;

const network = `
import _hw

STA_IF = 0
AP_IF = 1
STAT_IDLE = 1000
STAT_CONNECTING = 1001
STAT_GOT_IP = 1010

class WLAN:
    def __init__(self, interface_id=STA_IF):
        self._active = False

    def active(self, v=None):
        if v is None:
            return self._active
        self._active = bool(v)
        if not v:
            _hw.wifi_off()

    def connect(self, ssid=None, key=None, **kwargs):
        if not self._active:
            raise OSError("Wifi Not Started")
        _hw.wifi_begin(ssid or "")

    def disconnect(self):
        _hw.wifi_off()

    def isconnected(self):
        return bool(_hw.wifi_ok())

    def status(self, param=None):
        if param == "rssi":
            return -52
        return STAT_GOT_IP if _hw.wifi_ok() else STAT_CONNECTING

    def ifconfig(self, cfg=None):
        if _hw.wifi_ok():
            return ("192.168.1.42", "255.255.255.0", "192.168.1.1", "8.8.8.8")
        return ("0.0.0.0", "0.0.0.0", "0.0.0.0", "0.0.0.0")

    def scan(self):
        return [(b"Simulasyon-Agi", b"\\x34\\x85\\x18\\x00\\x53\\x33", 6, -52, 3, False)]

    def config(self, *args, **kwargs):
        return ""
`;

const urequests = `
import _hw
import json as _json

class Response:
    def __init__(self, code, text):
        self.status_code = code
        self.text = text
        self.reason = b"OK"
        self.encoding = "utf-8"

    @property
    def content(self):
        return bytes(self.text, "utf-8")

    def json(self):
        return _json.loads(self.text)

    def close(self):
        pass

def request(method, url, data=None, json=None, headers=None, **kwargs):
    body = ""
    is_json = 0
    if json is not None:
        body = _json.dumps(json)
        is_json = 1
    elif data is not None:
        body = data if isinstance(data, str) else bytes(data).decode()
    code = _hw.http(method, url, body, is_json)
    if code < 0:
        raise OSError(-202)
    return Response(code, _hw.http_body())

def get(url, **kw):
    return request("GET", url, **kw)

def post(url, **kw):
    return request("POST", url, **kw)

def put(url, **kw):
    return request("PUT", url, **kw)

def delete(url, **kw):
    return request("DELETE", url, **kw)

def head(url, **kw):
    return request("HEAD", url, **kw)
`;

const ntptime = `
import _hw
import time as _time

host = "pool.ntp.org"

def time():
    if not _hw.wifi_ok():
        raise OSError(110)
    return _time.time()

def settime():
    # the simulated clock already follows your computer; this only checks the connection
    if not _hw.wifi_ok():
        raise OSError(110)
`;

// Just enough of the socket API for the classic MicroPython web-server loop:
// s.bind / s.listen / conn, addr = s.accept() / conn.recv / conn.send / conn.close
const socket = `
import _hw

AF_INET = 2
SOCK_STREAM = 1
SOCK_DGRAM = 2
SOL_SOCKET = 1
SO_REUSEADDR = 2

def getaddrinfo(host, port, *args):
    return [(AF_INET, SOCK_STREAM, 0, "", (host, port))]

class _Conn:
    def __init__(self, line):
        self._req = (line + " HTTP/1.1\\r\\nHost: 192.168.1.42\\r\\n\\r\\n").encode()
        self._path = line.split(" ", 1)[1].split("?")[0]
        self._out = b""
        self._open = True

    def recv(self, n=1024):
        data = self._req[:n]
        self._req = self._req[n:]
        return data

    def readline(self):
        i = self._req.find(b"\\n")
        if i < 0:
            i = len(self._req) - 1
        data = self._req[:i + 1]
        self._req = self._req[i + 1:]
        return data

    def send(self, data):
        if isinstance(data, str):
            data = data.encode()
        self._out += data
        return len(data)

    sendall = send
    write = send

    def makefile(self, *args, **kwargs):
        return self

    def settimeout(self, t):
        pass

    def close(self):
        if not self._open:
            return
        self._open = False
        raw = self._out.decode()
        code = 200
        ctype = "text/html"
        body = raw
        if raw.startswith("HTTP/"):
            head, _, body = raw.partition("\\r\\n\\r\\n")
            if not _:
                head, _, body = raw.partition("\\n\\n")
            lines = head.split("\\n")
            try:
                code = int(lines[0].split(" ")[1])
            except Exception:
                pass
            for h in lines[1:]:
                if h.lower().startswith("content-type:"):
                    ctype = h.split(":", 1)[1].strip()
        _hw.web_send(self._path, code, ctype, body)

class socket:
    def __init__(self, af=AF_INET, type=SOCK_STREAM, proto=0):
        self._timeout = None

    def setsockopt(self, *args):
        pass

    def settimeout(self, t):
        self._timeout = t

    def setblocking(self, flag):
        self._timeout = None if flag else 0

    def bind(self, addr):
        pass

    def listen(self, backlog=1):
        _hw.web_ready()

    def accept(self):
        import time
        start = time.ticks_ms()
        while True:
            if _hw.web_poll():
                return _Conn(_hw.web_line()), ("192.168.1.10", 50000)
            if self._timeout is not None and time.ticks_diff(time.ticks_ms(), start) >= self._timeout * 1000:
                raise OSError(110)
            time.sleep_ms(10)

    def connect(self, addr):
        raise OSError("bu simulatorde soket ile baglanti acilamaz; HTTP icin urequests kullan")

    def close(self):
        pass
`;

export const PY_FILES: Record<string, string> = {
  '/lib/socket.py': socket,
  '/lib/usocket.py': 'from socket import *\n',
  '/lib/network.py': network,
  '/lib/urequests.py': urequests,
  '/lib/requests.py': 'from urequests import *\n',
  '/lib/ntptime.py': ntptime,
  '/lib/machine.py': machine,
  '/lib/neopixel.py': neopixel,
  '/lib/dht.py': dht,
  '/lib/ssd1306.py': ssd1306,
  '/lib/i2c_lcd.py': i2cLcd,
  '/lib/time.py': time,
};

import { describe, expect, it } from 'vitest';
import { HW } from '../src/sim/hw';
import { makeRuntime, requiredNames, runSketch, SketchError } from '../src/sim/arduino/runtime';
import { transpile } from '../src/sim/arduino/transpile';
import { DEV_DHT, DEV_ECHO, DEV_I2C, F_DEV, F_DEV_A, F_DEV_B, F_LEVEL, F_MODE, F_PWM_DUTY, F_PWM_FREQ, F_IN_MV, F_IN_DIG, NEO, SAB_CELLS, pinCell } from '../src/sim/shared';

function rig() {
  const sab = new SharedArrayBuffer(SAB_CELLS * 4);
  let out = '';
  const dev = new Map<string, any>();
  const hw = new HW(sab, (m) => {
    if (m.type === 'serial') out += m.text;
    if (m.type === 'dev') dev.set(m.key, m.data);
  });
  return { hw, dev, mem: new Int32Array(sab), out: () => (hw.flush(), out) };
}

function run(code: string, loops = 1, prep?: (mem: Int32Array) => void) {
  const r = rig();
  prep?.(r.mem);
  runSketch(code, r.hw, loops);
  return { ...r, text: r.out() };
}

describe('arduino runtime', () => {
  it('provides every name the transpiler references', () => {
    const rt = makeRuntime(rig().hw);
    for (const n of requiredNames) expect(rt[n], n).not.toBeUndefined();
  });

  it('blinks', () => {
    const { mem } = run(`
      #define LED 4
      void setup() { pinMode(LED, OUTPUT); }
      void loop() { digitalWrite(LED, HIGH); delay(5); }`);
    expect(mem[pinCell(4, F_MODE)]).toBe(1);
    expect(mem[pinCell(4, F_LEVEL)]).toBe(1);
  });

  it('keeps C integer semantics', () => {
    const { text } = run(`
      int a = 7;
      float f = 7;
      void setup() {
        Serial.begin(115200);
        Serial.println(a / 2);
        Serial.println(f / 2);
        int b = 9.99;
        Serial.println(b);
        b += 0.6;
        Serial.println(b);
        b /= 2;
        Serial.println(b);
        Serial.println(3.14159, 3);
        Serial.println(255, HEX);
        char c = 'A';
        Serial.print(c); Serial.println(c + 1);
        bool on = !false;
        Serial.println(on);
        Serial.println((int)3.9 + int(2.9));
        Serial.println(map(512, 0, 1023, 0, 255));
        unsigned long t = millis();
        Serial.println(t >= 0 ? "ok" : "bad");
      }
      void loop() {}`);
    expect(text.split('\n').slice(0, 12)).toEqual(['3', '3.50', '9', '9', '4', '3.142', 'FF', 'A66', '1', '5', '127', 'ok']);
  });

  it('handles arrays, loops, switch, functions, statics, enums, strings', () => {
    const { text } = run(`
      const int pins[] = {4, 5, 6};
      int grid[2][3] = {{1, 2, 3}, {4, 5, 6}};
      enum Mode { IDLE, RUN = 5, DONE };
      Mode mode = RUN;
      int counter() { static int n = 0; n++; return n; }
      float half(int x) { return x / 2.0; }
      String describe(int v);
      void setup() {
        int n = sizeof(pins) / sizeof(pins[0]);
        int sum = 0;
        for (int i = 0; i < n; i++) sum += pins[i];
        Serial.println(sum);
        Serial.println(grid[1][2]);
        counter(); counter();
        Serial.println(counter());
        Serial.println(half(5));
        Serial.println(DONE);
        switch (mode) { case IDLE: Serial.println("idle"); break; case RUN: Serial.println("run"); default: Serial.println("fall"); }
        String s = "Deger: ";
        s += 42;
        s = s + " / " + 1.5;
        Serial.println(s);
        Serial.println(s.length());
        Serial.println(describe(3));
        int i = 0;
        while (true) { if (++i >= 3) break; }
        do { i--; } while (i > 0);
        Serial.println(i);
        Serial.printf("%d-%05.1f-%s\\n", 7, 2.5, "x");
      }
      void loop() {}
      String describe(int v) { return v > 2 ? String("buyuk") : String("kucuk"); }`);
    expect(text.trim().split('\n')).toEqual(['15', '6', '3', '2.50', '6', 'run', 'fall', 'Deger: 42 / 1.50', '16', 'buyuk', '0', '7-002.5-x']);
  });

  it('drives PWM, servo and the onboard RGB LED', () => {
    const { mem } = run(`
      #include <ESP32Servo.h>
      Servo s;
      void setup() {
        analogWrite(5, 128);
        s.attach(6);
        s.write(90);
        ledcAttach(7, 5000, 10);
        ledcWrite(7, 1023);
        rgbLedWrite(RGB_BUILTIN, 255, 0, 16);
        tone(8, 440);
      }
      void loop() {}`);
    expect(mem[pinCell(5, F_PWM_FREQ)]).toBe(1000);
    expect(mem[pinCell(5, F_PWM_DUTY)]).toBeCloseTo(32896, -2);
    expect(mem[pinCell(6, F_PWM_FREQ)]).toBe(50);
    expect(mem[pinCell(6, F_PWM_DUTY)]).toBe(Math.round((1500 / 20000) * 65535));
    expect(mem[pinCell(7, F_PWM_DUTY)]).toBe(65535);
    expect(mem[NEO]).toBe(0xff0010);
    expect(mem[pinCell(8, F_PWM_FREQ)]).toBe(440);
  });

  it('reads inputs written by the circuit', () => {
    const { text } = run(
      `void setup() { pinMode(4, INPUT_PULLUP); Serial.println(digitalRead(4)); Serial.println(analogRead(A0)); }
       void loop() {}`,
      1,
      (mem) => {
        mem[pinCell(4, F_IN_DIG)] = 1;
        mem[pinCell(1, F_IN_MV)] = 1650;
      },
    );
    expect(text.trim().split('\n')).toEqual(['1', '2048']);
  });

  it('talks to sensors, pixels and displays through the library classes', () => {
    const { text, dev } = run(
      `#include <DHT.h>
       #include <Adafruit_NeoPixel.h>
       #include <Adafruit_SSD1306.h>
       #include <LiquidCrystal_I2C.h>
       DHT dht(4, DHT22);
       DHT bos(6, DHT22);
       Adafruit_NeoPixel strip(3, 5, NEO_GRB + NEO_KHZ800);
       Adafruit_SSD1306 oled(128, 64, &Wire, -1);
       LiquidCrystal_I2C lcd(0x27, 16, 2);
       void setup() {
         dht.begin();
         Serial.println(dht.readTemperature(), 1);
         Serial.println(isnan(bos.readHumidity()) ? "yok" : "var");
         long us = pulseIn(7, HIGH);
         Serial.println(us * 0.0343 / 2, 0);
         strip.begin();
         strip.setPixelColor(1, strip.Color(255, 0, 128));
         strip.setPixelColor(2, 10, 20, 30);
         strip.show();
         if (!oled.begin(SSD1306_SWITCHCAPVCC, 0x3C)) { Serial.println("oled yok"); }
         oled.clearDisplay();
         oled.setTextColor(SSD1306_WHITE);
         oled.setCursor(0, 0);
         oled.print("A");
         oled.display();
         lcd.init();
         lcd.backlight();
         lcd.setCursor(2, 1);
         lcd.print(3.14159, 2);
       }
       void loop() {}`,
      1,
      (mem) => {
        mem[pinCell(4, F_DEV)] = DEV_DHT;
        mem[pinCell(4, F_DEV_A)] = 235;
        mem[pinCell(4, F_DEV_B)] = 400;
        mem[pinCell(7, F_DEV)] = DEV_ECHO;
        mem[pinCell(7, F_DEV_A)] = 1000; // 100 cm
        mem[pinCell(8, F_DEV)] = DEV_I2C;
        mem[pinCell(8, F_DEV_A)] = 0x3c;
        mem[pinCell(8, F_DEV_B)] = 9;
      },
    );
    expect(text.trim().split('\n')).toEqual(['23.5', 'yok', '100']);
    expect([...dev.get('px:5').px]).toEqual([0, 0, 0, 255, 0, 128, 10, 20, 30]);
    // 'A' = 7E 11 11 11 7E in the top-left corner of the framebuffer
    expect([...dev.get('oled:8').fb.slice(0, 5)]).toEqual([0x7e, 0x11, 0x11, 0x11, 0x7e]);
    expect(dev.get('lcd:8')).toMatchObject({ rows: ['                ', '  3.14          '], bl: true, scl: 9 });
  });

  it('supports structs, callbacks, interrupts and sprintf', () => {
    const { text } = run(
      `struct Nokta { int x; float y; int iz[3]; };
       typedef struct { String ad; Nokta konum; } Robot;
       Nokta a = {3, 1.5};
       Nokta liste[2] = {{1, 2.5}, {7, 8.5}};
       Robot r;
       volatile int sayac = 0;
       void IRAM_ATTR tikla() { sayac++; }
       float uzaklik(Nokta p) { p.x = 100; return p.x + p.y; }
       void tasi(Nokta &p) { p.x += 10; }
       void setup() {
         Nokta b = a;
         b.x = 9;
         a.iz[1] = 4;
         Serial.println(a.x);
         Serial.println(b.x + b.y);
         Serial.println(uzaklik(a));
         Serial.println(a.x);
         tasi(a);
         Serial.println(a.x);
         Serial.println(liste[1].x + liste[1].y);
         r.ad = "R2";
         r.konum = a;
         r.konum.x = 1;
         Serial.println(r.ad + ":" + r.konum.x + ":" + a.x + ":" + a.iz[1]);
         char buf[20];
         sprintf(buf, "%02d:%02d", 7, 5);
         Serial.println(buf);
         int bayrak = 0;
         bitSet(bayrak, 3);
         Serial.println(bayrak);
         pinMode(5, INPUT_PULLUP);
         attachInterrupt(digitalPinToInterrupt(5), tikla, FALLING);
       }
       void loop() { delay(30); Serial.println(sayac); }`,
      2,
      (mem) => {
        mem[pinCell(5, F_IN_DIG)] = 1;
        // the "button" goes low while the sketch is waiting in delay()
        setTimeout(() => {}, 0);
      },
    );
    expect(text.trim().split('\n').slice(0, 9)).toEqual(['3', '10.50', '101.50', '3', '13', '15.50', 'R2:1:13:4', '07:05', '8']);
  });

  it('fires interrupt handlers on the edge they asked for', () => {
    const r = rig();
    r.mem[pinCell(5, F_IN_DIG)] = 1;
    let calls = 0;
    r.hw.attachIrq(5, () => calls++, 2);
    r.hw.pollIrqs();
    r.mem[pinCell(5, F_IN_DIG)] = 0;
    r.hw.tick();
    r.mem[pinCell(5, F_IN_DIG)] = 1;
    r.hw.tick();
    r.mem[pinCell(5, F_IN_DIG)] = 0;
    r.hw.sleep(1);
    expect(calls).toBe(2);
  });

  it('simulates Wi-Fi: connects after a moment, gates HTTP and time on it, blocks ADC2', () => {
    const { text } = run(
      `#include <WiFi.h>
       #include <HTTPClient.h>
       void setup() {
         struct tm zaman;
         configTime(3 * 3600, 0, "pool.ntp.org");
         Serial.println(getLocalTime(&zaman) ? "saat var" : "saat yok");
         HTTPClient http;
         http.begin("https://example.com/");
         Serial.println(http.GET());
         Serial.println(analogRead(14));
         WiFi.begin("ag", "sifre");
         int n = 0;
         while (WiFi.status() != WL_CONNECTED) { delay(100); n++; }
         Serial.println(n > 5 ? "bekledi" : "hemen");
         Serial.println(WiFi.localIP());
         Serial.println(getLocalTime(&zaman) ? "saat var" : "saat yok");
         Serial.println(zaman.tm_year + 1900 >= 2024 ? "yil ok" : "yil yok");
         Serial.println(analogRead(14));
         Serial.println(analogRead(7));
       }
       void loop() {}`,
      1,
      (mem) => {
        mem[pinCell(14, F_IN_MV)] = 3300;
        mem[pinCell(7, F_IN_MV)] = 3300;
      },
    );
    expect(text.trim().split('\n')).toEqual(['saat yok', '-1', '4095', 'bekledi', '192.168.1.42', 'saat var', 'yil ok', '0', '4095']);
  });

  it('reports compile errors with a line', () => {
    const bad = (code: string) => {
      try {
        run(code);
      } catch (e) {
        return e as SketchError;
      }
      throw new Error('no error');
    };
    expect(bad('void setup() {\n  int x = 5\n}\nvoid loop() {}').line).toBe(3);
    expect(bad('void setup() {\n  foo(1);\n}\nvoid loop() {}').message).toMatch(/foo/);
    expect(bad('void setup() {}').message).toMatch(/loop/);
    expect(bad('int *p;\nvoid setup() {}\nvoid loop() {}').message).toMatch(/pointer/);
    expect(bad('struct A { int x; };\nA a;\nvoid setup() { a.y = 1; }\nvoid loop() {}').message).toMatch(/alan yok/);
  });

  it('reports runtime errors with the sketch line', () => {
    try {
      run('int a[3];\nvoid setup() {\n  int i = 5;\n\n  a[i] = 1;\n}\nvoid loop() {}');
      throw new Error('no error');
    } catch (e) {
      expect((e as SketchError).message).toMatch(/Dizi/);
      expect((e as SketchError).line).toBe(5);
    }
    try {
      run('void setup() {\n  pinMode(25, OUTPUT);\n}\nvoid loop() {}');
      throw new Error('no error');
    } catch (e) {
      expect((e as SketchError).line).toBe(2);
    }
  });

  it('keeps generated lines aligned with source lines', () => {
    const src = 'int x;\n\nvoid setup() {\n  x = 1;\n\n  if (x) {\n    x = 2;\n  }\n}\nvoid loop() {}';
    const js = transpile(src).split('\n');
    expect(js[3]).toContain('x = 1');
    expect(js[6]).toContain('x = 2');
  });
});

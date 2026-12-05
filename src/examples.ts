// Ready-made circuits with the same program in both languages.
import { P, type Circuit, type Part, type Rot, type Wire } from './circuit/model';

export interface Example {
  id: string;
  name: string;
  circuit: Circuit;
  arduino: string;
  micropython: string;
}

// The board sits at the origin with the breadboard underneath it.
const BB_X = -4 * P;
const BB_Y = 14 * P;
const ROW: Record<string, number> = { a: 3, b: 4, c: 5, d: 6, e: 7, f: 10, g: 11, h: 12, i: 13, j: 14 };

export const board = (): Part => ({ id: 'esp', type: 'esp32s3', x: 0, y: 0, rot: 0, props: {} });
export const breadboard = (): Part => ({ id: 'bb', type: 'breadboard', x: BB_X, y: BB_Y, rot: 0, props: {} });
/** A part whose first pin goes into breadboard hole (col, row); col is 0-based. */
const onBoard = (id: string, type: string, col: number, row: string, props = {}, rot: Rot = 0): Part => ({
  id, type, x: BB_X + col * P, y: BB_Y + ROW[row] * P, rot, props,
});
const at = (id: string, type: string, x: number, y: number, props = {}): Part => ({ id, type, x, y, rot: 0, props });

let wireSeq = 0;
const wire = (a: string, b: string, color: string): Wire => {
  const [ap, an] = a.split(':');
  const [bp, bn] = b.split(':');
  return { id: `xw${wireSeq++}`, a: { part: ap, pin: an }, b: { part: bp, pin: bn }, color };
};
const RED = '#e5484d';
const BLACK = '#3b414a';
const GREEN = '#2f9e5b';
const BLUE = '#3b82f6';
const YELLOW = '#f2b233';
const ORANGE = '#f97316';

// LED on GPIO 4 with a 220 Ω resistor to the − rail, rail to GND.
export const ledParts = (color = 'red'): Part[] => [
  onBoard('led', 'led', 7, 'd', { color }),
  onBoard('r1', 'resistor', 8, 'e', { ohms: 220 }),
];
export const ledWires = (): Wire[] => [
  wire('esp:G4', 'bb:a.7', GREEN),
  wire('bb:a.12', 'bb:tn.12', BLACK),
  wire('bb:tn.25', 'esp:GND4', BLACK),
];

export const EXAMPLES: Example[] = [
  {
    id: 'onboard',
    name: 'Kart üstü RGB LED',
    circuit: { parts: [board()], wires: [] },
    arduino: `// Kartın üstündeki RGB LED (GPIO 48) sırayla renk değiştirir.
// Hiç kablo gerekmez.

void setup() {
  Serial.begin(115200);
}

void loop() {
  rgbLedWrite(RGB_BUILTIN, 255, 0, 0);
  Serial.println("Kırmızı");
  delay(600);

  rgbLedWrite(RGB_BUILTIN, 0, 255, 0);
  Serial.println("Yeşil");
  delay(600);

  rgbLedWrite(RGB_BUILTIN, 0, 0, 255);
  Serial.println("Mavi");
  delay(600);

  rgbLedWrite(RGB_BUILTIN, 0, 0, 0);
  delay(400);
}
`,
    micropython: `# Kartın üstündeki RGB LED (GPIO 48) sırayla renk değiştirir.
# Hiç kablo gerekmez.
from machine import Pin
from neopixel import NeoPixel
import time

led = NeoPixel(Pin(48), 1)
renkler = [("Kırmızı", (255, 0, 0)), ("Yeşil", (0, 255, 0)), ("Mavi", (0, 0, 255))]

while True:
    for ad, renk in renkler:
        led[0] = renk
        led.write()
        print(ad)
        time.sleep(0.6)
    led[0] = (0, 0, 0)
    led.write()
    time.sleep(0.4)
`,
  },
  {
    id: 'blink',
    name: 'LED yakıp söndür',
    circuit: { parts: [board(), breadboard(), ...ledParts()], wires: ledWires() },
    arduino: `// GPIO 4 -> LED -> 220 Ω direnç -> GND
// Direnci silip ne olduğuna bak: simülatör uyarı verir.

const int LED = 4;

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  digitalWrite(LED, HIGH);
  delay(500);
  digitalWrite(LED, LOW);
  delay(500);
}
`,
    micropython: `# GPIO 4 -> LED -> 220 Ω direnç -> GND
# Direnci silip ne olduğuna bak: simülatör uyarı verir.
from machine import Pin
import time

led = Pin(4, Pin.OUT)

while True:
    led.on()
    time.sleep(0.5)
    led.off()
    time.sleep(0.5)
`,
  },
  {
    id: 'button',
    name: 'Buton ile LED',
    circuit: {
      parts: [board(), breadboard(), ...ledParts('green'), onBoard('btn', 'button', 16, 'e')],
      wires: [...ledWires(), wire('esp:G5', 'bb:a.16', BLUE), wire('bb:a.18', 'bb:tn.18', BLACK)],
    },
    arduino: `// Buton GPIO 5 ile GND arasında. Dahili pull-up direnci açık olduğu için
// buton bırakılınca HIGH, basılınca LOW okunur.

const int LED = 4;
const int BUTON = 5;

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  pinMode(BUTON, INPUT_PULLUP);
}

void loop() {
  bool basili = digitalRead(BUTON) == LOW;
  digitalWrite(LED, basili);

  static bool onceki = false;
  if (basili != onceki) {
    Serial.println(basili ? "Basıldı" : "Bırakıldı");
    onceki = basili;
  }
  delay(10);
}
`,
    micropython: `# Buton GPIO 5 ile GND arasında. Dahili pull-up direnci açık olduğu için
# buton bırakılınca 1, basılınca 0 okunur.
from machine import Pin
import time

led = Pin(4, Pin.OUT)
buton = Pin(5, Pin.IN, Pin.PULL_UP)
onceki = False

while True:
    basili = buton.value() == 0
    led.value(basili)
    if basili != onceki:
        print("Basıldı" if basili else "Bırakıldı")
        onceki = basili
    time.sleep_ms(10)
`,
  },
  {
    id: 'knob',
    name: 'Potansiyometre ile parlaklık',
    circuit: {
      parts: [board(), breadboard(), ...ledParts('yellow'), at('pot', 'pot', 27 * P, 8 * P, { pos: 0.3 })],
      wires: [
        ...ledWires(),
        wire('pot:W', 'esp:G7', YELLOW),
        wire('pot:A', 'bb:tn.27', BLACK),
        wire('esp:3V3a', 'bb:tp.4', RED),
        wire('pot:B', 'bb:tp.28', RED),
      ],
    },
    arduino: `// Potansiyometrenin orta ucu GPIO 7'de (ADC1). Düğmeyi fareyle çevir.
// ESP32'de analogRead 0-4095 arası değer verir (12 bit).
// Sağ alttaki "Grafik" sekmesi değerleri çizer.

const int POT = 7;
const int LED = 4;

void setup() {
  Serial.begin(115200);
}

void loop() {
  int deger = analogRead(POT);
  int parlaklik = map(deger, 0, 4095, 0, 255);
  analogWrite(LED, parlaklik);

  Serial.print("ADC: ");
  Serial.print(deger);
  Serial.print("  Gerilim: ");
  Serial.print(deger * 3.3 / 4095);
  Serial.println(" V");
  delay(200);
}
`,
    micropython: `# Potansiyometrenin orta ucu GPIO 7'de (ADC1). Düğmeyi fareyle çevir.
# Sağ alttaki "Grafik" sekmesi değerleri çizer.
from machine import Pin, ADC, PWM
import time

pot = ADC(Pin(7))
pot.atten(ADC.ATTN_11DB)
led = PWM(Pin(4), freq=1000, duty_u16=0)

while True:
    deger = pot.read()            # 0-4095
    led.duty_u16(deger * 65535 // 4095)
    print("ADC:", deger, " Gerilim: %.2f V" % (deger * 3.3 / 4095))
    time.sleep(0.2)
`,
  },
  {
    id: 'rgb',
    name: 'RGB LED renk karışımı',
    circuit: {
      parts: [
        board(), breadboard(),
        onBoard('rgb', 'rgbled', 12, 'i'),
        onBoard('rr', 'resistor', 12, 'e', { ohms: 220 }, 90),
        onBoard('rg', 'resistor', 14, 'e', { ohms: 220 }, 90),
        onBoard('rb', 'resistor', 15, 'e', { ohms: 220 }, 90),
      ],
      wires: [
        wire('esp:G4', 'bb:a.12', RED),
        wire('esp:G5', 'bb:a.14', GREEN),
        wire('esp:G6', 'bb:a.15', BLUE),
        wire('bb:j.13', 'bb:bn.13', BLACK),
        wire('bb:bn.25', 'esp:GND4', BLACK),
      ],
    },
    arduino: `// Ortak katotlu RGB LED: her renk kendi direnciyle ayrı bir PWM pininde.

const int R = 4;
const int G = 5;
const int B = 6;

void renk(int r, int g, int b) {
  analogWrite(R, r);
  analogWrite(G, g);
  analogWrite(B, b);
}

void setup() {}

void loop() {
  // kırmızı -> yeşil -> mavi -> kırmızı arasında yumuşak geçiş
  for (int i = 0; i <= 255; i += 5) { renk(255 - i, i, 0); delay(20); }
  for (int i = 0; i <= 255; i += 5) { renk(0, 255 - i, i); delay(20); }
  for (int i = 0; i <= 255; i += 5) { renk(i, 0, 255 - i); delay(20); }
}
`,
    micropython: `# Ortak katotlu RGB LED: her renk kendi direnciyle ayrı bir PWM pininde.
from machine import Pin, PWM
import time

r = PWM(Pin(4), freq=1000, duty_u16=0)
g = PWM(Pin(5), freq=1000, duty_u16=0)
b = PWM(Pin(6), freq=1000, duty_u16=0)

def renk(kr, ye, ma):
    r.duty_u16(kr * 257)
    g.duty_u16(ye * 257)
    b.duty_u16(ma * 257)

while True:
    # kırmızı -> yeşil -> mavi -> kırmızı arasında yumuşak geçiş
    for i in range(0, 256, 5):
        renk(255 - i, i, 0)
        time.sleep_ms(20)
    for i in range(0, 256, 5):
        renk(0, 255 - i, i)
        time.sleep_ms(20)
    for i in range(0, 256, 5):
        renk(i, 0, 255 - i)
        time.sleep_ms(20)
`,
  },
  {
    id: 'servo',
    name: 'Servo süpürme',
    circuit: {
      parts: [board(), at('servo', 'servo', 29 * P, 9 * P)],
      wires: [
        wire('servo:SIG', 'esp:G14', ORANGE),
        wire('servo:V+', 'esp:5V', RED),
        wire('servo:GND', 'esp:GND4', BLACK),
      ],
    },
    arduino: `// Servo sinyali GPIO 14'te, beslemesi 5V pininden.
#include <ESP32Servo.h>

Servo servo;

void setup() {
  servo.attach(14);
}

void loop() {
  for (int aci = 0; aci <= 180; aci += 2) {
    servo.write(aci);
    delay(15);
  }
  for (int aci = 180; aci >= 0; aci -= 2) {
    servo.write(aci);
    delay(15);
  }
}
`,
    micropython: `# Servo sinyali GPIO 14'te, beslemesi 5V pininden.
# Servo 50 Hz PWM bekler: 0.5 ms darbe = 0°, 2.5 ms darbe = 180°.
from machine import Pin, PWM
import time

servo = PWM(Pin(14), freq=50)

def aci_yaz(aci):
    servo.duty_ns(500000 + aci * 2000000 // 180)

while True:
    for aci in range(0, 181, 2):
        aci_yaz(aci)
        time.sleep_ms(15)
    for aci in range(180, -1, -2):
        aci_yaz(aci)
        time.sleep_ms(15)
`,
  },
  {
    id: 'buzzer',
    name: 'Buzzer melodisi',
    circuit: {
      parts: [board(), at('bz', 'buzzer', 27 * P, 7 * P)],
      wires: [wire('bz:+', 'esp:G14', YELLOW), wire('bz:-', 'esp:GND4', BLACK)],
    },
    arduino: `// Pasif buzzer GPIO 14'te. tone() belirli frekansta kare dalga üretir.
// Sesi duymak için tarayıcının sesi açık olmalı.

const int BUZZER = 14;
const int notalar[] = {262, 294, 330, 349, 392, 440, 494, 523};

void setup() {
  Serial.begin(115200);
}

void loop() {
  int adet = sizeof(notalar) / sizeof(notalar[0]);
  for (int i = 0; i < adet; i++) {
    Serial.print(notalar[i]);
    Serial.println(" Hz");
    tone(BUZZER, notalar[i]);
    delay(250);
    noTone(BUZZER);
    delay(50);
  }
  delay(1000);
}
`,
    micropython: `# Pasif buzzer GPIO 14'te. PWM frekansı notanın frekansıdır.
# Sesi duymak için tarayıcının sesi açık olmalı.
from machine import Pin, PWM
import time

notalar = [262, 294, 330, 349, 392, 440, 494, 523]
buzzer = PWM(Pin(14), freq=440, duty_u16=0)

while True:
    for f in notalar:
        print(f, "Hz")
        buzzer.freq(f)
        buzzer.duty_u16(32768)
        time.sleep_ms(250)
        buzzer.duty_u16(0)
        time.sleep_ms(50)
    time.sleep(1)
`,
  },
  {
    id: 'neopixel',
    name: 'NeoPixel halka',
    circuit: {
      parts: [board(), at('ring', 'neoring', 30 * P, 12 * P)],
      wires: [wire('ring:DIN', 'esp:G14', GREEN), wire('ring:5V', 'esp:5V', RED), wire('ring:GND', 'esp:GND4', BLACK)],
    },
    arduino: `// 12 pikselli WS2812 halka, veri ucu GPIO 14'te.
#include <Adafruit_NeoPixel.h>

const int PIN = 14;
const int ADET = 12;
Adafruit_NeoPixel halka(ADET, PIN, NEO_GRB + NEO_KHZ800);

void setup() {
  halka.begin();
  halka.setBrightness(120);
}

void loop() {
  static int kayma = 0;
  for (int i = 0; i < ADET; i++) {
    // renk tekerleğinde her piksel bir öncekinin biraz ilerisinde
    halka.setPixelColor(i, halka.ColorHSV((i * 65536 / ADET + kayma) % 65536));
  }
  halka.show();
  kayma += 1500;
  delay(30);
}
`,
    micropython: `# 12 pikselli WS2812 halka, veri ucu GPIO 14'te.
from machine import Pin
from neopixel import NeoPixel
import time

ADET = 12
halka = NeoPixel(Pin(14), ADET)

def teker(konum):
    # 0-255 arası konumu kırmızı -> yeşil -> mavi -> kırmızı rengine çevirir
    konum %= 256
    if konum < 85:
        return (255 - konum * 3, konum * 3, 0)
    if konum < 170:
        konum -= 85
        return (0, 255 - konum * 3, konum * 3)
    konum -= 170
    return (konum * 3, 0, 255 - konum * 3)

kayma = 0
while True:
    for i in range(ADET):
        r, g, b = teker(i * 256 // ADET + kayma)
        halka[i] = (r // 2, g // 2, b // 2)
    halka.write()
    kayma += 6
    time.sleep_ms(30)
`,
  },
  {
    id: 'oled',
    name: 'OLED ekran',
    circuit: {
      parts: [board(), at('oled', 'oled', 6 * P, 15 * P)],
      wires: [
        wire('oled:VCC', 'esp:3V3b', RED),
        wire('oled:GND', 'esp:GND4', BLACK),
        wire('oled:SDA', 'esp:G8', BLUE),
        wire('oled:SCL', 'esp:G9', YELLOW),
      ],
    },
    arduino: `// SSD1306 OLED, I2C: SDA = GPIO 8, SCL = GPIO 9 (ESP32-S3 varsayılanı).
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 ekran(128, 64, &Wire, -1);

void setup() {
  Serial.begin(115200);
  if (!ekran.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("OLED bulunamadi, kablolari kontrol et");
    for (;;);
  }
  ekran.setTextColor(SSD1306_WHITE);
}

void loop() {
  static int sayac = 0;
  ekran.clearDisplay();
  ekran.setTextSize(1);
  ekran.setCursor(0, 0);
  ekran.println("ESP32-S3 Tezgahi");
  ekran.drawLine(0, 10, 127, 10, SSD1306_WHITE);

  ekran.setTextSize(3);
  ekran.setCursor(0, 20);
  ekran.print(sayac);

  // sağda dönen bir ibre
  float aci = sayac * 0.3;
  ekran.drawCircle(104, 40, 18, SSD1306_WHITE);
  ekran.drawLine(104, 40, 104 + 16 * cos(aci), 40 + 16 * sin(aci), SSD1306_WHITE);

  ekran.display();
  sayac++;
  delay(200);
}
`,
    micropython: `# SSD1306 OLED, I2C: SDA = GPIO 8, SCL = GPIO 9.
from machine import Pin, I2C
import ssd1306, math, time

i2c = I2C(0, scl=Pin(9), sda=Pin(8))
print("I2C adresleri:", [hex(a) for a in i2c.scan()])
ekran = ssd1306.SSD1306_I2C(128, 64, i2c)

sayac = 0
while True:
    ekran.fill(0)
    ekran.text("ESP32-S3", 0, 0)
    ekran.hline(0, 10, 128, 1)
    ekran.text("Sayac: %d" % sayac, 0, 24)

    # sağda dönen bir ibre
    aci = sayac * 0.3
    ekran.rect(86, 22, 37, 37, 1)
    ekran.line(104, 40, int(104 + 16 * math.cos(aci)), int(40 + 16 * math.sin(aci)), 1)

    ekran.show()
    sayac += 1
    time.sleep_ms(200)
`,
  },
  {
    id: 'dht-lcd',
    name: 'DHT22 + LCD',
    circuit: {
      parts: [board(), at('dht', 'dht22', -10 * P, 6 * P, { temp: 24, hum: 45 }), at('lcd', 'lcd1602', 2 * P, 17 * P)],
      wires: [
        wire('dht:VCC', 'esp:3V3a', RED),
        wire('dht:GND', 'esp:GND1', BLACK),
        wire('dht:DATA', 'esp:G4', GREEN),
        wire('lcd:VCC', 'esp:5V', RED),
        wire('lcd:GND', 'esp:GND4', BLACK),
        wire('lcd:SDA', 'esp:G8', BLUE),
        wire('lcd:SCL', 'esp:G9', YELLOW),
      ],
    },
    arduino: `// DHT22'yi seç, sol üstte çıkan panelden sıcaklık ve nemi değiştir.
#include <DHT.h>
#include <LiquidCrystal_I2C.h>

DHT dht(4, DHT22);
LiquidCrystal_I2C lcd(0x27, 16, 2);

void setup() {
  Serial.begin(115200);
  dht.begin();
  lcd.init();
  lcd.backlight();
}

void loop() {
  float sicaklik = dht.readTemperature();
  float nem = dht.readHumidity();

  if (isnan(sicaklik) || isnan(nem)) {
    lcd.setCursor(0, 0);
    lcd.print("Sensor yok!     ");
  } else {
    lcd.setCursor(0, 0);
    lcd.print("Sicaklik: ");
    lcd.print(sicaklik, 1);
    lcd.print("C ");
    lcd.setCursor(0, 1);
    lcd.print("Nem:      ");
    lcd.print(nem, 0);
    lcd.print("%  ");
    Serial.printf("%.1f C, %%%.0f nem\\n", sicaklik, nem);
  }
  delay(1000);
}
`,
    micropython: `# DHT22'yi seç, sol üstte çıkan panelden sıcaklık ve nemi değiştir.
from machine import Pin, I2C
from i2c_lcd import I2cLcd
import dht, time

sensor = dht.DHT22(Pin(4))
lcd = I2cLcd(I2C(0, scl=Pin(9), sda=Pin(8)), 0x27, 2, 16)

while True:
    try:
        sensor.measure()
        lcd.move_to(0, 0)
        lcd.putstr("Sicaklik: %.1fC " % sensor.temperature())
        lcd.move_to(0, 1)
        lcd.putstr("Nem:      %.0f%%  " % sensor.humidity())
        print("%.1f C, %%%.0f nem" % (sensor.temperature(), sensor.humidity()))
    except OSError:
        lcd.move_to(0, 0)
        lcd.putstr("Sensor yok!     ")
    time.sleep(1)
`,
  },
  {
    id: 'sonar',
    name: 'Ultrasonik mesafe',
    circuit: {
      parts: [board(), at('sonar', 'hcsr04', 30 * P, 9 * P, { cm: 50 })],
      wires: [
        wire('sonar:VCC', 'esp:5V', RED),
        wire('sonar:GND', 'esp:GND4', BLACK),
        wire('sonar:TRIG', 'esp:G13', YELLOW),
        wire('sonar:ECHO', 'esp:G14', GREEN),
      ],
    },
    arduino: `// HC-SR04'ü seç, panelden mesafeyi değiştir. 20 cm'den yakınsa kart LED'i kırmızı olur.
// Not: gerçek HC-SR04'ün ECHO ucu 5 V verir; gerçek devrede gerilim bölücü kullan.

const int TRIG = 13;
const int ECHO = 14;

void setup() {
  Serial.begin(115200);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
}

void loop() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);

  long sure = pulseIn(ECHO, HIGH);       // mikro saniye
  float cm = sure * 0.0343 / 2;          // ses hızı 343 m/s, gidiş-dönüş

  Serial.print(cm, 1);
  Serial.println(" cm");
  if (cm < 20) rgbLedWrite(RGB_BUILTIN, 255, 0, 0);
  else rgbLedWrite(RGB_BUILTIN, 0, 255, 0);
  delay(300);
}
`,
    micropython: `# HC-SR04'ü seç, panelden mesafeyi değiştir. 20 cm'den yakınsa kart LED'i kırmızı olur.
from machine import Pin, time_pulse_us
from neopixel import NeoPixel
import time

trig = Pin(13, Pin.OUT)
echo = Pin(14, Pin.IN)
led = NeoPixel(Pin(48), 1)

while True:
    trig.off()
    time.sleep_us(2)
    trig.on()
    time.sleep_us(10)
    trig.off()

    sure = time_pulse_us(echo, 1)          # mikro saniye
    cm = sure * 0.0343 / 2                 # ses hızı 343 m/s, gidiş-dönüş

    print("%.1f cm" % cm)
    led[0] = (255, 0, 0) if cm < 20 else (0, 255, 0)
    led.write()
    time.sleep(0.3)
`,
  },
  {
    id: 'sevenseg',
    name: '7 segment sayaç',
    circuit: {
      parts: [board(), breadboard(), onBoard('seg', 'sevenseg', 10, 'd'), onBoard('rs', 'resistor', 12, 'b', { ohms: 47 })],
      wires: [
        wire('esp:G4', 'bb:a.13', GREEN),
        wire('esp:G5', 'bb:a.14', BLUE),
        wire('esp:G6', 'bb:j.13', YELLOW),
        wire('esp:G7', 'bb:j.11', ORANGE),
        wire('esp:G15', 'bb:j.10', GREEN),
        wire('esp:G16', 'bb:a.11', BLUE),
        wire('esp:G17', 'bb:a.10', YELLOW),
        wire('bb:a.16', 'bb:tn.16', BLACK),
        wire('bb:tn.25', 'esp:GND4', BLACK),
      ],
    },
    arduino: `// Ortak katotlu 7 segment gösterge. Segmentler a-g sırasıyla GPIO 4, 5, 6, 7, 15, 16, 17.
// Basit olsun diye ortak uçta tek direnç var; düzgün parlaklık için her segmente ayrı direnç takılır.

const int segment[7] = {4, 5, 6, 7, 15, 16, 17};

// her rakam için a b c d e f g
const bool rakam[10][7] = {
  {1, 1, 1, 1, 1, 1, 0}, {0, 1, 1, 0, 0, 0, 0}, {1, 1, 0, 1, 1, 0, 1}, {1, 1, 1, 1, 0, 0, 1}, {0, 1, 1, 0, 0, 1, 1},
  {1, 0, 1, 1, 0, 1, 1}, {1, 0, 1, 1, 1, 1, 1}, {1, 1, 1, 0, 0, 0, 0}, {1, 1, 1, 1, 1, 1, 1}, {1, 1, 1, 1, 0, 1, 1}
};

void setup() {
  for (int i = 0; i < 7; i++) pinMode(segment[i], OUTPUT);
}

void loop() {
  for (int n = 0; n < 10; n++) {
    for (int i = 0; i < 7; i++) digitalWrite(segment[i], rakam[n][i]);
    delay(600);
  }
}
`,
    micropython: `# Ortak katotlu 7 segment gösterge. Segmentler a-g sırasıyla GPIO 4, 5, 6, 7, 15, 16, 17.
from machine import Pin
import time

segment = [Pin(n, Pin.OUT) for n in (4, 5, 6, 7, 15, 16, 17)]

# her rakam için a b c d e f g
rakam = ["1111110", "0110000", "1101101", "1111001", "0110011",
         "1011011", "1011111", "1110000", "1111111", "1111011"]

while True:
    for desen in rakam:
        for pin, bit in zip(segment, desen):
            pin.value(bit == "1")
        time.sleep(0.6)
`,
  },
  {
    id: 'motor',
    name: 'Motor + MOSFET',
    circuit: {
      parts: [board(), breadboard(), onBoard('q1', 'mosfet', 20, 'e'), at('m1', 'motor', 30 * P, 9 * P)],
      wires: [
        wire('esp:G14', 'bb:a.20', GREEN),
        wire('m1:+', 'esp:5V', RED),
        wire('m1:-', 'bb:a.21', BLUE),
        wire('bb:a.22', 'bb:tn.22', BLACK),
        wire('bb:tn.25', 'esp:GND4', BLACK),
      ],
    },
    arduino: `// Motor bir GPIO'nun verebileceğinden çok akım çeker, bu yüzden MOSFET anahtarlıyor:
// 5V -> motor -> MOSFET (drain-source) -> GND, gate GPIO 14'te. PWM ile hız ayarlanır.

const int MOTOR = 14;

void setup() {}

void loop() {
  for (int hiz = 0; hiz <= 255; hiz += 5) { analogWrite(MOTOR, hiz); delay(40); }
  delay(1000);
  for (int hiz = 255; hiz >= 0; hiz -= 5) { analogWrite(MOTOR, hiz); delay(40); }
  delay(1000);
}
`,
    micropython: `# Motor bir GPIO'nun verebileceğinden çok akım çeker, bu yüzden MOSFET anahtarlıyor:
# 5V -> motor -> MOSFET (drain-source) -> GND, gate GPIO 14'te. PWM ile hız ayarlanır.
from machine import Pin, PWM
import time

motor = PWM(Pin(14), freq=1000, duty_u16=0)

while True:
    for hiz in range(0, 256, 5):
        motor.duty_u16(hiz * 257)
        time.sleep_ms(40)
    time.sleep(1)
    for hiz in range(255, -1, -5):
        motor.duty_u16(hiz * 257)
        time.sleep_ms(40)
    time.sleep(1)
`,
  },
  {
    id: 'http',
    name: 'Wi-Fi: internetten veri çek',
    circuit: { parts: [board()], wires: [] },
    arduino: `// İstanbul'un anlık sıcaklığını internetten alır, kart LED'ini ona göre boyar.
// Simülatörde Wi-Fi her ağ adını kabul eder; istek tarayıcın üzerinden gerçekten gider.
#include <WiFi.h>
#include <HTTPClient.h>

const char* AG_ADI = "ev-agi";
const char* SIFRE = "12345678";
const char* ADRES = "https://api.open-meteo.com/v1/forecast?latitude=41.01&longitude=28.98&current=temperature_2m";

void setup() {
  Serial.begin(115200);
  WiFi.begin(AG_ADI, SIFRE);
  Serial.print("Baglaniyor");
  while (WiFi.status() != WL_CONNECTED) {
    delay(300);
    Serial.print(".");
  }
  Serial.println();
  Serial.print("IP adresi: ");
  Serial.println(WiFi.localIP());
  configTime(3 * 3600, 0, "pool.ntp.org");   // Türkiye saati: UTC+3
}

void loop() {
  struct tm zaman;
  if (getLocalTime(&zaman)) Serial.println(&zaman, "Saat %H:%M:%S");

  HTTPClient http;
  http.begin(ADRES);
  int kod = http.GET();
  if (kod == 200) {
    String cevap = http.getString();
    // cevap JSON: ... "current":{ ... "temperature_2m":17.3}
    int yer = cevap.lastIndexOf("\\"temperature_2m\\":");
    float sicaklik = cevap.substring(yer + 17).toFloat();
    Serial.print("Sicaklik: ");
    Serial.print(sicaklik, 1);
    Serial.println(" C");
    if (sicaklik < 15) rgbLedWrite(RGB_BUILTIN, 0, 0, 255);
    else rgbLedWrite(RGB_BUILTIN, 255, 80, 0);
  } else {
    Serial.print("Istek basarisiz, kod: ");
    Serial.println(kod);
  }
  http.end();
  delay(10000);
}
`,
    micropython: `# İstanbul'un anlık sıcaklığını internetten alır, kart LED'ini ona göre boyar.
# Simülatörde Wi-Fi her ağ adını kabul eder; istek tarayıcın üzerinden gerçekten gider.
import network, urequests, time
from machine import Pin
from neopixel import NeoPixel

ADRES = "https://api.open-meteo.com/v1/forecast?latitude=41.01&longitude=28.98&current=temperature_2m"
led = NeoPixel(Pin(48), 1)

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("ev-agi", "12345678")
print("Baglaniyor", end="")
while not wlan.isconnected():
    time.sleep(0.3)
    print(".", end="")
print()
print("IP adresi:", wlan.ifconfig()[0])

while True:
    try:
        cevap = urequests.get(ADRES)
        sicaklik = cevap.json()["current"]["temperature_2m"]
        cevap.close()
        print("Sicaklik:", sicaklik, "C")
        led[0] = (0, 0, 255) if sicaklik < 15 else (255, 80, 0)
        led.write()
    except OSError as hata:
        print("Istek basarisiz:", hata)
    time.sleep(10)
`,
  },
  {
    id: 'webserver',
    name: 'Wi-Fi: web sunucusu ile LED',
    circuit: { parts: [board(), breadboard(), ...ledParts('green')], wires: ledWires() },
    arduino: `// Kart bir web sayfası sunar; sayfadaki bağlantılar LED'i açıp kapatır.
// Çalıştırınca sağ alttaki "Web" sekmesine bak.
#include <WiFi.h>
#include <WebServer.h>

const int LED = 4;
WebServer server(80);
bool yaniyor = false;

void sayfa() {
  String html = "<h1>ESP32-S3</h1><p>LED su an <b>";
  html += yaniyor ? "ACIK" : "KAPALI";
  html += "</b></p><p><a href=\\"/ac\\">Ac</a> | <a href=\\"/kapat\\">Kapat</a></p>";
  server.send(200, "text/html", html);
}

void ac() {
  yaniyor = true;
  digitalWrite(LED, HIGH);
  sayfa();
}

void kapat() {
  yaniyor = false;
  digitalWrite(LED, LOW);
  sayfa();
}

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  WiFi.begin("ev-agi", "12345678");
  while (WiFi.status() != WL_CONNECTED) delay(300);
  Serial.print("Sayfa adresi: http://");
  Serial.println(WiFi.localIP());

  server.on("/", sayfa);
  server.on("/ac", ac);
  server.on("/kapat", kapat);
  server.begin();
}

void loop() {
  server.handleClient();
  delay(2);
}
`,
    micropython: `# Kart bir web sayfası sunar; sayfadaki bağlantılar LED'i açıp kapatır.
# Çalıştırınca sağ alttaki "Web" sekmesine bak.
import network, socket, time
from machine import Pin

led = Pin(4, Pin.OUT)

wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("ev-agi", "12345678")
while not wlan.isconnected():
    time.sleep(0.3)
print("Sayfa adresi: http://" + wlan.ifconfig()[0])

s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.bind(("", 80))
s.listen(1)

while True:
    baglanti, adres = s.accept()
    istek = baglanti.recv(1024).decode()
    yol = istek.split(" ")[1]
    if yol == "/ac":
        led.on()
    elif yol == "/kapat":
        led.off()
    durum = "ACIK" if led.value() else "KAPALI"
    html = "<h1>ESP32-S3</h1><p>LED su an <b>" + durum + "</b></p>"
    html += '<p><a href="/ac">Ac</a> | <a href="/kapat">Kapat</a></p>'
    baglanti.send("HTTP/1.1 200 OK\\r\\nContent-Type: text/html\\r\\n\\r\\n")
    baglanti.send(html)
    baglanti.close()
`,
  },
  {
    id: 'irq',
    name: 'Kesme (interrupt) ile buton sayacı',
    circuit: {
      parts: [board(), breadboard(), onBoard('btn', 'button', 16, 'e')],
      wires: [wire('esp:G5', 'bb:a.16', BLUE), wire('bb:a.18', 'bb:tn.18', BLACK), wire('bb:tn.25', 'esp:GND4', BLACK)],
    },
    arduino: `// Buton her basıldığında kesme fonksiyonu çalışır; loop() bu sırada başka iş yapabilir.
// Simülatörde kesmeler saniyede ~60 kez denetlenir; çok hızlı darbeleri kaçırır.

const int BUTON = 5;
volatile int basma = 0;

void IRAM_ATTR basildi() {
  basma++;
}

void setup() {
  Serial.begin(115200);
  pinMode(BUTON, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(BUTON), basildi, FALLING);
}

void loop() {
  static int onceki = 0;
  if (basma != onceki) {
    onceki = basma;
    Serial.print("Basma sayisi: ");
    Serial.println(basma);
  }
  delay(50);
}
`,
    micropython: `# Buton her basıldığında kesme fonksiyonu çalışır; bir zamanlayıcı da her saniye rapor verir.
# Simülatörde kesmeler ve zamanlayıcılar program time.sleep ile beklerken denetlenir.
from machine import Pin, Timer
import time

basma = 0

def basildi(pin):
    global basma
    basma += 1
    print("Basma sayisi:", basma)

def rapor(t):
    print("Calisiyor, toplam:", basma)

buton = Pin(5, Pin.IN, Pin.PULL_UP)
buton.irq(handler=basildi, trigger=Pin.IRQ_FALLING)
Timer(0).init(period=2000, mode=Timer.PERIODIC, callback=rapor)

while True:
    time.sleep(0.1)
`,
  },
];

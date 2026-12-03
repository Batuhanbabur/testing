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

const board = (): Part => ({ id: 'esp', type: 'esp32s3', x: 0, y: 0, rot: 0, props: {} });
const breadboard = (): Part => ({ id: 'bb', type: 'breadboard', x: BB_X, y: BB_Y, rot: 0, props: {} });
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
const BLACK = '#2b2f36';
const GREEN = '#2f9e5b';
const BLUE = '#3b82f6';
const YELLOW = '#f2b233';
const ORANGE = '#f97316';

// LED on GPIO 4 with a 220 Ω resistor to the − rail, rail to GND.
const ledParts = (color = 'red'): Part[] => [
  onBoard('led', 'led', 7, 'd', { color }),
  onBoard('r1', 'resistor', 8, 'e', { ohms: 220 }),
];
const ledWires = (): Wire[] => [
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
        wire('pot:W', 'esp:G14', YELLOW),
        wire('pot:A', 'esp:GND4', BLACK),
        wire('esp:3V3a', 'bb:tp.4', RED),
        wire('pot:B', 'bb:tp.28', RED),
      ],
    },
    arduino: `// Potansiyometrenin orta ucu GPIO 14'te (ADC). Düğmeyi fareyle çevir.
// ESP32'de analogRead 0-4095 arası değer verir (12 bit).

const int POT = 14;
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
    micropython: `# Potansiyometrenin orta ucu GPIO 14'te (ADC). Düğmeyi fareyle çevir.
from machine import Pin, ADC, PWM
import time

pot = ADC(Pin(14))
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
];

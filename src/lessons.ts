// Guided lessons: a starting circuit, a program, and steps that check
// themselves against the live circuit as the learner works.
import type { Circuit, Part } from './circuit/model';
import type { Solved } from './circuit/solver';
import { board, breadboard, ledParts, ledWires } from './examples';

export interface LessonCtx {
  circuit: Circuit;
  solved: Solved;
  running: boolean;
  serial: string;
  /** onboard RGB LED colour, 0xRRGGBB */
  neo: number;
  /** scratch space that lives as long as the current step */
  memo: Record<string, any>;
  now: number;
}

export interface Step {
  text: string;
  hint?: string;
  done(c: LessonCtx): boolean;
}

export interface Lesson {
  id: string;
  title: string;
  /** shown when every step is done */
  outro: string;
  circuit: Circuit;
  arduino: string;
  micropython: string;
  steps: Step[];
}

const first = (c: LessonCtx, type: string): Part | undefined => c.circuit.parts.find((p) => p.type === type);
const esp = (c: LessonCtx) => first(c, 'esp32s3')!.id;
const joined = (c: LessonCtx, a: [string, string], b: [string, string]) => c.solved.sameNet(a, b);
const toGnd = (c: LessonCtx, a: [string, string]) => joined(c, a, [esp(c), 'GND1']);

/** which end of the resistor touches `target`, if exactly one does */
function resistorEnd(c: LessonCtx, target: [string, string]): '1' | '2' | null {
  const r = first(c, 'resistor');
  if (!r || joined(c, [r.id, '1'], [r.id, '2'])) return null;
  const a = joined(c, [r.id, '1'], target);
  const b = joined(c, [r.id, '2'], target);
  return a === b ? null : a ? '1' : '2';
}

const BLINK_ONBOARD = {
  arduino: `// Kart üstündeki RGB LED'i yakıp söndürür.

void setup() {}

void loop() {
  rgbLedWrite(RGB_BUILTIN, 0, 80, 255);   // kırmızı, yeşil, mavi (0-255)
  delay(500);
  rgbLedWrite(RGB_BUILTIN, 0, 0, 0);
  delay(500);
}
`,
  micropython: `# Kart üstündeki RGB LED'i yakıp söndürür.
from machine import Pin
from neopixel import NeoPixel
import time

led = NeoPixel(Pin(48), 1)

while True:
    led[0] = (0, 80, 255)   # kırmızı, yeşil, mavi (0-255)
    led.write()
    time.sleep_ms(500)
    led[0] = (0, 0, 0)
    led.write()
    time.sleep_ms(500)
`,
};

const BLINK = {
  arduino: `const int LED = 4;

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
  micropython: `from machine import Pin
import time

led = Pin(4, Pin.OUT)

while True:
    led.on()
    time.sleep(0.5)
    led.off()
    time.sleep(0.5)
`,
};

const BUTTON = {
  arduino: `const int LED = 4;
const int BUTON = 5;

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  pinMode(BUTON, INPUT_PULLUP);   // bırakılınca HIGH, basılınca LOW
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
  micropython: `from machine import Pin
import time

led = Pin(4, Pin.OUT)
buton = Pin(5, Pin.IN, Pin.PULL_UP)   # bırakılınca 1, basılınca 0
onceki = False

while True:
    basili = buton.value() == 0
    led.value(basili)
    if basili != onceki:
        print("Basıldı" if basili else "Bırakıldı")
        onceki = basili
    time.sleep_ms(10)
`,
};

const ANALOG = {
  arduino: `const int POT = 7;

void setup() {
  Serial.begin(115200);
}

void loop() {
  int deger = analogRead(POT);            // 0-4095
  Serial.print("deger: ");
  Serial.println(deger);
  delay(100);
}
`,
  micropython: `from machine import Pin, ADC
import time

pot = ADC(Pin(7))
pot.atten(ADC.ATTN_11DB)

while True:
    print("deger:", pot.read())   # 0-4095
    time.sleep(0.1)
`,
};

export const LESSONS: Lesson[] = [
  {
    id: 'merhaba',
    title: '1. Karta merhaba',
    outro: 'Kod yazıp çalıştırmayı ve değiştirmeyi öğrendin. Sıradaki derste ilk devreni kuracaksın.',
    circuit: { parts: [board()], wires: [] },
    ...BLINK_ONBOARD,
    steps: [
      {
        text: 'Sağ üstteki Çalıştır düğmesine bas.',
        hint: "Kart üstündeki küçük RGB LED yanıp sönmeye başlar. Kuşbakışına geçersen (V) daha rahat görürsün.",
        done: (c) => c.running && c.neo !== 0,
      },
      {
        text: "Koddaki iki 500'ü 100 yap ve yeniden çalıştır.",
        hint: 'delay(500) yarım saniye bekler. Sayı küçülünce LED daha hızlı yanıp söner.',
        done(c) {
          // two changes of the LED less than 300 ms apart mean the delay was shortened
          const on = c.neo !== 0;
          if (c.memo.on !== undefined && on !== c.memo.on) {
            if (c.memo.at && c.now - c.memo.at < 300) c.memo.fast = (c.memo.fast ?? 0) + 1;
            else c.memo.fast = 0;
            c.memo.at = c.now;
          }
          c.memo.on = on;
          return c.running && (c.memo.fast ?? 0) >= 3;
        },
      },
      {
        text: "LED'in rengini değiştir: sayılardan birini 255, diğerlerini 0 yap ve çalıştır.",
        hint: 'Üç sayı sırasıyla kırmızı, yeşil ve mavinin parlaklığı.',
        done: (c) => {
          const ch = [(c.neo >> 16) & 255, (c.neo >> 8) & 255, c.neo & 255];
          return c.running && ch.filter((v) => v === 255).length === 1 && ch.filter((v) => v === 0).length === 2;
        },
      },
    ],
  },
  {
    id: 'led',
    title: '2. İlk devren: LED',
    outro: "Bir LED'i dirençle GPIO'ya bağladın; dirençsiz bağlayınca çıkan uyarıyı da gördün. Geri al (Ctrl+Z) ile direnci yerine koyabilirsin.",
    circuit: { parts: [board(), breadboard()], wires: [] },
    ...BLINK,
    steps: [
      {
        text: "Soldaki listeden bir LED ekle ve bacaklarını breadboard'da iki ayrı sütuna tak.",
        hint: 'Aynı sütundaki beş delik kendi arasında bağlıdır. Yeşil halka, bacağın deliğe oturduğunu gösterir.',
        done: (c) => {
          const led = first(c, 'led');
          const bb = first(c, 'breadboard');
          if (!led || !bb) return false;
          return onBreadboard(c, [led.id, 'A']) && !joined(c, [led.id, 'A'], [led.id, 'C']);
        },
      },
      {
        text: "Bir direnç ekle. Bir ucunu LED'in eksi bacağıyla (+ işareti olmayan) aynı sütuna tak.",
        hint: 'Direnç akımı sınırlar. Diğer ucu boş bir sütuna gelsin. Döndürmek için R tuşu.',
        done: (c) => {
          const led = first(c, 'led');
          return !!led && resistorEnd(c, [led.id, 'C']) !== null;
        },
      },
      {
        text: "Karttaki 4 numaralı pinden LED'in + bacağının sütununa bir kablo çek.",
        hint: 'Önce pine, sonra breadboard deliğine tıkla. Pinin üstüne gelince adı görünür.',
        done: (c) => {
          const led = first(c, 'led');
          return !!led && joined(c, [esp(c), 'G4'], [led.id, 'A']) && !joined(c, [led.id, 'A'], [led.id, 'C']);
        },
      },
      {
        text: "Direncin boştaki ucunun sütunundan karttaki bir GND pinine kablo çek.",
        hint: 'Akım GPIO 4 → LED → direnç → GND yolunu izleyecek. Devre ancak GND ile tamamlanır.',
        done: (c) => {
          const led = first(c, 'led');
          const r = first(c, 'resistor');
          const end = led ? resistorEnd(c, [led.id, 'C']) : null;
          return !!r && !!end && toGnd(c, [r.id, end === '1' ? '2' : '1']);
        },
      },
      {
        text: 'Çalıştır. LED yanıp sönmeli.',
        hint: "Yanmıyorsa LED ters takılmış olabilir: + bacağı GPIO 4 tarafında olmalı.",
        done: (c) => {
          const led = first(c, 'led');
          return c.running && !!led && (c.solved.ledI.get(`${led.id}:d`) ?? 0) > 0.001;
        },
      },
      {
        text: "Deney: direnci sil ve LED'in eksi bacağını doğrudan GND'ye bağla.",
        hint: 'Simülatörde bir şey yanmaz; gerçekte LED ya da pin zarar görür.',
        done: (c) => c.solved.warnings.some((w) => /Seri direnç ekle/.test(w.text)),
      },
    ],
  },
  {
    id: 'buton',
    title: '3. Buton oku',
    outro: "Bir girişi okudun. INPUT_PULLUP sayesinde buton bırakıldığında pin boşta kalmıyor; bu yüzden basılınca LOW okunuyor.",
    circuit: { parts: [board(), breadboard(), ...ledParts('green')], wires: ledWires() },
    ...BUTTON,
    steps: [
      {
        text: "Bir buton ekle ve breadboard'un ortasındaki boşluğun üstüne, iki yana basacak şekilde tak.",
        hint: 'Butonun dört bacağı var; aynı taraftaki iki bacak basınca birleşir.',
        done: (c) => {
          const b = first(c, 'button');
          return !!b && onBreadboard(c, [b.id, '1a']) && onBreadboard(c, [b.id, '2a']);
        },
      },
      {
        text: "Butonun bir bacağının sütununu karttaki 5 numaralı pine bağla.",
        done: (c) => {
          const b = first(c, 'button');
          return !!b && (joined(c, [esp(c), 'G5'], [b.id, '1a']) !== joined(c, [esp(c), 'G5'], [b.id, '2a']));
        },
      },
      {
        text: "Butonun diğer bacağını GND'ye bağla.",
        hint: 'Eksi (−) güç hattı zaten GND\'ye bağlı; oraya kısa bir kablo yeter.',
        done: (c) => {
          const b = first(c, 'button');
          if (!b) return false;
          const g5a = joined(c, [esp(c), 'G5'], [b.id, '1a']);
          const g5b = joined(c, [esp(c), 'G5'], [b.id, '2a']);
          return g5a !== g5b && toGnd(c, [b.id, g5a ? '2a' : '1a']);
        },
      },
      {
        text: 'Çalıştır ve butonun kırmızı başlığına bas.',
        hint: 'LED yanar, seri monitörde "Basıldı" yazar.',
        done: (c) => c.running && c.serial.includes('Basıldı'),
      },
    ],
  },
  {
    id: 'analog',
    title: '4. Analog oku: potansiyometre',
    outro: 'Analog bir değeri okudun. "Grafik" sekmesine geçip düğmeyi çevirirsen değerin nasıl değiştiğini çizgi olarak görürsün.',
    circuit: { parts: [board()], wires: [] },
    ...ANALOG,
    steps: [
      {
        text: 'Bir potansiyometre ekle ve kartın yanına koy.',
        done: (c) => !!first(c, 'pot'),
      },
      {
        text: "Potansiyometrenin orta ucunu karttaki 7 numaralı pine bağla.",
        hint: 'GPIO 1-10 analog okumaya en uygun pinler (ADC1). Orta uç, düğmeyle değişen gerilimi verir.',
        done: (c) => {
          const p = first(c, 'pot');
          return !!p && joined(c, [esp(c), 'G7'], [p.id, 'W']);
        },
      },
      {
        text: "Yan uçlardan birini 3V3'e, diğerini GND'ye bağla.",
        hint: "5V'a bağlama: GPIO pinleri en fazla 3.3 V kaldırır.",
        done: (c) => {
          const p = first(c, 'pot');
          if (!p) return false;
          const v = (pin: string) => (toGnd(c, [p.id, pin]) ? 'g' : joined(c, [esp(c), '3V3a'], [p.id, pin]) ? 'v' : '');
          return [v('A'), v('B')].sort().join('') === 'gv';
        },
      },
      {
        text: 'Çalıştır ve düğmeyi bir uçtan diğerine çevir.',
        hint: 'Seri monitörde değer 0 ile 4095 arasında değişir.',
        done: (c) => {
          const mv = c.solved.gpio[7]?.mv ?? 0;
          c.memo.lo = Math.min(c.memo.lo ?? mv, mv);
          c.memo.hi = Math.max(c.memo.hi ?? mv, mv);
          return c.running && c.memo.hi - c.memo.lo > 2000;
        },
      },
    ],
  },
];

/** Is the part sitting over the breadboard? (a position check; the wiring steps verify the actual nets) */
function onBreadboard(c: LessonCtx, pin: [string, string]): boolean {
  const bb = first(c, 'breadboard');
  const part = c.circuit.parts.find((p) => p.id === pin[0]);
  if (!bb || !part) return false;
  // breadboard holes sit on a 12 px grid starting at the board's origin
  const dx = part.x - bb.x;
  const dy = part.y - bb.y;
  return dx >= -12 * 4 && dx <= 12 * 33 && dy >= -12 * 4 && dy <= 12 * 21;
}

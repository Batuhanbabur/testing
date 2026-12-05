// Everything needed to rebuild a simulated circuit on a real board:
// wiring list, parts list, and what the code needs on real hardware.
import { PARTS } from './circuit/library';
import type { Circuit, Part } from './circuit/model';
import { fmtOhm } from './circuit/parts';
import { PIN_NOTES } from './circuit/pins';
import { nets } from './circuit/solver';
import type { Lang } from './sim/shared';

const LED_NAMES: Record<string, string> = { red: 'kırmızı', green: 'yeşil', yellow: 'sarı', blue: 'mavi', white: 'beyaz' };

function detail(p: Part): string {
  if (p.type === 'resistor') return fmtOhm(Number(p.props.ohms));
  if (p.type === 'led' || p.type === 'bargraph') return LED_NAMES[p.props.color] ?? '';
  return '';
}

/** "LED 1", "Direnç 2 (220 Ω)" ... numbered per type in placement order. */
function partNames(c: Circuit): Map<string, string> {
  const count = new Map<string, number>();
  const total = new Map<string, number>();
  for (const p of c.parts) total.set(p.type, (total.get(p.type) ?? 0) + 1);
  const names = new Map<string, string>();
  for (const p of c.parts) {
    const n = (count.get(p.type) ?? 0) + 1;
    count.set(p.type, n);
    const d = detail(p);
    const label = p.type === 'esp32s3' ? 'ESP32-S3' : PARTS[p.type].label;
    names.set(p.id, `${label}${total.get(p.type)! > 1 ? ` ${n}` : ''}${d ? ` (${d})` : ''}`);
  }
  return names;
}

const boardPin = (id: string) =>
  id.startsWith('GND') ? 'GND' : id.startsWith('3V3') ? '3V3' : id === '5V' ? '5V' : id === 'RST' ? 'RST' : `GPIO ${id.slice(1)}`;

export function wiringRows(c: Circuit, version: number): { net: string; ends: string[]; gpio: number | null }[] {
  const names = partNames(c);
  const byId = new Map(c.parts.map((p) => [p.id, p]));
  const rows: { net: string; ends: string[]; gpio: number | null; order: number }[] = [];
  let anon = 0;
  for (const net of nets(c, version)) {
    const board = new Set<string>();
    const ends: string[] = [];
    const owners = new Set<string>();
    for (const [pid, pin] of net) {
      const part = byId.get(pid);
      if (!part || part.type === 'breadboard') continue;
      if (part.type === 'esp32s3') {
        board.add(boardPin(pin));
        continue;
      }
      owners.add(pid);
      const def = PARTS[part.type].pins.find((q) => q.id === pin);
      ends.push(`${names.get(pid)} → ${def?.name ?? pin}`);
    }
    if (!ends.length) continue;
    // a part's own internally joined legs are not a connection
    if (!board.size && owners.size < 2) continue;
    const label = [...board];
    const gpio = label.length === 1 && label[0].startsWith('GPIO') ? Number(label[0].slice(5)) : null;
    const order = !board.size ? 900 + anon : label[0] === '3V3' ? 0 : label[0] === '5V' ? 1 : label[0] === 'GND' ? 2 : 10 + (gpio ?? 0);
    rows.push({ net: board.size ? label.join(' + ') : `Ara bağlantı ${++anon}`, ends: [...new Set(ends)].sort(), gpio, order });
  }
  return rows.sort((a, b) => a.order - b.order);
}

const LIBS: [RegExp, string][] = [
  [/ESP32Servo\.h|\bServo\b/, 'ESP32Servo'],
  [/DHT\.h|\bDHT\b/, 'DHT sensor library (Adafruit) ve Adafruit Unified Sensor'],
  [/Adafruit_NeoPixel/, 'Adafruit NeoPixel'],
  [/Adafruit_SSD1306/, 'Adafruit SSD1306 ve Adafruit GFX Library'],
  [/LiquidCrystal_I2C/, 'LiquidCrystal I2C (Frank de Brabander)'],
];

function codeNotes(lang: Lang, code: string, c: Circuit): string[] {
  const out: string[] = [];
  if (lang === 'arduino') {
    out.push("Arduino IDE'de kart olarak **ESP32S3 Dev Module** seç (esp32 kart paketi 3.x).");
    const libs = LIBS.filter(([re]) => re.test(code)).map(([, name]) => name);
    if (libs.length) out.push(`Kütüphane Yöneticisi'nden şunları kur: ${libs.join('; ')}.`);
    if (/rgbLedWrite/.test(code)) out.push('`rgbLedWrite` esp32 kart paketi 3.x ile gelir; 2.x kullanıyorsan `neopixelWrite` yaz.');
    if (/Serial\./.test(code)) out.push("Seri çıktıyı görmek için kartı **UART** yazan porttan bağla ve Seri Monitör hızını kodla aynı yap.");
  } else {
    out.push("Karta ESP32-S3 için MicroPython yazılımını yükle, kodu `main.py` adıyla karta kopyala (Thonny ya da `mpremote`).");
    if (/\bssd1306\b/.test(code)) out.push('`ssd1306` modülü kartta hazır gelmez: `mpremote mip install ssd1306` ile kur.');
    if (/\bi2c_lcd\b/.test(code)) out.push("`i2c_lcd` modülü kartta hazır gelmez: dhylands'ın `i2c_lcd.py` ve `lcd_api.py` dosyalarını karta kopyala.");
  }
  const has = (t: string) => c.parts.some((p) => p.type === t);
  if (has('hcsr04')) out.push("HC-SR04'ün ECHO ucu 5 V verir; GPIO'ya bağlamadan önce gerilim bölücüyle (ör. 1 kΩ + 2 kΩ) 3.3 V'a düşür.");
  if (has('lcd1602')) out.push("5 V ile beslenen I2C LCD'nin SDA/SCL hatları 5 V'a çekilidir; seviye dönüştürücü kullan ya da modülü 3.3 V ile dene.");
  if (has('motor') || has('relay')) out.push('Motor ve röle bobinine ters paralel bir diyot (ör. 1N4007) tak; simülatörde yok ama gerçekte MOSFET’i ve kartı korur.');
  if (has('neoring') || has('neostrip')) out.push("NeoPixel'ler tam parlaklıkta piksel başına 60 mA'e kadar çeker; çok piksel için ayrı 5 V kaynak kullan.");
  if (has('servo')) out.push("Servo hareket ederken kartı resetleyebilir; sorun olursa servoyu ayrı 5 V kaynaktan besle (GND'ler ortak).");
  return out;
}

export function exportMarkdown(c: Circuit, version: number, lang: Lang, code: string): string {
  const names = partNames(c);
  const rows = wiringRows(c, version);
  const lines: string[] = ['# ESP32-S3 devresi', '', '## Bağlantılar', ''];
  if (!rows.length) lines.push('Henüz bağlantı yok.');
  else {
    lines.push('| Kart pini | Bağlı uçlar |', '|---|---|');
    for (const r of rows) lines.push(`| ${r.net} | ${r.ends.join('<br>')} |`);
  }
  const notes = rows.filter((r) => r.gpio !== null && PIN_NOTES[r.gpio]).map((r) => `- GPIO ${r.gpio}: ${PIN_NOTES[r.gpio!].text}.`);
  if (notes.length) lines.push('', '### Pin uyarıları', '', ...notes);

  lines.push('', '## Malzeme listesi', '');
  const bom = new Map<string, number>();
  for (const p of c.parts) {
    const key = names.get(p.id)!.replace(/ \d+(?= \(|$)/, '');
    bom.set(key, (bom.get(key) ?? 0) + 1);
  }
  for (const [name, n] of bom) lines.push(`- ${n} × ${name}`);
  if (c.wires.length) lines.push(`- ${c.wires.length} × jumper kablo`);

  lines.push('', '## Gerçek kartta dikkat', '', ...codeNotes(lang, code, c).map((n) => `- ${n}`));
  lines.push('', `## Kod (${lang === 'arduino' ? 'Arduino C++' : 'MicroPython'})`, '', '```' + (lang === 'arduino' ? 'cpp' : 'python'), code.trimEnd(), '```', '');
  return lines.join('\n');
}

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

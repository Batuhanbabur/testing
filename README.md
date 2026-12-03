# ESP32-S3 Tezgâhı

Tarayıcıda çalışan bir ESP32-S3 devre simülatörü. Parçaları tezgâha koyup
sürüklersin, breadboard'a takar ya da pinden pine kablo çekersin, kodu yazıp
çalıştırırsın. Kod **Arduino C++** ya da **MicroPython** ile yazılabilir.

![Ekran görüntüsü](docs/ekran.png)

Simüle edilen kart: **ESP32-S3-DevKitC-1** (3.3 V mantık, 12 bit ADC GPIO 1-20,
kart üstü RGB LED GPIO 48).

## Çalıştırma

```bash
npm install
npm run dev
```

Sonra terminalde yazan adresi aç. Diğer komutlar: `npm test` (birim testleri),
`npm run build` (`dist/` klasörüne üretim derlemesi), `npm run preview`.

Kod, arayüzü dondurmadan `delay()` / `time.sleep()` ile bekleyebilsin diye ayrı
bir işçide (Web Worker) koşar ve pin durumunu `SharedArrayBuffer` ile paylaşır.
Bunun için sayfanın şu iki başlıkla sunulması gerekir:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

`npm run dev` ve `npm run preview` bunları kendisi ekler; Vercel için
`vercel.json` içinde tanımlı. Başka bir sunucuda elle eklemen gerekir.

## Kullanım

- **Parça ekle:** soldaki listeden tıkla, tezgâhta sürükle. `R` döndürür, `Del` siler.
- **Kablo çek:** bir pine tıkla, sonra diğer pine tıkla (ya da pinden pine sürükle). `Esc` vazgeçer.
- **Tak:** bir parçanın bacağını breadboard deliğine ya da başka bir pinin üstüne bırak.
  Aynı noktadaki pinler bağlı sayılır; yeşil halka bağlantıyı gösterir.
  Breadboard'u taşıyınca üstüne takılı parçalar da onunla gelir.
- **Etkileşim:** butona bas, potansiyometreyi çevir, anahtara tıkla; LDR'nin ışığı seçince çıkan panelden ayarlanır.
- Boş alanı sürükleyerek kaydır, fare tekerleğiyle yakınlaş.
- Devre ve kod tarayıcıda (localStorage) saklanır.

## Neyi simüle ediyor, neyi etmiyor

Bu bir **davranış simülatörü**: gerçek ESP32 makine kodu çalıştırmaz.

| | Nasıl çalışıyor |
|---|---|
| Arduino C++ | Kod, tarayıcıda JavaScript'e çevrilir. Desteklenen: değişkenler, diziler, fonksiyonlar, `if/for/while/switch`, `enum`, `#define` sabitleri, `String`, `Serial`, `pinMode/digitalWrite/digitalRead`, `analogRead/analogWrite`, `ledc*`, `tone`, `millis`, `delay`, `map`, `Servo` (ESP32Servo), `rgbLedWrite`. Desteklenmeyen: işaretçiler, `struct`/`class`, kesmeler, harici kütüphaneler. |
| MicroPython | Gerçek MicroPython yorumlayıcısı (WebAssembly) çalışır. `machine.Pin`, `PWM`, `ADC`, `neopixel` (kart üstü LED) ve `time` sanal karta bağlıdır. `I2C`, `SPI`, `UART`, `Timer`, `Pin.irq` henüz yok. |
| Devre | Dirençler, LED'ler, gerilim bölücüler ve PWM gerçek değerleriyle çözülür (LED akımı, ADC gerilimi). Kısa devre, dirençsiz LED, 3.3 V üstü GPIO girişi ve boşta okunan pin için uyarı verir. Kondansatör/bobin gibi zamana bağlı elemanlar yok. |

Zamanlama gerçek saate göredir, ama devre ekran yenilemesiyle (saniyede ~60 kez)
çözülür; mikrosaniye hassasiyeti gerektiren işler (ör. yazılımla üretilen
protokoller) doğru sonuç vermez.

## Kod yapısı

```
src/sim/arduino/   Arduino C++ -> JS çevirici ve Arduino API'si
src/sim/micropython/  machine / neopixel / time modülleri
src/sim/           işçi, paylaşılan bellek düzeni, çalıştırıcı
src/circuit/       parça kütüphanesi, devre modeli, çözücü
src/ui/            tezgâh (SVG editör), kod editörü, ses
src/examples.ts    hazır devreler
tests/             çevirici ve çözücü testleri
```

Yeni parça eklemek için `src/circuit/parts.ts` içine bir tanım yazmak yeterli:
pinler, çizim, elektriksel model (`elements`) ve canlı görünüm (`update`).

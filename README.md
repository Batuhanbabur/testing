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
- **Etkileşim:** butona bas, potansiyometreyi çevir, joystick çubuğunu sürükle, anahtara ya da PIR kubbesine tıkla.
  Sensör değerleri (sıcaklık, nem, mesafe, ışık) parçayı seçince çıkan panelden ayarlanır.
- **Görünüm:** araç çubuğundaki *Kuşbakışı* düğmesi (ya da `V`) izometrik görünümle tam tepeden görünüm arasında geçer.
  Tepeden bakınca pin etiketleri ve breadboard delikleri daha rahat okunur.
- Boş alanı sürükleyerek kaydır, fare tekerleğiyle yakınlaş. Dokunmatik ekranda iki parmakla kaydırıp yakınlaştır; kablo için önce bir pine, sonra diğerine dokun.
- Devre ve kod tarayıcıda (localStorage) saklanır.

## Dersler

Örnekler listesinin başında dört kısa ders var (karta merhaba, ilk LED devresi, buton okuma, potansiyometre ile analog okuma). Her adım canlı devreye bakarak kendini kontrol eder; doğru bağlantıyı kurunca ya da kod beklenen şeyi yapınca sıradaki adıma geçer. İlk kez açan kişi birinci dersle başlar.

## Wi-Fi ve internet

- Wi-Fi **simüle edilir**: her ağ adı ve şifre kabul edilir, bağlantı bir saniye kadar sonra kurulur, kart `192.168.1.42` adresini alır.
- HTTP istekleri **gerçektir** ama tarayıcı üzerinden gider. Bu yüzden yalnızca tarayıcıdan gelen isteklere izin veren (CORS) `https://` adresleri çalışır; çoğu açık JSON servisi böyledir. Gerçek kartta bu kısıt yoktur.
- Kod bir web sunucusu açarsa sayfası **Web** sekmesinde görünür; sayfadaki bağlantılar ve formlar karta gider.
- Wi-Fi açıkken ADC2 pinlerinden (GPIO 11-20) analog okuma gerçek kartta olduğu gibi 0 döner.
- Saat bilgisayarının saatidir; `configTime` / `getLocalTime` ve `ntptime` yalnızca Wi-Fi bağlıyken çalışır.

| | Arduino C++ | MicroPython |
|---|---|---|
| Bağlantı | `WiFi.begin`, `WiFi.status`, `WiFi.localIP` | `network.WLAN` |
| İstek | `HTTPClient` (`GET`, `POST`, `getString`) | `urequests` / `requests` |
| Sunucu | `WebServer` (`on`, `send`, `arg`, `handleClient`) | `socket` (`bind`, `listen`, `accept`, `recv`, `send`) |
| Saat | `configTime`, `getLocalTime`, `struct tm` | `time.localtime`, `ntptime` |

## Hata ayıklama ve gerçek karta taşıma

- **Pin uyarıları:** ESP32-S3'e özgü riskli pinlere (açılış pinleri 0, 3, 45, 46; USB hatları 19-20; bazı modüllerde belleğe bağlı 35-37; seri port 43-44) bir şey bağlayınca ya da kodda kullanınca sarı bir notla nedenini söyler. Wi-Fi açıkken çalışmayan ADC2 pinlerinden (11-20) analog okuma yapınca da uyarır.
- **Ölçüm:** bir pinin üstüne gelince o noktadaki gerilimi (PWM varsa frekans ve doluluk oranını) gösterir. Bir parçayı seçince uçlarındaki gerilim, akım ve güç panelde canlı görünür.
- **Pinler sekmesi:** kodun ve devrenin kullandığı GPIO'ları, modlarını ve anlık değerlerini listeler.
- **Grafik sekmesi:** seri çıktıdaki sayıları çizer (`ad: değer` biçimi seriyi adlandırır).
- **Dışa aktar:** kodu `.ino` / `main.py` olarak indirir; bağlantı tablosu, malzeme listesi, kurulacak kütüphaneler ve gerçek kartta dikkat edilecek noktaları (ör. HC-SR04 için gerilim bölücü) içeren bir Markdown dosyası üretir.
- **Paylaş:** devreyi ve kodu adresin içine sıkıştırılmış olarak koyan bir bağlantı kopyalar; hiçbir şey sunucuya yüklenmez. Bağlantıyı açan kişinin önceki çalışması yedeklenir ve kod, Çalıştır'a basılana kadar çalışmaz.

## Parçalar

| Grup | Parçalar |
|---|---|
| Temel | breadboard, direnç, LED, RGB LED |
| Giriş | buton, sürgülü anahtar, potansiyometre, joystick |
| Sensör | LDR, NTC termistör, TMP36, DHT22, HC-SR04, PIR, toprak nem sensörü |
| Ekran ve ışık | OLED (SSD1306), LCD 16×2 (I2C), 7 segment, 10'lu LED çubuk, NeoPixel halka ve şerit |
| Hareket ve ses | servo, DC motor, N-MOSFET, röle modülü, buzzer |

Modüller için kod tarafında şunlar var:

| Parça | Arduino C++ | MicroPython |
|---|---|---|
| DHT22 | `DHT` (`readTemperature`, `readHumidity`) | `dht.DHT22` |
| HC-SR04 | `pulseIn` | `machine.time_pulse_us` |
| NeoPixel | `Adafruit_NeoPixel` | `neopixel.NeoPixel` |
| OLED | `Adafruit_SSD1306` (metin, çizgi, dikdörtgen, daire) | `ssd1306.SSD1306_I2C` + `machine.I2C` |
| LCD 16×2 | `LiquidCrystal_I2C` | `i2c_lcd.I2cLcd` |
| Servo | `Servo` (ESP32Servo) | `machine.PWM` (50 Hz) |

I2C için varsayılan pinler SDA = GPIO 8, SCL = GPIO 9.

## Neyi simüle ediyor, neyi etmiyor

Bu bir **davranış simülatörü**: gerçek ESP32 makine kodu çalıştırmaz.

| | Nasıl çalışıyor |
|---|---|
| Arduino C++ | Kod, tarayıcıda JavaScript'e çevrilir. Desteklenen: değişkenler, diziler, fonksiyonlar, `struct` ve `typedef struct`, `if/for/while/switch`, `enum`, `#define` sabitleri, `String`, `sprintf`, `Serial`, pin fonksiyonları, `analogRead/analogWrite`, `ledc*`, `tone`, `millis`, `attachInterrupt` ve yukarıdaki kütüphane sınıfları. Desteklenmeyen: genel işaretçiler, `class` tanımı, donanım zamanlayıcıları (`hw_timer_t`), listede olmayan kütüphaneler (ör. ArduinoJson). |
| MicroPython | Gerçek MicroPython yorumlayıcısı (WebAssembly) çalışır. `machine.Pin` (`irq` dahil), `PWM`, `ADC`, `I2C`, `Timer`, `neopixel`, `dht`, `ssd1306`, `i2c_lcd`, `network`, `urequests`, `socket` (yalnızca sunucu) ve `time` sanal karta bağlıdır. `SPI`, `UART`, `asyncio` ile donanım, Bluetooth yok. |
| Kesmeler ve zamanlayıcılar | Gerçek kesme değil: giriş pinleri saniyede ~60 kez denetlenir, o yüzden çok kısa darbeler kaçar. MicroPython'da kesme ve `Timer` yalnızca program `time.sleep*` ile beklerken çalışır. |
| Devre | Dirençler, LED'ler, gerilim bölücüler, MOSFET anahtarlama ve PWM gerçek değerleriyle çözülür (LED akımı, ADC gerilimi). Kısa devre, dirençsiz LED, 3.3 V üstü GPIO girişi ve boşta okunan pin için uyarı verir. Kondansatör/bobin gibi zamana bağlı elemanlar yok. |
| Sensörler ve ekranlar | Protokol düzeyinde değil, davranış düzeyinde: DHT22 ya da HC-SR04 doğru pine bağlı ve beslenmişse kütüphane çağrısı ayarlanan değeri döndürür. OLED'de Arduino tarafı 5×7 yazı tipini kullanır; `Adafruit_GFX`'in tamamı yok. Bir I2C hattında aynı türden tek ekran desteklenir. |

Zamanlama gerçek saate göredir, ama devre ekran yenilemesiyle (saniyede ~60 kez)
çözülür; mikrosaniye hassasiyeti gerektiren işler (ör. yazılımla üretilen
protokoller) doğru sonuç vermez.

## Kod yapısı

```
src/sim/arduino/      Arduino C++ -> JS çevirici, Arduino API'si ve kütüphane sınıfları
src/sim/micropython/  machine / neopixel / dht / ssd1306 / i2c_lcd modülleri
src/sim/              işçi, paylaşılan bellek düzeni, ekran modelleri, çalıştırıcı
src/circuit/iso.ts    izometrik çizim araçları (kutu, silindir, yüzey)
src/circuit/parts.ts  kart, breadboard ve temel parçalar
src/circuit/modules.ts  sensör, ekran ve motor modülleri
src/circuit/solver.ts devre çözücü
src/ui/               tezgâh (SVG editör), kod editörü, ses
src/examples.ts       hazır devreler
tests/                çevirici ve çözücü testleri
```

Yeni parça eklemek için `src/circuit/modules.ts` içine bir tanım yazıp
`src/circuit/library.ts` içindeki listeye eklemek yeterli: pinler, izometrik çizim
(`svg`), elektriksel model (`elements`) ve canlı görünüm (`update`).

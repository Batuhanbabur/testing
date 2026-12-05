// What a beginner needs to know about individual ESP32-S3 GPIOs before wiring to them.
// Sources: ESP32-S3 datasheet (strapping pins), ESP32-S3-DevKitC-1 user guide.

export interface PinNote {
  /** short tag shown in the pin tooltip */
  tag: string;
  /** full sentence shown when the pin is actually used */
  text: string;
}

const flash: PinNote = {
  tag: 'modül belleğine bağlı olabilir',
  text: "8 MB PSRAM'li modüllerde (N8R8, N16R8) bu pin dahili belleğe bağlıdır; kullanırsan kart çökebilir. Başka pin seç",
};
const usb: PinNote = {
  tag: 'USB veri hattı',
  text: "kartın USB portunun veri hattı. Başka işte kullanırsan o porttan program yükleme ve USB seri çalışmaz",
};

export const PIN_NOTES: Record<number, PinNote> = {
  0: {
    tag: 'açılış pini (BOOT düğmesi)',
    text: "açılış pini ve BOOT düğmesine bağlı. Kart açılırken LOW'da olursa program çalışmaz, yükleme moduna girer. Buton ya da sensör için başka pin seç",
  },
  3: {
    tag: 'açılış pini',
    text: 'açılış pini (JTAG kaynağını seçer). Çoğu devrede sorun çıkarmaz ama açılışta dışarıdan sürülmemeli',
  },
  45: {
    tag: 'açılış pini',
    text: "açılış pini (bellek gerilimini seçer). Açılışta HIGH'a çekilirse kart açılmayabilir. Başka pin seç",
  },
  46: {
    tag: 'açılış pini',
    text: "açılış pini. Açılışta HIGH'a çekilirse kart yükleme moduna giremez. Çıkış olarak kullanılabilir, pull-up'lı giriş için başka pin seç",
  },
  19: usb,
  20: usb,
  35: flash,
  36: flash,
  37: flash,
  43: {
    tag: 'seri port TX',
    text: "UART portunun TX hattı. Buraya bir şey bağlarsan o porttaki seri monitör çıktısı bozulur",
  },
  44: {
    tag: 'seri port RX',
    text: "UART portunun RX hattı. Buraya bir şey bağlarsan o porttan program yükleme ve seri giriş bozulabilir",
  },
  48: {
    tag: 'kart üstü RGB LED',
    text: "kart üstündeki RGB LED'e bağlı (DevKitC-1 v1.1'de bu LED GPIO 38'dedir). Başka iş için kullanırsan LED rastgele yanar",
  },
};

/** ADC2 channels: analogRead on these stops working while Wi-Fi is on. */
export const isAdc2 = (gpio: number) => gpio >= 11 && gpio <= 20;
export const isAdc = (gpio: number) => gpio >= 1 && gpio <= 20;

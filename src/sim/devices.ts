// Worker-side models of the display modules, shared by both languages:
// a monochrome framebuffer with the classic 5x7 font, and a character LCD.
import type { HW } from './hw';

// Classic 5x7 ASCII font, 0x20..0x7E, five column bytes per glyph (bit 0 = top row).
const FONT = (
  '0000000000 00005F0000 0007000700 147F147F14 242A7F2A12 2313086462 3649552250 0005030000 001C224100 0041221C00 ' +
  '14083E0814 08083E0808 0050300000 0808080808 0060600000 2010080402 3E5149453E 00427F4000 4261514946 2141454B31 ' +
  '1814127F10 2745454539 3C4A494930 0171090503 3649494936 064949291E 0036360000 0056360000 0814224100 1414141414 ' +
  '0041221408 0201510906 324979413E 7E1111117E 7F49494936 3E41414122 7F4141221C 7F49494941 7F09090901 3E4149497A ' +
  '7F0808087F 00417F4100 2040413F01 7F08142241 7F40404040 7F020C027F 7F0408107F 3E4141413E 7F09090906 3E4151215E ' +
  '7F09192946 4649494931 01017F0101 3F4040403F 1F2040201F 3F4038403F 6314081463 0708700807 6151494543 007F414100 ' +
  '0204081020 0041417F00 0402010204 4040404040 0001020400 2054545478 7F48444438 3844444420 384444487F 3854545418 ' +
  '087E090102 0C5252523E 7F08040478 00447D4000 2040443D00 7F10284400 00417F4000 7C04180478 7C08040478 3844444438 ' +
  '7C14141408 081414187C 7C08040408 4854545420 043F444020 3C4040207C 1C2040201C 3C4030403C 4428102844 0C5050503C ' +
  '4464544C44 0008364100 00007F0000 0041360800 1008081008'
)
  .split(' ')
  .map((g) => [0, 2, 4, 6, 8].map((i) => parseInt(g.slice(i, i + 2), 16)));

export const glyph = (ch: string): number[] => {
  const code = ch.charCodeAt(0);
  return FONT[code - 32] ?? FONT[31]; // '?' for anything outside ASCII
};

/** 1-bit framebuffer in SSD1306 page layout: byte = page * width + x, bit 0 = top pixel. */
export class Gfx {
  fb: Uint8Array;
  cx = 0;
  cy = 0;
  size = 1;
  fg = 1;
  bg = -1; // -1 = transparent
  wrap = true;

  constructor(public w = 128, public h = 64) {
    this.fb = new Uint8Array((w * h) / 8);
  }

  clear() {
    this.fb.fill(0);
  }

  pixel(x: number, y: number, c = 1) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y >> 3) * this.w + x;
    const bit = 1 << (y & 7);
    if (c === 2) this.fb[i] ^= bit;
    else if (c) this.fb[i] |= bit;
    else this.fb[i] &= ~bit;
  }

  get(x: number, y: number) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return 0;
    return (this.fb[(y >> 3) * this.w + x] >> (y & 7)) & 1;
  }

  line(x0: number, y0: number, x1: number, y1: number, c = 1) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let n = 0; n < 2000; n++) {
      this.pixel(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  fillRect(x: number, y: number, w: number, h: number, c = 1) {
    for (let j = Math.max(0, y); j < Math.min(this.h, y + h); j++)
      for (let i = Math.max(0, x); i < Math.min(this.w, x + w); i++) this.pixel(i, j, c);
  }

  rect(x: number, y: number, w: number, h: number, c = 1) {
    this.fillRect(x, y, w, 1, c);
    this.fillRect(x, y + h - 1, w, 1, c);
    this.fillRect(x, y, 1, h, c);
    this.fillRect(x + w - 1, y, 1, h, c);
  }

  circle(cx: number, cy: number, r: number, c = 1, fill = false) {
    for (let y = -r; y <= r; y++) {
      const span = Math.round(Math.sqrt(r * r - y * y));
      if (fill) this.fillRect(cx - span, cy + y, span * 2 + 1, 1, c);
      else {
        const inner = Math.abs(y) === r ? -1 : Math.round(Math.sqrt(r * r - (Math.abs(y) + 1) ** 2));
        for (let x = Math.max(inner + 1, 0); x <= span; x++) {
          this.pixel(cx + x, cy + y, c);
          this.pixel(cx - x, cy + y, c);
        }
        this.pixel(cx + span, cy + y, c);
        this.pixel(cx - span, cy + y, c);
      }
    }
  }

  char(x: number, y: number, ch: string, c = this.fg, bg = this.bg, s = this.size) {
    const g = glyph(ch);
    for (let col = 0; col < 6; col++) {
      const bits = col < 5 ? g[col] : 0;
      for (let row = 0; row < 8; row++) {
        const on = (bits >> row) & 1;
        if (on) this.fillRect(x + col * s, y + row * s, s, s, c);
        else if (bg >= 0) this.fillRect(x + col * s, y + row * s, s, s, bg);
      }
    }
  }

  write(text: string) {
    for (const ch of text) {
      if (ch === '\n') {
        this.cx = 0;
        this.cy += 8 * this.size;
      } else if (ch !== '\r') {
        if (this.wrap && this.cx + 6 * this.size > this.w) {
          this.cx = 0;
          this.cy += 8 * this.size;
        }
        this.char(this.cx, this.cy, ch);
        this.cx += 6 * this.size;
      }
    }
  }
}

/** HD44780-style character display behind an I2C backpack. */
export class CharLcd {
  rows: string[];
  col = 0;
  row = 0;
  bl = false;

  constructor(public cols = 16, public lines = 2) {
    this.rows = Array.from({ length: lines }, () => ' '.repeat(cols));
  }

  clear() {
    this.rows = this.rows.map(() => ' '.repeat(this.cols));
    this.col = this.row = 0;
  }

  setCursor(col: number, row: number) {
    this.col = Math.max(0, Math.min(this.cols - 1, col | 0));
    this.row = Math.max(0, Math.min(this.lines - 1, row | 0));
  }

  write(text: string) {
    for (const ch of text) {
      if (ch === '\n') {
        this.row = (this.row + 1) % this.lines;
        this.col = 0;
        continue;
      }
      if (this.col >= this.cols) continue; // a real HD44780 writes off-screen here
      const r = this.rows[this.row];
      this.rows[this.row] = r.slice(0, this.col) + (ch.charCodeAt(0) < 127 ? ch : '?') + r.slice(this.col + 1);
      this.col++;
    }
  }

  send(hw: HW, sda: number, scl: number) {
    hw.send(`lcd:${sda}`, { rows: this.rows, bl: this.bl, scl });
  }
}

/** Decodes the byte stream a real SSD1306 driver sends over I2C. */
export class Ssd1306Wire {
  fb = new Uint8Array(1024);
  private ptr = 0;

  /** One I2C write transaction (first byte is the control byte). Returns true if pixels changed. */
  transaction(bytes: number[]): boolean {
    if (!bytes.length) return false;
    if (bytes[0] === 0x40) {
      for (let i = 1; i < bytes.length; i++) this.fb[this.ptr++ % 1024] = bytes[i];
      return true;
    }
    // commands: a column/page address setup precedes every full refresh
    if (bytes.includes(0x21) || bytes.includes(0x22)) this.ptr = 0;
    return false;
  }
}

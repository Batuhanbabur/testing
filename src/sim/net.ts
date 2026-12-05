// Simulated Wi-Fi. "Connecting" always succeeds after a moment; HTTP requests
// are real ones made by the browser, so they only reach servers that allow
// cross-origin requests (most public JSON APIs do).
import type { HW } from './hw';
import { BOARD_IP, WEB_BASE, WEB_LEN, WIFI } from './shared';

export interface HttpResult {
  code: number;
  body: string;
}

export class Net {
  ssid = '';
  private connectAt = 0;

  constructor(private hw: HW) {}

  begin(ssid: string) {
    this.ssid = String(ssid ?? '');
    this.connectAt = this.hw.now() + 1200;
    Atomics.store(this.hw.mem, WIFI, 2);
  }

  disconnect() {
    this.connectAt = 0;
    Atomics.store(this.hw.mem, WIFI, 0);
  }

  connected(): boolean {
    this.hw.alive();
    if (!this.connectAt || this.hw.now() < this.connectAt) return false;
    if (Atomics.load(this.hw.mem, WIFI) !== 1) Atomics.store(this.hw.mem, WIFI, 1);
    return true;
  }

  ip() {
    return this.connected() ? BOARD_IP : '0.0.0.0';
  }

  /** Blocking HTTP request. Negative codes mirror HTTPClient's connection errors. */
  request(method: string, url: string, body?: string, headers: [string, string][] = []): HttpResult {
    this.hw.flush();
    if (!this.connected()) return this.fail('Wi-Fi bağlı değil: önce WiFi.begin() ile bağlan ve bağlanmasını bekle');
    if (typeof XMLHttpRequest === 'undefined') return { code: -1, body: '' };
    if (/^http:\/\//i.test(url) && self.location?.protocol === 'https:')
      return this.fail(`Tarayıcı şifresiz (http://) adrese izin vermiyor: ${url} yerine https:// dene`);
    try {
      const x = new XMLHttpRequest();
      x.open(method, url, false);
      for (const [k, v] of headers) {
        try {
          x.setRequestHeader(k, v);
        } catch {
          /* the browser refuses some headers (User-Agent, Host, ...) */
        }
      }
      x.send(body ?? null);
      return { code: x.status, body: x.responseText };
    } catch {
      return this.fail(`İstek gönderilemedi: ${url}. Adres yanlış olabilir ya da sunucu tarayıcıdan gelen isteklere izin vermiyor (CORS); gerçek kartta bu kısıt yoktur`);
    }
  }

  private fail(message: string): HttpResult {
    this.hw.send('net', { message });
    return { code: -1, body: '' };
  }

  /** A request the user made to the sketch's web server from the Web tab, e.g. "GET /led?durum=1". */
  pollRequest(): { method: string; path: string; args: Map<string, string> } | null {
    this.hw.alive();
    const mem = this.hw.mem;
    const len = Atomics.load(mem, WEB_LEN);
    if (len <= 0) return null;
    let line = '';
    for (let i = 0; i < len; i++) line += String.fromCharCode(Atomics.load(mem, WEB_BASE + i));
    Atomics.store(mem, WEB_LEN, 0);
    const sp = line.indexOf(' ');
    const method = line.slice(0, sp);
    const [path, query = ''] = line.slice(sp + 1).split('?');
    const args = new Map<string, string>();
    for (const [k, v] of new URLSearchParams(query)) args.set(k, v);
    return { method, path: path || '/', args };
  }

  respond(path: string, code: number, type: string, body: string) {
    this.hw.send('web', { path, code, type, body });
  }
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export interface Tm {
  tm_sec: number; tm_min: number; tm_hour: number; tm_mday: number; tm_mon: number;
  tm_year: number; tm_wday: number; tm_yday: number; tm_isdst: number;
}

export function fillTm(t: Tm, offsetSeconds: number) {
  const d = new Date(Date.now() + offsetSeconds * 1000);
  t.tm_sec = d.getUTCSeconds();
  t.tm_min = d.getUTCMinutes();
  t.tm_hour = d.getUTCHours();
  t.tm_mday = d.getUTCDate();
  t.tm_mon = d.getUTCMonth();
  t.tm_year = d.getUTCFullYear() - 1900;
  t.tm_wday = d.getUTCDay();
  t.tm_yday = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000);
}

export function strftime(fmt: string, t: Tm): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return fmt.replace(/%([a-zA-Z%])/g, (_m, c: string) => {
    switch (c) {
      case 'H': return p(t.tm_hour);
      case 'I': return p(t.tm_hour % 12 || 12);
      case 'M': return p(t.tm_min);
      case 'S': return p(t.tm_sec);
      case 'd': return p(t.tm_mday);
      case 'e': return String(t.tm_mday).padStart(2);
      case 'm': return p(t.tm_mon + 1);
      case 'Y': return String(t.tm_year + 1900);
      case 'y': return p(t.tm_year % 100);
      case 'A': return DAYS[t.tm_wday] ?? '';
      case 'a': return (DAYS[t.tm_wday] ?? '').slice(0, 3);
      case 'B': return MONTHS[t.tm_mon] ?? '';
      case 'b': return (MONTHS[t.tm_mon] ?? '').slice(0, 3);
      case 'j': return p(t.tm_yday + 1, 3);
      case 'p': return t.tm_hour < 12 ? 'AM' : 'PM';
      case 'F': return `${t.tm_year + 1900}-${p(t.tm_mon + 1)}-${p(t.tm_mday)}`;
      case 'T': return `${p(t.tm_hour)}:${p(t.tm_min)}:${p(t.tm_sec)}`;
      case 'R': return `${p(t.tm_hour)}:${p(t.tm_min)}`;
      case '%': return '%';
      default: return `%${c}`;
    }
  });
}

// Live table of the GPIOs the program or the circuit is using.
import { PIN_NOTES } from '../circuit/pins';
import type { GpioDrive, Solved } from '../circuit/solver';

const MODE = ['GİRİŞ', 'ÇIKIŞ', 'GİRİŞ (pull-up)', 'GİRİŞ (pull-down)'];

export function pinTable(gpio: GpioDrive[] | null, solved: Solved): string {
  const rows: string[] = [];
  solved.gpio.forEach((g, num) => {
    if (!g) return;
    const d = gpio?.[num];
    const used = d && (d.mode !== 0 || d.wasRead);
    if (!used && !g.busy) return;
    let mode = d ? (d.analogRead ? 'ANALOG GİRİŞ' : MODE[d.mode] ?? '?') : 'kod çalışmıyor';
    let value: string;
    let high = false;
    if (d && d.mode === 1 && d.freq > 0) {
      mode = `PWM ${d.freq} Hz`;
      const pct = Math.round((d.duty / 65535) * 100);
      value = `%${pct}`;
      high = pct > 0;
    } else if (g.floating) {
      value = 'boşta';
    } else {
      high = g.mv > 1650;
      // a pin read with analogRead is a measurement, not a logic level
      value = d?.analogRead
        ? `ADC ${Math.min(4095, Math.round((g.mv / 3300) * 4095))} · ${(g.mv / 1000).toFixed(2)} V`
        : `${high ? 'HIGH' : 'LOW'} · ${(g.mv / 1000).toFixed(2)} V`;
      if (d?.analogRead) high = g.mv > 50;
    }
    if (!used) mode = d ? 'kodda kullanılmıyor' : mode;
    const note = PIN_NOTES[num] ? `<span class="note" title="${PIN_NOTES[num].text}">${PIN_NOTES[num].tag}</span>` : '';
    rows.push(`<tr><td>GPIO ${num}</td><td>${mode}</td><td><span class="lvl${high ? ' hi' : ''}"></span>${value}</td><td>${note}</td></tr>`);
  });
  if (!rows.length) return '<p class="empty">Karta bağlı ya da kodda kullanılan pin yok. Bir pine kablo çek ya da kodu çalıştır.</p>';
  return `<table><thead><tr><th>Pin</th><th>Kullanım</th><th>Değer</th><th>Not</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

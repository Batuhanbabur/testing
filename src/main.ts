import './styles.css';
import { WIRE_COLORS, type Circuit } from './circuit/model';
import { PALETTE, PARTS, screenBounds } from './circuit/library';
import { fmtOhm, type Device, type Live } from './circuit/parts';
import { readings } from './circuit/readings';
import { solve } from './circuit/solver';
import { EXAMPLES } from './examples';
import { LESSONS, type Lesson } from './lessons';
import { download, exportMarkdown } from './export';
import { SHARE_PREFIX, decodeShare, encodeShare } from './share';
import { Runner, type RunState } from './sim/runner';
import type { Lang } from './sim/shared';
import { Buzzers } from './ui/audio';
import { CodeEditor } from './ui/code';
import { Editor } from './ui/editor';
import { pinTable } from './ui/pinmon';
import { Plotter } from './ui/plotter';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const STORE = 'esp32s3-tezgah/v1';

interface Saved {
  lesson?: { id: string; step: number } | null;
  top?: boolean;
  circuit: Circuit;
  code: Record<Lang, string>;
  lang: Lang;
  example: string;
}

function loadSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Saved | null;
    if (s?.circuit?.parts && s.code?.arduino !== undefined) return s;
  } catch {
    /* fall through to the default */
  }
  // first visit: start with the first lesson
  const l = LESSONS[0];
  return { circuit: l.circuit, code: { arduino: l.arduino, micropython: l.micropython }, lang: 'arduino', example: `lesson:${l.id}`, lesson: { id: l.id, step: 0 } };
}

const state = loadSaved();
const runner = new Runner();
const buzzers = new Buzzers();
const editor = new Editor(document.getElementById('canvas') as unknown as SVGSVGElement, $('tooltip'));

let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    state.circuit = editor.serialize();
    localStorage.setItem(STORE, JSON.stringify(state));
  }, 300);
}

// ------------------------------------------------------------ code + serial
const code = new CodeEditor(
  $('code'),
  (text) => {
    state.code[state.lang] = text;
    save();
  },
  () => run(),
);

const serial = $('serial');
let serialChars = 0;
function print(text: string, cls?: string) {
  const stick = serial.scrollTop + serial.clientHeight >= serial.scrollHeight - 30;
  const last = serial.lastChild as HTMLElement | null;
  if (!cls && last?.nodeType === Node.TEXT_NODE) (last as unknown as Text).appendData(text);
  else if (cls) {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    serial.appendChild(span);
  } else serial.appendChild(document.createTextNode(text));
  serialChars += text.length;
  while (serialChars > 40000 && serial.firstChild) {
    const first = serial.firstChild;
    const len = first.textContent?.length ?? 0;
    if (len > 20000 && first.nodeType === Node.TEXT_NODE) {
      (first as Text).deleteData(0, 10000);
      serialChars -= 10000;
    } else {
      serialChars -= len;
      first.remove();
    }
  }
  if (stick) serial.scrollTop = serial.scrollHeight;
}
function clearSerial() {
  serial.textContent = '';
  serialChars = 0;
  serialTail = '';
  plotter.clear();
}

// tabs under the code editor: serial text, plotted numbers, live pin table
const plotter = new Plotter($<HTMLCanvasElement>('plot'), $('plot-empty'));
let tab = 'serial';
const tabButtons = [...document.querySelectorAll<HTMLButtonElement>('.tablist button')];
for (const b of tabButtons)
  b.addEventListener('click', () => {
    tab = b.dataset.tab!;
    for (const t of tabButtons) t.classList.toggle('on', t === b);
    for (const v of document.querySelectorAll<HTMLElement>('.panel .view')) v.hidden = v.dataset.view !== tab;
    $('serial-clear').hidden = tab === 'pins';
    pinsHtml = '';
  });
let pinsHtml = '';

// Web tab: a tiny browser pointed at the web server the program runs
const webFrame = $<HTMLIFrameElement>('web-frame');
const webPath = $<HTMLInputElement>('web-path');
let webSeq = 0;
let netSeq = 0;
let webPending = 0;
function webGo(path: string) {
  if (!path.startsWith('/')) path = '/' + path;
  webPath.value = path;
  if (runner.state !== 'running') return webShow('<p>Önce kodu çalıştır.</p>');
  runner.webRequest(`GET ${path}`);
  webPending = performance.now();
}
function webShow(html: string) {
  $('web-empty').hidden = true;
  webFrame.hidden = false;
  webFrame.srcdoc = html;
}
const escapeHtml = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
$('web-form').addEventListener('submit', (e) => {
  e.preventDefault();
  webGo(webPath.value.trim() || '/');
});
// links and forms inside the page talk to the simulated board instead of navigating away
webFrame.addEventListener('load', () => {
  const doc = webFrame.contentDocument;
  if (!doc) return;
  const local = (href: string) => {
    const u = new URL(href, 'http://192.168.1.42/');
    return u.host === '192.168.1.42' ? u.pathname + u.search : null;
  };
  doc.addEventListener('click', (e) => {
    const a = (e.target as Element).closest?.('a[href]');
    if (!a) return;
    e.preventDefault();
    const path = local(a.getAttribute('href')!);
    if (path) webGo(path);
  });
  doc.addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const q = new URLSearchParams(new FormData(form) as unknown as Record<string, string>).toString();
    const path = local(form.getAttribute('action') || webPath.value.split('?')[0]);
    if (path) webGo(path.split('?')[0] + (q ? `?${q}` : ''));
  });
});
function pollNet(now: number) {
  const web = runner.dev('web');
  if (web && web.seq !== webSeq) {
    webSeq = web.seq;
    webPending = 0;
    if (web.ready) {
      if (tab !== 'web') toast('Kart bir web sunucusu açtı: sayfasını "Web" sekmesinde gör.');
      webGo(webPath.value || '/');
    } else if (/html/i.test(web.type)) webShow(web.body);
    else webShow(`<pre style="font:13px ui-monospace,monospace;white-space:pre-wrap">${escapeHtml(web.body)}</pre>`);
  }
  if (webPending && now - webPending > 3000) {
    webPending = 0;
    webShow('<p>Kart yanıt vermedi. Sunucu başlatıldı mı, <code>server.handleClient()</code> döngüde çağrılıyor mu?</p>');
  }
  const net = runner.dev('net');
  if (net && net.seq !== netSeq) {
    netSeq = net.seq;
    print(`\n[ağ] ${net.message}\n`, 'sys');
  }
}

let toastTimer = 0;
function toast(text: string) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), 3200);
}

let serialTail = '';
runner.onSerial = (t) => {
  serialTail = (serialTail + t).slice(-2000);
  print(t);
  plotter.feed(t);
};
runner.onError = (text, line) => {
  print(`\n${line ? `Satır ${line}: ` : ''}${text}\n`, 'err');
  code.markError(line ?? null);
};
runner.onState = (s) => renderRun(s);

const runBtn = $('run');
function renderRun(s: RunState) {
  const running = s === 'running';
  runBtn.textContent = running ? '■ Durdur' : '▶ Çalıştır';
  runBtn.classList.toggle('running', running);
  if (s === 'finished') print('\n— program bitti —\n', 'sys');
}

function run() {
  if (!runner.supported) {
    clearSerial();
    print(
      'Kod çalıştırmak için sayfanın "cross-origin isolated" olması gerekir.\n' +
        'Projeyi `npm run dev` ya da `npm run preview` ile aç; başka bir sunucuda COOP/COEP başlıklarını ekle (bkz. README).\n',
      'err',
    );
    return;
  }
  clearSerial();
  code.markError(null);
  webSeq = netSeq = webPending = 0;
  webFrame.hidden = true;
  $('web-empty').hidden = false;
  buzzers.unlock();
  state.code[state.lang] = code.get();
  runner.start(state.lang, state.code[state.lang]);
}

runBtn.addEventListener('click', () => (runner.state === 'running' ? runner.stop() : run()));
$('serial-clear').addEventListener('click', clearSerial);
$('serial-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('serial-input');
  runner.sendSerial(input.value + '\n');
  input.value = '';
});

// ------------------------------------------------------------ language + examples
const langButtons = [...document.querySelectorAll<HTMLButtonElement>('#lang button')];
function setLang(lang: Lang, fromUser = false) {
  if (fromUser) {
    state.code[state.lang] = code.get();
    runner.stop();
  }
  state.lang = lang;
  for (const b of langButtons) b.classList.toggle('on', b.dataset.lang === lang);
  code.set(state.code[lang], lang);
  $('code-title').textContent = lang === 'arduino' ? 'Kod · Arduino C++' : 'Kod · MicroPython';
  save();
}
for (const b of langButtons) b.addEventListener('click', () => setLang(b.dataset.lang as Lang, true));

const exampleSel = $<HTMLSelectElement>('examples');
exampleSel.innerHTML =
  '<option value="">Kendi devrem</option>' +
  `<optgroup label="Dersler">${LESSONS.map((l) => `<option value="lesson:${l.id}">${l.title}</option>`).join('')}</optgroup>` +
  `<optgroup label="Örnekler">${EXAMPLES.map((e) => `<option value="${e.id}">${e.name}</option>`).join('')}</optgroup>`;
exampleSel.value = state.example;
exampleSel.addEventListener('change', () => {
  const value = exampleSel.value;
  const lesson = value.startsWith('lesson:') ? LESSONS.find((l) => l.id === value.slice(7)) : undefined;
  if (lesson) return startLesson(lesson);
  const ex = EXAMPLES.find((e) => e.id === value);
  if (!ex) return;
  runner.stop();
  clearSerial();
  state.example = ex.id;
  state.lesson = null;
  renderLesson();
  state.code = { arduino: ex.arduino, micropython: ex.micropython };
  editor.load(ex.circuit, true);
  editor.fit();
  setLang(state.lang);
});

// ------------------------------------------------------------ lessons
const lessonBox = $('lesson');
let lessonMemo: Record<string, any> = {};
const currentLesson = () => LESSONS.find((l) => l.id === state.lesson?.id);

function startLesson(lesson: Lesson) {
  runner.stop();
  clearSerial();
  state.example = `lesson:${lesson.id}`;
  exampleSel.value = state.example;
  state.lesson = { id: lesson.id, step: 0 };
  lessonMemo = {};
  state.code = { arduino: lesson.arduino, micropython: lesson.micropython };
  editor.load(lesson.circuit, true);
  setLang(state.lang);
  renderLesson();
  editor.fit();
}

function renderLesson() {
  const lesson = currentLesson();
  lessonBox.hidden = !lesson;
  editor.rightInset = lesson && window.innerWidth > 900 ? 340 : 0;
  lessonBox.textContent = '';
  if (!lesson || !state.lesson) return;
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown>, parent: HTMLElement) =>
    parent.appendChild(Object.assign(document.createElement(tag), props)) as HTMLElementTagNameMap[K];
  const head = add('header', {}, lessonBox);
  add('h3', { textContent: lesson.title }, head);
  add('button', { type: 'button', className: 'link', textContent: 'Dersi kapat' }, head).addEventListener('click', () => {
    state.lesson = null;
    renderLesson();
    save();
  });
  const list = add('ol', {}, lessonBox);
  lesson.steps.forEach((step, i) => {
    const li = add('li', { className: i < state.lesson!.step ? 'done' : i === state.lesson!.step ? 'now' : '' }, list);
    li.dataset.n = String(i + 1);
    const body = add('div', { textContent: step.text }, li);
    if (i === state.lesson!.step && step.hint) add('small', { textContent: step.hint }, body);
  });
  if (state.lesson.step >= lesson.steps.length) {
    add('p', { className: 'outro', textContent: lesson.outro }, lessonBox);
    const next = LESSONS[LESSONS.indexOf(lesson) + 1];
    const row = add('div', { className: 'row' }, lessonBox);
    if (next) add('button', { type: 'button', className: 'primary', textContent: `Sıradaki: ${next.title}` }, row).addEventListener('click', () => startLesson(next));
  }
}

/** Advance the lesson when the live circuit satisfies the current step. */
function checkLesson(solved: ReturnType<typeof solve>, now: number) {
  const lesson = currentLesson();
  if (!lesson || !state.lesson || state.lesson.step >= lesson.steps.length) return;
  const ok = lesson.steps[state.lesson.step].done({
    circuit: editor.circuit, solved, running: runner.state === 'running', serial: serialTail, neo: runner.neo(), memo: lessonMemo, now,
  });
  if (!ok) return;
  state.lesson.step++;
  lessonMemo = {};
  renderLesson();
  save();
  toast(state.lesson.step >= lesson.steps.length ? 'Ders tamamlandı!' : 'Adım tamam ✓');
}

// ------------------------------------------------------------ palette
const palette = $('palette');
function buildPalette() {
  palette.textContent = '';
  for (const group of PALETTE) {
  palette.appendChild(Object.assign(document.createElement('h3'), { textContent: group.title }));
  for (const type of group.types) {
    const def = PARTS[type];
    const sample = { id: '', type, x: 0, y: 0, rot: 0 as const, props: { ...def.defaults } };
    const [x0, y0, x1, y1] = screenBounds(sample);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'part-btn';
    btn.innerHTML = `<svg viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" aria-hidden="true">${def.svg(sample)}</svg><span><b>${def.label}</b><small>${def.hint}</small></span>`;
    btn.addEventListener('click', () => {
      editor.addPart(type);
      markCustom();
    });
    palette.appendChild(btn);
  }
}
}
buildPalette();

function markCustom() {
  // editing during a lesson is the point of the lesson, so it stays selected
  if (state.lesson) return;
  state.example = '';
  exampleSel.value = '';
}

// ------------------------------------------------------------ inspector
const inspector = $('inspector');
function renderInspector() {
  const part = editor.selectedPart();
  const wire = editor.selectedWire();
  inspector.hidden = !part && !wire;
  inspector.textContent = '';
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, parent: HTMLElement = inspector) =>
    parent.appendChild(Object.assign(document.createElement(tag), props)) as HTMLElementTagNameMap[K];
  if (wire) {
    el('h3', { textContent: 'Kablo' });
    const row = el('div', { className: 'row' });
    for (const c of WIRE_COLORS) {
      const b = el('button', { type: 'button', className: `swatch${c === wire.color ? ' on' : ''}`, title: 'Kablo rengi' }, row);
      b.style.background = c;
      b.addEventListener('click', () => {
        editor.setWireColor(wire, c);
        renderInspector();
      });
    }
    const del = el('button', { type: 'button', className: 'danger', textContent: 'Kabloyu sil' });
    del.addEventListener('click', () => editor.deleteSelection());
    return;
  }
  if (!part) return;
  const def = PARTS[part.type];
  el('h3', { textContent: def.label });
  for (const f of def.fields ?? []) {
    const label = el('label');
    el('span', { textContent: f.label }, label);
    if (f.kind === 'select') {
      const sel = el('select', { id: `prop-${f.key}` }, label);
      for (const [value, text] of f.options ?? []) el('option', { value: String(value), textContent: text }, sel);
      sel.value = String(part.props[f.key]);
      sel.addEventListener('change', () => {
        const raw = sel.value;
        editor.setProp(part, f.key, typeof f.options?.[0]?.[0] === 'number' ? Number(raw) : raw);
        markCustom();
      });
    } else {
      const fmt = (v: number) => (f.unit ? `${v} ${f.unit}` : `%${Math.round(v * 100)}`);
      const wrap = el('span', { className: 'range' }, label);
      const range = el('input', { id: `prop-${f.key}`, type: 'range', min: String(f.min ?? 0), max: String(f.max ?? 1), step: String(f.step ?? 0.01), value: String(part.props[f.key]) }, wrap);
      const out = el('output', { textContent: fmt(Number(part.props[f.key])) }, wrap);
      range.addEventListener('input', () => {
        editor.setProp(part, f.key, Number(range.value), false);
        out.textContent = fmt(Number(range.value));
      });
      range.addEventListener('change', () => editor.setProp(part, f.key, Number(range.value)));
    }
  }
  if (part.type === 'resistor') el('small', { textContent: `Renk bantları ${fmtOhm(Number(part.props.ohms))} değerini gösterir.` });
  if (part.type === 'esp32s3') el('small', { textContent: 'ADC: GPIO 1-20 · I2C: SDA 8, SCL 9 · Kart üstü RGB LED: GPIO 48 · GPIO çıkışı 3.3 V' });
  if (def.hint && part.type !== 'esp32s3') el('small', { textContent: def.hint });
  if (readings(part, lastSolved ?? solve(editor.circuit, editor.version, runner.gpio())).length) el('p', { className: 'readings', id: 'readings' });
  readingsText = '';
  const row = el('div', { className: 'row' });
  if (def.rotatable !== false) {
    const rot = el('button', { type: 'button', textContent: 'Döndür (R)' }, row);
    rot.addEventListener('click', () => editor.rotateSelection());
  }
  if (part.type !== 'esp32s3') {
    const del = el('button', { type: 'button', className: 'danger', textContent: 'Sil' }, row);
    del.addEventListener('click', () => editor.deleteSelection());
  }
}
editor.onSelect = renderInspector;
editor.onChange = () => save();

// ------------------------------------------------------------ toolbar + keys
$('undo').addEventListener('click', () => editor.undo());
$('redo').addEventListener('click', () => editor.redo());
$('zoom-in').addEventListener('click', () => editor.zoomBy(1.25));
$('zoom-out').addEventListener('click', () => editor.zoomBy(0.8));
$('fit').addEventListener('click', () => editor.fit());
const viewBtn = $('view');
function setTopView(on: boolean) {
  editor.setTopView(on);
  state.top = on;
  viewBtn.textContent = on ? 'İzometrik' : 'Kuşbakışı';
  viewBtn.title = on ? 'İzometrik görünüme dön (V)' : 'Yukarıdan bak: yazılar ve pinler daha okunaklı (V)';
  buildPalette();
  save();
}
viewBtn.addEventListener('click', () => setTopView(!editor.topView));
const soundBtn = $('sound');
soundBtn.addEventListener('click', () => {
  buzzers.muted = !buzzers.muted;
  if (buzzers.muted) buzzers.silence();
  else buzzers.unlock();
  soundBtn.textContent = buzzers.muted ? 'Ses kapalı' : 'Ses açık';
});

window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('input, select, textarea, .cm-editor')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    editor.deleteSelection();
    markCustom();
  } else if (e.key === 'r' || e.key === 'R') {
    if (!mod) editor.rotateSelection();
  } else if ((e.key === 'v' || e.key === 'V') && !mod) setTopView(!editor.topView);
  else if (e.key === 'Escape') editor.cancelWire();
  else if (mod && e.key.toLowerCase() === 'z') (e.shiftKey ? editor.redo() : editor.undo());
  else if (mod && e.key.toLowerCase() === 'y') editor.redo();
  else if (mod && e.key === 'Enter') run();
  else return;
  e.preventDefault();
});

// ------------------------------------------------------------ simulation loop
let lastSolved: ReturnType<typeof solve> | null = null;
let readingsText = '';
let slowTick = 0;
const status = $('status');
let statusKey = '';
let last = performance.now();
const warned = new Set<string>();

function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const gpio = runner.gpio();
  const solved = solve(editor.circuit, editor.version, gpio);
  runner.writeInputs(solved.gpio);
  const devices: Device[] = [];
  for (const part of editor.circuit.parts) {
    const list = PARTS[part.type].devices?.(part, solved);
    if (list) devices.push(...list);
  }
  runner.writeDevices(devices);
  if (runner.wifi() === 1 && gpio)
    for (let n = 11; n <= 20; n++)
      if (gpio[n].analogRead)
        solved.warnings.unshift({ text: `Wi-Fi açıkken GPIO ${n} (ADC2) analog okunamaz, 0 döner. Analog giriş için GPIO 1-10 kullan` });

  lastSolved = solved;
  warned.clear();
  for (const w of solved.warnings) if (w.part && w.level !== 'info') warned.add(w.part);
  const live: Live = {
    solved,
    neo: runner.neo(),
    running: runner.state === 'running',
    dt,
    tone: (id, f) => buzzers.tone(id, f),
    dev: runner.dev,
    warned,
  };
  editor.updateLive(live);

  plotter.draw();
  pollNet(now);
  // slower readouts: pin table and the selected part's measurements
  if (now - slowTick > 140) {
    slowTick = now;
    checkLesson(solved, now);
    if (tab === 'pins') {
      const html = pinTable(gpio, solved);
      if (html !== pinsHtml) $('pins').innerHTML = pinsHtml = html;
    }
    const sel = editor.selectedPart();
    const box = document.getElementById('readings');
    if (sel && box) {
      const text = readings(sel, solved).join('\n');
      if (text !== readingsText) {
        readingsText = text;
        box.textContent = '';
        box.appendChild(Object.assign(document.createElement('b'), { textContent: 'Ölçüm' }));
        box.appendChild(document.createTextNode(text));
        box.style.whiteSpace = 'pre-line';
      }
    }
  }

  // faults first, then things worth knowing before building it for real
  const seen = new Set<string>();
  const chips = [...solved.warnings]
    .sort((a, b) => Number(a.level === 'info') - Number(b.level === 'info'))
    .filter((w) => !seen.has(w.text) && seen.add(w.text))
    .slice(0, 4);
  const wifi = runner.wifi();
  const key = `${runner.state}|${wifi}|${chips.map((w) => w.text).join('|')}`;
  if (key !== statusKey) {
    statusKey = key;
    status.textContent = '';
    for (const w of chips)
      status.appendChild(Object.assign(document.createElement('div'), { className: `chip ${w.level === 'info' ? 'info' : 'warn'}`, textContent: w.text }));
    if (wifi)
      status.appendChild(
        Object.assign(document.createElement('div'), {
          className: 'chip net',
          textContent: wifi === 1 ? 'Wi-Fi bağlı (simülasyon) · IP 192.168.1.42' : 'Wi-Fi bağlanıyor…',
        }),
      );
    const run = runner.state === 'running';
    status.appendChild(
      Object.assign(document.createElement('div'), {
        className: `chip ${run ? 'run' : 'idle'}`,
        textContent: run ? 'Kod çalışıyor' : runner.state === 'error' ? 'Kod hata ile durdu' : 'Kod çalışmıyor · devre yine de canlı (3V3 ve 5V hatları enerjili)',
      }),
    );
  }
  requestAnimationFrame(frame);
}

// ------------------------------------------------------------ share + export
$('share').addEventListener('click', async () => {
  state.code[state.lang] = code.get();
  const data = await encodeShare({ circuit: editor.serialize(), code: state.code, lang: state.lang });
  const url = `${location.origin}${location.pathname}${SHARE_PREFIX}${data}`;
  try {
    await navigator.clipboard.writeText(url);
    toast('Bağlantı kopyalandı. Açan kişi devreyi ve kodu aynen görür.');
  } catch {
    prompt('Bu bağlantıyı kopyala:', url);
  }
});

const exportDialog = $<HTMLDialogElement>('export-dialog');
let exportText = '';
$('export').addEventListener('click', () => {
  state.code[state.lang] = code.get();
  exportText = exportMarkdown(editor.serialize(), editor.version, state.lang, state.code[state.lang]);
  $('export-text').textContent = exportText;
  $('export-code').textContent = state.lang === 'arduino' ? 'Kodu indir (.ino)' : 'Kodu indir (main.py)';
  exportDialog.showModal();
});
$('export-close').addEventListener('click', () => exportDialog.close());
$('export-code').addEventListener('click', () => download(state.lang === 'arduino' ? 'esp32s3_devre.ino' : 'main.py', state.code[state.lang]));
$('export-md').addEventListener('click', () => download('esp32s3-devre.md', exportText));
$('export-copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText(exportText);
  toast('Kopyalandı');
});

/** Open a project from a share link, keeping a copy of whatever was here before. */
async function openShared() {
  if (!location.hash.startsWith(SHARE_PREFIX)) return;
  const shared = await decodeShare(location.hash.slice(SHARE_PREFIX.length));
  history.replaceState(null, '', location.pathname + location.search);
  if (!shared) return toast('Paylaşım bağlantısı okunamadı.');
  const previous = localStorage.getItem(STORE);
  if (previous) localStorage.setItem(`${STORE}/onceki`, previous);
  runner.stop();
  state.code = shared.code;
  state.example = '';
  state.lesson = null;
  renderLesson();
  exportSelReset();
  editor.load(shared.circuit);
  editor.fit();
  setLang(shared.lang);
  toast('Paylaşılan devre açıldı. Kod, sen Çalıştır’a basana kadar çalışmaz.');
}
function exportSelReset() {
  exampleSel.value = '';
}
window.addEventListener('hashchange', () => void openShared());

// ------------------------------------------------------------ boot
editor.load(state.circuit);
setTopView(!!state.top);
setLang(state.lang);
renderRun('idle');
renderInspector();
renderLesson();
requestAnimationFrame(() => {
  editor.fit();
  requestAnimationFrame(frame);
  void openShared();
});
(window as any).__sim = { editor, runner, state, pins: (type: string) => PARTS[type].pins };

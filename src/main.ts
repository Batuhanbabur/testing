import './styles.css';
import { WIRE_COLORS, type Circuit } from './circuit/model';
import { PALETTE, PARTS, screenBounds } from './circuit/library';
import { fmtOhm, type Device, type Live } from './circuit/parts';
import { solve } from './circuit/solver';
import { EXAMPLES } from './examples';
import { Runner, type RunState } from './sim/runner';
import type { Lang } from './sim/shared';
import { Buzzers } from './ui/audio';
import { CodeEditor } from './ui/code';
import { Editor } from './ui/editor';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const STORE = 'esp32s3-tezgah/v1';

interface Saved {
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
  const ex = EXAMPLES.find((e) => e.id === 'knob')!;
  return { circuit: ex.circuit, code: { arduino: ex.arduino, micropython: ex.micropython }, lang: 'arduino', example: ex.id };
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
}

runner.onSerial = (t) => print(t);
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
  '<option value="">Kendi devrem</option>' + EXAMPLES.map((e) => `<option value="${e.id}">${e.name}</option>`).join('');
exampleSel.value = state.example;
exampleSel.addEventListener('change', () => {
  const ex = EXAMPLES.find((e) => e.id === exampleSel.value);
  if (!ex) return;
  runner.stop();
  clearSerial();
  state.example = ex.id;
  state.code = { arduino: ex.arduino, micropython: ex.micropython };
  editor.load(ex.circuit, true);
  editor.fit();
  setLang(state.lang);
});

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

  warned.clear();
  for (const w of solved.warnings) if (w.part) warned.add(w.part);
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

  const texts = [...new Set(solved.warnings.map((w) => w.text))].slice(0, 4);
  const key = `${runner.state}|${texts.join('|')}`;
  if (key !== statusKey) {
    statusKey = key;
    status.textContent = '';
    for (const t of texts) status.appendChild(Object.assign(document.createElement('div'), { className: 'chip warn', textContent: t }));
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

// ------------------------------------------------------------ boot
editor.load(state.circuit);
setTopView(!!state.top);
setLang(state.lang);
renderRun('idle');
renderInspector();
requestAnimationFrame(() => {
  editor.fit();
  requestAnimationFrame(frame);
});
(window as any).__sim = { editor, runner, state, pins: (type: string) => PARTS[type].pins };

// CodeMirror wrapper: one editor, two languages, an error-line marker.
import { cpp } from '@codemirror/lang-cpp';
import { python } from '@codemirror/lang-python';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, keymap, type DecorationSet } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { tags as t } from '@lezer/highlight';
import { basicSetup } from 'codemirror';
import type { Lang } from '../sim/shared';

const setErrorLine = StateEffect.define<number | null>();
const errorLine = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = tr.docChanged ? Decoration.none : deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setErrorLine)) continue;
      if (e.value === null || e.value < 1 || e.value > tr.state.doc.lines) deco = Decoration.none;
      else deco = Decoration.set([Decoration.line({ class: 'cm-error-line' }).range(tr.state.doc.line(e.value).from)]);
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const theme = EditorView.theme(
  {
    '&': { height: '100%', fontSize: '13px', backgroundColor: 'var(--panel)', color: 'var(--text)' },
    '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.55', fontVariantLigatures: 'none' },
    '.cm-gutters': { backgroundColor: 'var(--panel)', color: 'var(--faint)', border: 'none' },
    '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,0.035)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--muted)' },
    '.cm-cursor': { borderLeftColor: 'var(--accent)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'rgba(242,178,51,0.22)' },
    '.cm-error-line': { backgroundColor: 'rgba(229,72,77,0.22)' },
    '.cm-tooltip': { backgroundColor: 'var(--panel-2)', border: '1px solid var(--line)' },
    '&.cm-focused': { outline: 'none' },
  },
  { dark: true },
);

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.modifier, t.definitionKeyword, t.operatorKeyword], color: '#f2b233' },
  { tag: [t.typeName, t.standard(t.typeName), t.className], color: '#6fc3df' },
  { tag: [t.number, t.bool, t.atom], color: '#f78c6c' },
  { tag: [t.string, t.character], color: '#9bd88a' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#6c7783', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#c9a6ff' },
  { tag: [t.processingInstruction, t.macroName], color: '#e58fb1' },
  { tag: t.operator, color: '#aeb9c4' },
]);

export class CodeEditor {
  private view: EditorView;
  private lang = new Compartment();

  constructor(parent: HTMLElement, onChange: (text: string) => void, onRun: () => void) {
    this.view = new EditorView({
      parent,
      state: EditorState.create({
        doc: '',
        extensions: [
          keymap.of([{ key: 'Mod-Enter', run: () => (onRun(), true) }]),
          basicSetup,
          keymap.of([indentWithTab]),
          this.lang.of([cpp(), indentUnit.of('  ')]),
          theme,
          syntaxHighlighting(highlight),
          errorLine,
          EditorView.updateListener.of((u) => u.docChanged && onChange(u.state.doc.toString())),
        ],
      }),
    });
  }

  set(text: string, lang: Lang) {
    this.view.dispatch({
      changes: { from: 0, to: this.view.state.doc.length, insert: text },
      effects: this.lang.reconfigure(lang === 'arduino' ? [cpp(), indentUnit.of('  ')] : [python(), indentUnit.of('    ')]),
    });
  }

  get() {
    return this.view.state.doc.toString();
  }

  markError(line: number | null) {
    const effects: StateEffect<unknown>[] = [setErrorLine.of(line)];
    if (line !== null && line >= 1 && line <= this.view.state.doc.lines)
      effects.push(EditorView.scrollIntoView(this.view.state.doc.line(line).from, { y: 'center' }));
    this.view.dispatch({ effects });
  }
}

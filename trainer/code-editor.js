/* ---------------------------------------------------------------------------
 * The code editor: CodeMirror 6 with C highlighting, bracket matching,
 * auto-indent and undo history. createEditor() replaces a <textarea> and
 * returns an object that reads like one to app.js: value, focus(),
 * scrollTop = 0, and an 'input' event that fires only on the learner's own
 * edits (setting value does not fire it, as with a textarea).
 *
 * It also marks the lines a compiler complained about, in the gutter and
 * across the line; any edit clears the marks because the numbers no longer
 * match the code.
 * ------------------------------------------------------------------------- */
import { EditorState, Prec, StateEffect, StateField, RangeSet } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  drawSelection, Decoration, GutterMarker, gutterLineClass,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, indentUnit, syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { cpp, cppLanguage } from '@codemirror/lang-cpp';
import { tags as t, highlightCode, classHighlighter } from '@lezer/highlight';

/* Colours for the dark editor, which is dark in both page themes. */
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.modifier, t.operatorKeyword], color: '#c792ea' },
  { tag: [t.typeName, t.standard(t.typeName)], color: '#ffcb6b' },
  { tag: [t.string, t.character], color: '#c3e88d' },
  { tag: [t.number, t.bool, t.null], color: '#f78c6c' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#7f8ca3', fontStyle: 'italic' },
  { tag: [t.processingInstruction, t.meta], color: '#89ddff' },
  { tag: t.macroName, color: '#89ddff' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: '#82aaff' },
  { tag: t.escape, color: '#f78c6c' },
  { tag: t.invalid, color: '#ff6b81' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', flex: '1', minWidth: '0', color: '#d6deeb', backgroundColor: 'transparent', fontSize: 'var(--code-size)' },
  '&.cm-focused': { outline: 'none' },   // focus is shown on .editor-wrap
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: 'var(--code-line)', overflow: 'auto' },
  '.cm-content': { padding: '14px 0', caretColor: '#3ddc97' },
  '.cm-line': { padding: '0 15px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#3ddc97', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: '#264f78' },
  '.cm-gutters': { backgroundColor: '#0d121c', color: '#7f8ca3', borderRight: '1px solid #1f2836' },
  '.cm-gutter.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 13px', minWidth: '2.2em' },
  '.cm-activeLine': { backgroundColor: '#3ddc970a', boxShadow: 'inset 2px 0 #3ddc9755' },
  '.cm-activeLineGutter': { backgroundColor: '#3ddc9712', color: '#3ddc97' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: '#3ddc9726', outline: '1px solid #3ddc97' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: '#6a2f2f' },
  /* A line the compiler complained about. */
  '.cm-gutterElement.cm-line-error': { backgroundColor: '#5a2a2a', color: '#ffd3cc', boxShadow: 'inset 3px 0 #f0a59b' },
  '.cm-line.cm-line-error': { backgroundColor: '#5a2a2a55' },
}, { dark: true });

/* ---------------------------------------------------------- error marks */
const setErrors = StateEffect.define();
const errorLine = Decoration.line({ class: 'cm-line-error' });
const errorGutter = new (class extends GutterMarker { elementClass = 'cm-line-error'; })();

/* The set of 1-based line numbers currently marked. */
const errorField = StateField.define({
  create: () => [],
  update(lines, tr) {
    for (const e of tr.effects) if (e.is(setErrors)) return e.value;
    return tr.docChanged ? [] : lines;
  },
  provide: (field) => [
    EditorView.decorations.compute([field], (state) => marks(state, state.field(field), errorLine)),
    gutterLineClass.compute([field], (state) => marks(state, state.field(field), errorGutter)),
  ],
});
function marks(state, lines, value) {
  const doc = state.doc;
  const ranges = [...new Set(lines)].filter((n) => n >= 1 && n <= doc.lines).sort((a, b) => a - b)
    .map((n) => value.range(doc.line(n).from));
  return RangeSet.of(ranges);
}

export function createEditor(textarea, { onRun }) {
  const target = new EventTarget();
  let silent = false;
  const label = textarea.getAttribute('aria-label') || '';
  const view = new EditorView({
    parent: textarea.parentElement,
    state: EditorState.create({
      doc: textarea.value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightActiveLine(),
        cpp(),
        syntaxHighlighting(highlight),
        indentUnit.of('    '),
        EditorState.tabSize.of(4),
        errorField,
        Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => { onRun(); return true; } }])),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        // tabindex makes the scroll area's content count as focusable for assistive tech.
        EditorView.contentAttributes.of({ id: textarea.id, 'aria-label': label, tabindex: '0', spellcheck: 'false', autocapitalize: 'off', autocorrect: 'off' }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !silent) target.dispatchEvent(new Event('input'));
        }),
        theme,
      ],
    }),
  });
  textarea.remove();

  return {
    dom: view.dom,
    get value() { return view.state.doc.toString(); },
    set value(text) {
      silent = true;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 } });
      silent = false;
    },
    set scrollTop(top) { view.scrollDOM.scrollTop = top; },
    focus() { view.focus(); },
    scrollIntoView(options) { view.dom.scrollIntoView(options); },
    addEventListener: (...args) => target.addEventListener(...args),
    dispatchEvent: (event) => target.dispatchEvent(event),
    /* Put the caret at line:col (1-based) and scroll it into view. */
    goTo(line, col = 1) {
      const doc = view.state.doc;
      const row = doc.line(Math.min(Math.max(line, 1), doc.lines));
      const pos = row.from + Math.min(Math.max(col - 1, 0), row.length);
      view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
      view.focus();
      view.dom.closest('.editor-wrap').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    },
    /* Mark these 1-based line numbers; an empty list clears the marks. */
    markLines(lines) { view.dispatch({ effects: setErrors.of([...lines]) }); },
    get markedLines() { return view.state.field(errorField); },
  };
}

/* ------------------------------------------------- static highlighting
 * Read-only C snippets (the study guides' worked examples) get the same
 * colours as the editor without creating an editor: the C parser tags the
 * text and each token becomes a <span class="tok-..."> (styles.css). */
export function highlightC(code) {
  const esc = (text) => text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  let html = '';
  highlightCode(code, cppLanguage.parser.parse(code), classHighlighter,
    (text, classes) => { html += classes ? `<span class="${classes}">${esc(text)}</span>` : esc(text); },
    () => { html += '\n'; });
  return html;
}

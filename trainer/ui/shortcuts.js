/* ---------------------------------------------------------------------------
 * Keyboard shortcuts: a dialog listing them, opened with ? (when not typing)
 * or the Shortcuts button in the header. <dialog> keeps focus inside it and
 * closes on Escape.
 * ------------------------------------------------------------------------- */
import { $ } from './store.js';

const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const mod = (keys) => (MAC ? keys.replace(/Ctrl\+/g, '⌘').replace(/Alt\+/g, '⌥') : keys);

const SHORTCUTS = [
  ['Anywhere', [
    ['?', 'Show this list'],
    ['Esc', 'Close a dialog'],
  ]],
  ['Code editor', [
    ['Ctrl+Enter', 'Run the checks (or run the sandbox)'],
    ['Tab / Shift+Tab', 'Indent or outdent the line or selection'],
    ['Esc, then Tab', 'Leave the editor with the keyboard'],
    ['Ctrl+Z / Ctrl+Shift+Z', 'Undo or redo'],
    ['Ctrl+/', 'Comment or uncomment the lines'],
    ['Alt+↑ / Alt+↓', 'Move the lines up or down'],
    ['Ctrl+A', 'Select all the code'],
  ]],
  ['Quiz', [
    ['1 – 4', 'Choose an answer'],
    ['Enter', 'Check the answer, then go to the next question'],
  ]],
];

const typing = (target) => !!target.closest('input, textarea, select, [contenteditable="true"]');

export function initShortcuts() {
  const dialog = $('shortcuts-dialog');
  $('shortcuts-list').replaceChildren(...SHORTCUTS.map(([title, rows]) => {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = title;
    const list = document.createElement('dl');
    rows.forEach(([keys, what]) => {
      const dt = document.createElement('dt');
      dt.append(...mod(keys).split(/( \/ |, then )/).map((part) => {
        if (part === ' / ' || part === ', then ') return document.createTextNode(part);
        const kbd = document.createElement('kbd');
        kbd.textContent = part;
        return kbd;
      }));
      const dd = document.createElement('dd');
      dd.textContent = what;
      list.append(dt, dd);
    });
    section.append(heading, list);
    return section;
  }));
  const open = () => { if (!dialog.open) dialog.showModal(); };
  $('shortcuts-button').addEventListener('click', open);
  $('shortcuts-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });   // a click on the backdrop
  document.addEventListener('keydown', (event) => {
    if (event.key !== '?' || event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) return;
    event.preventDefault();
    open();
  });
}

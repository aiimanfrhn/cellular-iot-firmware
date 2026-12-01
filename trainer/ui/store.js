/* ---------------------------------------------------------------------------
 * What the trainer keeps in this browser, and small helpers every view uses.
 *
 * saved is one object in localStorage under KEY:
 *   code, results       drafts and the last check result per problem
 *   plan                study items ticked off in the training plan
 *   quiz                quiz answers per question: { correct, last, at }
 *   review              missed questions waiting for review: { step, due }
 *   hints               hints revealed per problem (one more = solution open)
 *   best, timer         fastest timed solve per problem; a running attempt
 *   mock, mockHistory   the mock test in progress; finished tests, newest first
 *   stories             behavioural answers in STAR form, per question
 *   sandbox, view, active, quizSet, daySet, notesShow, quizPart, lastEdit
 * ------------------------------------------------------------------------- */
export const KEY = 'embedded-c-trainer-week1-v1';   // unchanged, so existing drafts load

let first = false;
let data = {};
try { first = !localStorage.getItem(KEY); } catch (_) {}
try { data = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (_) { data = {}; }
for (const [field, empty] of [['code', {}], ['results', {}], ['plan', {}], ['quiz', {}], ['review', {}],
  ['hints', {}], ['best', {}], ['mockHistory', []], ['stories', {}]]) {
  if (!data[field]) data[field] = empty;
}

export const firstVisit = first;
export const saved = data;
export function persist() { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (_) {} }

/* The views call each other through app, which app.js fills in at start-up,
   so the view modules do not have to import one another in a circle. */
export const app = {};

export const $ = (id) => document.getElementById(id);

export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export function dateLabel(value) {
  if (!value) return 'Not started';
  const then = new Date(value), now = new Date();
  return then.toDateString() === now.toDateString()
    ? `Today, ${then.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : then.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function downloadFile(text, filename, type = 'text/x-c') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);   // revoking immediately can cancel the download in Firefox
}

/* A plain <button type="button"> with a class, text and click handler. */
export function button(className, text, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = text;
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

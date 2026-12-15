import { CHECKER_VERSION, PROBLEMS, TOPICS } from './problems.js';
import { PLAN, PLAN_INTRO, PLAN_TITLE } from './plan.js';
import { QUIZ, QUIZ_TOPICS } from './quiz.js';
import { GUIDE } from './guide.js';
import { DAY_GUIDES } from './plan-guide.js';
import { NOTES, NOTES_INTRO } from './notes.js';
import { HINTS } from './hints.js';
import { INTERVIEW, INTERVIEW_ROUNDS } from './interview.js';
import { createEditor, highlightC } from './code-editor.js';
import { BEHAVIOURAL, BEHAVIOURAL_INTRO, STAR } from './behavioural.js';

(() => {
  /* Model answers and worked examples are not needed for the first screen,
     so they load in the background (their own files) and fill in when ready. */
  let ANSWERS = {}, EXAMPLES = {};
  const extrasReady = Promise.all([
    import('./answers.js').then((m) => { ANSWERS = m.ANSWERS; }),
    import('./examples.js').then((m) => { EXAMPLES = m.EXAMPLES; }),
  ]);
  /* Problem data lives in problems.js; the sidebar list, the mobile picker
     and the progress card are all generated from it. */
  const EXERCISES = Object.fromEntries(PROBLEMS.map((p) => [p.id, p]));
  const ORDER = Object.keys(EXERCISES);
  const KEY = 'embedded-c-trainer-week1-v1';   // unchanged, so existing drafts load
  const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
  const CHECK_TIMEOUT_MS = 30000;              // compile + run budget per check
  const SANDBOX_FILE = 'sandbox.c';
  const SANDBOX_STARTER = `#include <stdio.h>
#include <stdint.h>

/* A scratch pad: write any C here and select Run. */
int main(void)
{
    uint32_t reg = 0x12345678u;
    printf("reg = 0x%08X, low byte = 0x%02X\\n", (unsigned)reg, (unsigned)(reg & 0xFFu));
    printf("sizeof(int) = %zu, sizeof(void *) = %zu\\n", sizeof(int), sizeof(void *));
    return 0;
}
`;

  const $ = (id) => document.getElementById(id);
  /* CodeMirror editors (code-editor.js) that read like a textarea: value,
     focus(), an 'input' event on the learner's own edits, goTo(), markLines().
     Ctrl+Enter (⌘+Enter) runs the checks or the sandbox. */
  const editor = createEditor($('code-editor'), { onRun: () => runCheck() });
  const sandbox = createEditor($('sandbox-editor'), { onRun: () => runSandbox() });

  /* ---------------------------------------------------------------- storage */
  let saved = {};
  let firstVisit = false;
  try { firstVisit = !localStorage.getItem(KEY); } catch (_) {}
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (_) { saved = {}; }
  if (!saved.code) saved.code = {};
  if (!saved.results) saved.results = {};
  if (!saved.plan) saved.plan = {};   // study items ticked off in the training plan
  if (!saved.quiz) saved.quiz = {};   // concept quiz answers, keyed by question id
  if (!saved.hints) saved.hints = {}; // hints revealed per problem; one more than the hint count means the solution is open
  if (!saved.best) saved.best = {};   // fastest timed solve per problem, in seconds
  if (!saved.mockHistory) saved.mockHistory = [];   // finished mock tests, newest first
  if (!saved.srs) saved.srs = {};             // spaced-repetition schedule, see "smart review"
  if (!saved.mistakeNotes) saved.mistakeNotes = {};   // mistake notebook: key -> { note, done }
  if (!saved.cards) saved.cards = {};                 // flashcards: card id -> { box, due }
  if (!saved.stories) saved.stories = {};     // STAR stories for behavioural questions, see "STAR stories"
  if (!saved.activity) saved.activity = {};   // 'YYYY-MM-DD' -> things practised that day
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (_) {} }

  let active = EXERCISES[saved.active] ? saved.active : ORDER[0];
  /* During a mock test its problems use separate drafts in saved.mock.code,
     so the test starts from the starter and the learner's own drafts survive. */
  const inMock = (id) => !!(saved.mock && saved.mock.problems.includes(id));
  /* A review re-solves a problem from the starter in saved.review.code, so the
     learner's own solution stays untouched (and keeps counting as solved). */
  const reviewing = (id) => !!(saved.review && saved.review.id === id && !inMock(id));
  const draftFor = (id) => (inMock(id) ? saved.mock.code[id] : saved.code[id]) ?? EXERCISES[id].starter;
  const codeFor = (id) => (reviewing(id) ? saved.review.code ?? EXERCISES[id].starter : draftFor(id));
  const setDraft = (id, code) => {
    if (inMock(id)) saved.mock.code[id] = code;
    else if (reviewing(id)) saved.review.code = code;
    else saved.code[id] = code;
  };
  const isCurrentPass = (id) => {
    const r = saved.results[id];
    return !!(r && r.passed && r.version === CHECKER_VERSION && draftFor(id) === r.code);
  };
  const isSolved = (id) => isCurrentPass(id);

  /* ------------------------------------------------------------ checker state
   * pending remembers WHICH exercise was submitted, so a result is never filed
   * under whatever tab happens to be open when the worker answers. */
  let checker = null;
  let compilerReady = false;
  let pending = null;      // { kind: 'check', exercise, code } or { kind: 'run' } from the sandbox
  let watchdog = null;
  const lastResult = {};   // latest result per exercise, so switching tabs keeps the checklist

  function setStatus(state, text) {
    const wrap = $('server-status').parentElement;
    wrap.classList.toggle('ready', state === 'ready');
    wrap.classList.toggle('error', state === 'error');
    $('server-status').textContent = text;
  }

  let offlineReady = false;   // set when the service worker reports the app and compiler are cached
  const setReadyStatus = () => setStatus('ready', !navigator.onLine ? 'Offline · browser compiler ready'
    : offlineReady ? 'Browser compiler ready · works offline' : 'Browser compiler ready · no setup needed');

  /* One compiler serves the problems and the sandbox, so a job in either
     disables both run buttons. */
  function updateRunButton() {
    [[$('run-button'), 'Run checks', 'Checking'], [$('sandbox-run'), 'Run', 'Running']].forEach(([button, idle, busy]) => {
      if (pending) { button.disabled = true; button.innerHTML = `<span>…</span> ${busy}`; }
      else if (!checker) { button.disabled = false; button.innerHTML = '<span>↻</span> Reload compiler'; }
      else if (!compilerReady) { button.disabled = true; button.innerHTML = '<span>…</span> Loading compiler'; }
      else { button.disabled = false; button.innerHTML = `<span>▶</span> ${idle}`; }
    });
  }

  function startChecker() {
    compilerReady = false;
    checker = new Worker(new URL('./compiler-worker.js', import.meta.url), { type: 'module' });
    checker.addEventListener('message', onWorkerMessage);
    checker.addEventListener('error', onWorkerError);
    setStatus('loading', 'Loading browser compiler · first load downloads about 28 MB');
    updateRunButton();
  }

  function onWorkerMessage(event) {
    if (event.target !== checker) return;   // ignore a terminated worker
    const data = event.data;
    if (data.type === 'ready') { compilerReady = true; setReadyStatus(); updateRunButton(); return; }
    if (data.type === 'loading') { setStatus('loading', data.message); return; }
    if (data.type === 'result') { if (compilerReady) setReadyStatus(); finishCheck(data.result); }
  }

  function onWorkerError(event) {
    if (event.target !== checker) return;
    event.preventDefault();
    checker = null; compilerReady = false;
    setStatus('error', 'Could not load browser compiler');
    if (pending) finishCheck({ passed: false, phase: 'setup', message: 'The browser compiler stopped. Select Reload compiler to try again.', output: '' });
    updateRunButton();
  }

  function onTimeout() {
    if (!pending) return;
    checker.terminate();   // the only way to stop a stuck worker
    checker = null;
    finishCheck({
      passed: false, phase: 'timeout',
      message: `Your program did not finish within ${CHECK_TIMEOUT_MS / 1000} seconds. Look for a loop whose exit condition is never reached. The compiler is restarting.`,
      output: ''
    });
    startChecker();
  }

  function finishCheck(result) {
    clearTimeout(watchdog); watchdog = null;
    if (!pending) return;
    const { kind, exercise, code, review } = pending;
    pending = null;
    if (kind === 'run') {
      // A setup failure or timeout has no program, only a message.
      renderProgram(result.program || { state: 'error', output: result.message }, SANDBOX_OUTPUT);
      updateRunButton();
      return;
    }
    // A failed run inside a mock test must not overwrite a pass from normal practice.
    const mockRun = inMock(exercise);
    const reviewRun = !!review;   // a review attempt never touches saved.results, even if the review was stopped meanwhile
    if (mockRun && result.passed) { saved.mock.solved[exercise] = true; renderMock(); }
    if ((!mockRun || result.passed) && !reviewRun) {
      saved.results[exercise] = { exercise, passed: !!result.passed, code, version: CHECKER_VERSION, at: new Date().toISOString() };
      window.dispatchEvent(new CustomEvent('trainer:result', { detail: { ...saved.results[exercise] } }));
    }
    if (result.passed && saved.timer && saved.timer.id === exercise) finishTimer(exercise);
    logActivity();
    const reviewDone = result.passed && reviewRun && reviewing(exercise);
    if (result.passed && !mockRun) gradeProblem(exercise, reviewRun);
    persist();
    lastResult[exercise] = { ...result, code };
    if (reviewDone) { finishReviewPass(exercise, result); renderProgress(); updateRunButton(); return; }
    if (exercise === active) showResult(result);
    if (exercise === active && result.passed) celebrate();
    renderProgress();
    updateRunButton();
  }

  function runCheck() {
    if (!checker) { startChecker(); return; }
    if (!compilerReady || pending) return;
    pending = { kind: 'check', exercise: active, code: editor.value, review: reviewing(active) };
    checker.postMessage({ type: 'check', exercise: pending.exercise, filename: EXERCISES[pending.exercise].filename, code: pending.code });
    watchdog = setTimeout(onTimeout, CHECK_TIMEOUT_MS);
    showChecking();
    updateRunButton();
  }

  function runSandbox() {
    if (!checker) { startChecker(); return; }
    if (!compilerReady || pending) return;
    pending = { kind: 'run' };
    checker.postMessage({ type: 'run', filename: SANDBOX_FILE, code: sandbox.value, input: $('sandbox-stdin').value });
    watchdog = setTimeout(onTimeout, CHECK_TIMEOUT_MS);
    renderProgram(null, SANDBOX_OUTPUT);
    updateRunButton();
  }

  /* -------------------------------------------------------------- rendering */
  function dateLabel(value) {
    if (!value) return 'Not started';
    const then = new Date(value), now = new Date();
    return then.toDateString() === now.toDateString()
      ? `Today, ${then.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : then.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  /* Lines with a compiler error or warning, per editor; editing clears them
     because the line numbers no longer match. */
  const errorLines = new Map();

  /* Refresh the error marks in an editor's gutter (line numbers are drawn by CodeMirror). */
  function updateLines(area = editor) {
    area.markLines([...(errorLines.get(area) || [])]);
  }

  /* Put the caret at line:col in an editor and scroll it into view. */
  const goToLine = (area, line, col = 1) => area.goTo(line, col);

  /* Show compiler output in pre, turning each "file:line:col:" that points
     into the learner's file into a link to that spot, and mark those lines
     in the editor gutter. Diagnostics in checker.c are left as plain text. */
  function showDiagnostics(pre, text, area, filename) {
    const marked = new Set();
    const pattern = /^(.+?):(\d+):(\d+): (error|warning|note|fatal error)/;
    pre.replaceChildren(...text.split('\n').flatMap((line, i) => {
      const nodes = i ? [document.createTextNode('\n')] : [];
      const m = pattern.exec(line);
      if (!m || m[1] !== filename) return [...nodes, document.createTextNode(line)];
      const [where, , row, col, kind] = m;
      if (kind !== 'note') marked.add(Number(row));
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'diag-link';
      link.textContent = where.slice(0, where.length - kind.length - 2);
      link.title = `Go to line ${row}`;
      link.addEventListener('click', () => goToLine(area, Number(row), Number(col)));
      return [...nodes, link, document.createTextNode(line.slice(link.textContent.length))];
    }));
    errorLines.set(area, new Set([...(errorLines.get(area) || []), ...marked]));
    updateLines(area);
  }
  function clearDiagnostics(area) {
    if (!errorLines.has(area)) return;
    errorLines.delete(area);
    updateLines(area);
  }

  function problemState(id) {
    const r = saved.results[id];
    if (pending && pending.exercise === id) return { cls: 'checking', mark: '…', text: 'Checking…' };
    if (isCurrentPass(id)) return { cls: 'solved', mark: '✓', text: 'Solved' };
    if (r && r.passed && r.version !== CHECKER_VERSION) return { cls: 'attempted', mark: '•', text: 'Re-run checks' };
    if (r && r.passed) return { cls: 'attempted', mark: '•', text: 'Draft changed' };
    if (r) return { cls: 'attempted', mark: '•', text: 'Needs work' };
    if (saved.code[id] !== undefined && saved.code[id] !== EXERCISES[id].starter) return { cls: 'attempted', mark: '•', text: 'In progress' };
    return { cls: 'new', mark: '', text: 'Not started' };
  }

  /* Problem lists and plan tasks share one button layout: status mark,
     title and subtitle, a badge, and a status for screen readers. */
  function taskButton(className, title, subtitle, badge, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.innerHTML = '<span class="problem-mark" aria-hidden="true"></span><span class="problem-text"><b></b><small></small></span><span class="problem-level"></span><span class="visually-hidden problem-state"></span>';
    button.querySelector('b').textContent = title;
    button.querySelector('small').textContent = subtitle;
    const level = button.querySelector('.problem-level');
    level.textContent = badge;
    if (DIFFICULTIES.includes(badge)) level.dataset.level = badge;
    button.addEventListener('click', onClick);
    return button;
  }

  function setTaskState(button, className, { cls, mark, text }) {
    button.className = `${className} ${cls}`;
    button.querySelector('.problem-mark').textContent = mark;
    button.querySelector('.problem-state').textContent = text;
  }

  function renderProgress() {
    const count = ORDER.length;
    const solved = ORDER.filter(isSolved);
    const left = count - solved.length;
    $('progress-count').textContent = `${solved.length} / ${count}`;
    $('progress-fill').style.width = `${(solved.length / count) * 100}%`;
    $('progress-caption').textContent = left === 0
      ? 'Every problem solved. Now practise explaining each one out loud.'
      : `${left} ${left === 1 ? 'problem' : 'problems'} left.`;
    $('difficulty-stats').replaceChildren(...DIFFICULTIES.map((level) => {
      const ids = ORDER.filter((id) => EXERCISES[id].difficulty === level);
      const row = document.createElement('div');
      row.className = 'stat-row';
      const name = document.createElement('span'); name.textContent = level;
      const value = document.createElement('b'); value.textContent = `${ids.filter(isSolved).length} / ${ids.length}`;
      row.append(name, value);
      return row;
    }));
    const dates = [...Object.values(saved.results), ...Object.values(saved.quiz)].map((r) => r && r.at).filter(Boolean).sort();
    $('last-activity').textContent = dateLabel(dates[dates.length - 1] || saved.lastEdit);
    ORDER.forEach((id) => {
      const state = problemState(id);
      setTaskState(document.querySelector(`.problem-item[data-exercise="${id}"]`), `problem-item${id === active ? ' active' : ''}`, state);
      $(`option-${id}`).textContent = `${state.cls === 'solved' ? '✓ ' : ''}${EXERCISES[id].title} · ${EXERCISES[id].difficulty}`;
    });
    $('next-button').hidden = !(isSolved(active) && nextProblem());
    renderPlan();
    renderQuizProgress();
    renderReviewSummary();
    $('problems-count').textContent = `${solved.length}/${count}`;
    $('sb-solved').textContent = `✓ ${solved.length}/${count} solved`;
    const streakNow = streakDays();
    $('sb-streak').textContent = `🔥 ${streakNow} day${streakNow === 1 ? '' : 's'} streak`;
    if (saved.view === 'review' && !$('review-panel').hidden) renderReview();
    if (saved.view === 'dashboard') renderDashboard();
    if (saved.view === 'report') renderReport();
    if (saved.view === 'mistakes' && !$('mistakes-panel').hidden) renderMistakes();
    renderMistakeCount();
    $('cards-meta').textContent = `${plural(CARDS.filter((c) => cardDue(c.id)).length, 'card')} due`;
  }

  /* ---------------------------------------------------------- training plan
   * Each day starts with its study guide and quiz (plan-guide.js), done when
   * every question of that day has been answered correctly. Problem tasks
   * count as done when the problem is solved; study tasks are ticked off by
   * hand and stored in saved.plan under their day and position. */
  const studyKey = (day, index) => `d${day + 1}-${index}`;
  const daySetId = (d) => `day${d + 1}`;
  const dayTotal = (day) => 1 + day.problems.length + day.study.length;
  const PLAN_TOTAL = PLAN.reduce((n, day) => n + dayTotal(day), 0);
  const dayQuizDone = (d) => idsFor(daySetId(d)).every(quizCorrect);

  function dayDone(day, d) {
    return (dayQuizDone(d) ? 1 : 0) + day.problems.filter(isSolved).length + day.study.filter((_, i) => saved.plan[studyKey(d, i)]).length;
  }

  function openDay(d) {
    openTopic(daySetId(d));
    showView('day');
    focusQuiz();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function buildPlan() {
    $('plan-intro').textContent = PLAN_INTRO;
    const firstOpen = PLAN.findIndex((day, d) => dayDone(day, d) < dayTotal(day));
    $('plan-days').replaceChildren(...PLAN.map((day, d) => {
      const li = document.createElement('li');
      const details = document.createElement('details');
      details.className = 'plan-day';
      details.open = d === firstOpen;
      const summary = document.createElement('summary');
      summary.innerHTML = '<span class="plan-day-num"></span><span class="plan-day-title"></span><span class="plan-day-count"></span>';
      summary.querySelector('.plan-day-num').textContent = `Day ${d + 1}`;
      summary.querySelector('.plan-day-title').textContent = day.title;
      const goal = document.createElement('p');
      goal.className = 'plan-goal';
      goal.textContent = day.goal;
      const tasks = document.createElement('ul');
      tasks.className = 'plan-tasks';
      const addTask = (button) => { const item = document.createElement('li'); item.append(button); tasks.append(item); return button; };
      addTask(taskButton('plan-problem plan-guide', 'Study guide and quiz', `Read the notes, then ${idsFor(daySetId(d)).length} questions`, '',
        () => openDay(d))).dataset.day = d;
      day.problems.forEach((id) => {
        const p = EXERCISES[id];
        addTask(taskButton('plan-problem', p.title, `${p.topic} · about ${p.minutes} min`, p.difficulty,
          () => { selectExercise(id); window.scrollTo({ top: 0, behavior: 'smooth' }); })).dataset.exercise = id;
      });
      day.study.forEach((text, i) => {
        const item = document.createElement('li');
        const label = document.createElement('label');
        label.className = 'plan-study';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.dataset.key = studyKey(d, i);
        box.addEventListener('change', () => {
          if (box.checked) saved.plan[box.dataset.key] = true;
          else delete saved.plan[box.dataset.key];
          persist();
          renderPlan();
        });
        const span = document.createElement('span');
        span.textContent = text;
        label.append(box, span);
        item.append(label);
        tasks.append(item);
      });
      details.append(summary, goal, tasks);
      li.append(details);
      return li;
    }));
  }

  function renderPlan() {
    let done = 0;
    PLAN.forEach((day, d) => {
      const count = dayDone(day, d), total = dayTotal(day);
      done += count;
      const card = $('plan-days').children[d].firstElementChild;
      card.classList.toggle('complete', count === total);
      card.querySelector('.plan-day-count').textContent = count === total ? '✓ Done' : `${count} / ${total}`;
    });
    document.querySelectorAll('.plan-guide').forEach((button) => {
      const ids = idsFor(daySetId(Number(button.dataset.day)));
      const right = ids.filter(quizCorrect).length;
      const done = right === ids.length, started = ids.some((id) => saved.quiz[id]);
      setTaskState(button, 'plan-problem plan-guide', done ? { cls: 'solved', mark: '✓', text: 'Done' }
        : { cls: started ? 'attempted' : 'new', mark: started ? '•' : '', text: `${right} of ${ids.length} answered correctly` });
      button.querySelector('.problem-level').textContent = `${right}/${ids.length}`;
    });
    document.querySelectorAll('.plan-problem[data-exercise]').forEach((button) => {
      setTaskState(button, 'plan-problem', problemState(button.dataset.exercise));
    });
    document.querySelectorAll('.plan-study input').forEach((box) => { box.checked = !!saved.plan[box.dataset.key]; });
    $('plan-count').textContent = `${done} / ${PLAN_TOTAL}`;
    $('plan-fill').style.width = `${(done / PLAN_TOTAL) * 100}%`;
    $('plan-button-meta').textContent = `${done} of ${PLAN_TOTAL} tasks done`;
  }

  /* ------------------------------------------------------------ concept quiz
   * Each concept topic (guide.js, quiz.js) and each plan day (plan-guide.js)
   * is a set: a study guide plus its questions. The quiz shows one question
   * at a time: pick an option, check it, read the explanation.
   * saved.quiz[id] = { correct (ever answered correctly), last, at }. */
  const DAY_QUESTIONS = DAY_GUIDES.flatMap((guide, d) => guide.quiz.map((q) => ({ ...q, topic: daySetId(d) })));
  const QUESTIONS = Object.fromEntries([...QUIZ, ...DAY_QUESTIONS].map((q) => [q.id, q]));
  const GUIDES = { ...GUIDE, ...Object.fromEntries(DAY_GUIDES.map((guide, d) => [daySetId(d), guide])) };
  const MIXED = { id: 'mixed', title: 'Mixed review', summary: 'All topics, shuffled' };
  const REVIEW_SET = { id: 'review', title: 'Smart review: questions due today', summary: 'Questions you missed or have not seen for a while' };
  const MISTAKE_SET = { id: 'mistakes', title: 'Your mistakes', summary: 'Questions whose last answer was wrong' };
  const QUIZ_SETS = [MIXED, ...QUIZ_TOPICS];   // the concept quiz's topic tabs
  const DAY_SETS = PLAN.map((day, d) => ({ id: daySetId(d), title: day.title, day: d }));
  const SETS = Object.fromEntries([...QUIZ_SETS, ...DAY_SETS, REVIEW_SET, MISTAKE_SET].map((set) => [set.id, set]));
  const SET_IDS = { [MIXED.id]: QUIZ.map((q) => q.id) };   // question ids per set, in order
  [...QUIZ, ...DAY_QUESTIONS].forEach((q) => (SET_IDS[q.topic] ||= []).push(q.id));
  const setFor = (id) => SETS[id];
  const idsFor = (setId) => SET_IDS[setId] || [];
  const isDaySet = (id) => SETS[id]?.day !== undefined;
  const quizCorrect = (id) => !!saved.quiz[id]?.correct;
  let quiz = null;   // { set, order, index, selected, checked, session }
  let quizPart = saved.quizPart === 'quiz' ? 'quiz' : 'guide';   // which half of a set is showing

  function shuffled(ids) {
    const out = [...ids];
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }

  function startQuiz(setId, order = setId === MIXED.id ? shuffled(idsFor(setId)) : idsFor(setId)) {
    quiz = { set: setId, order, index: 0, selected: null, checked: false, session: {} };
    if (isDaySet(setId)) saved.daySet = setId;
    else if (setId !== REVIEW_SET.id && setId !== MISTAKE_SET.id) saved.quizSet = setId;   // a review batch is rebuilt each time, not reopened
    persist();
    renderQuiz();
  }

  /* Open a topic on its study guide until any of its questions has been
     answered; after that, go straight to the questions. */
  function openTopic(setId) {
    const answered = idsFor(setId).some((id) => saved.quiz[id]);
    setPart(GUIDES[setId] && !answered ? 'guide' : 'quiz', false);
    startQuiz(setId);
  }

  function setPart(part, render = true) {
    quizPart = part;
    saved.quizPart = part;
    persist();
    if (render) renderQuiz();
  }

  function renderGuide(set) {
    const guide = GUIDES[set.id];
    $('guide-intro').innerHTML = guide.intro;
    $('guide-sections').innerHTML = guide.sections.map((s, i) => `<section class="guide-section" id="guide-s${i + 1}"><h3><span class="guide-num" aria-hidden="true">${i + 1}</span><span>${s.title}</span></h3>${s.body}</section>`).join('');
    renderExamples(EXAMPLES[set.id] || []);
    /* Code blocks scroll sideways, so they must be reachable with the keyboard too. */
    document.querySelectorAll('#quiz-guide pre').forEach((pre) => { pre.tabIndex = 0; if (!pre.hasAttribute('aria-label')) pre.setAttribute('aria-label', 'Code example (scrolls sideways)'); });
    /* "On this page": one link per section; buttons, so the URL hash (used by share links) is left alone. */
    const tocItems = guide.sections.map((s, i) => [s.title, `guide-s${i + 1}`]);
    if ((EXAMPLES[set.id] || []).length) tocItems.push(['Examples you can run', 'guide-examples']);
    $('guide-toc').replaceChildren(...tocItems.map(([title, target]) => {
      const li = document.createElement('li');
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'guide-toc-link';
      link.innerHTML = title;
      link.addEventListener('click', () => $(target).scrollIntoView({ behavior: 'smooth', block: 'start' }));
      li.append(link);
      return li;
    }));
    $('guide-tips').innerHTML = guide.tips.map((t) => `<li>${t}</li>`).join('');
    const count = idsFor(set.id).length;
    $('guide-hint').textContent = `${count} questions on ${set.day === undefined ? 'this topic' : 'today\'s material'} follow.`;
    const finished = quiz.index >= quiz.order.length;
    $('guide-start').textContent = finished ? 'Retake the quiz →' : quiz.index > 0 || quiz.checked ? 'Back to the quiz →' : 'Start the quiz →';
  }

  /* Worked examples (examples.js) under a guide: highlighted code, what it
     prints, and a button that runs it in the sandbox. */
  function renderExamples(list) {
    $('guide-examples').hidden = !list.length;
    $('guide-examples-list').replaceChildren(...list.map((ex, i) => {
      const card = document.createElement('article');
      card.className = 'example';
      card.id = `ex-${ex.id}`;
      card.innerHTML = `<div class="example-head"><span class="example-num">Example ${i + 1}</span><h4></h4></div>
        <p class="example-explain">${ex.explain}</p>
        <pre class="example-code"><code>${highlightC(ex.code.replace(/\n$/, ''))}</code></pre>
        <details class="example-output"><summary>Show the output</summary><pre></pre></details>
        <div class="example-actions"></div>`;
      card.querySelector('h4').textContent = ex.title;
      card.querySelector('.example-output pre').textContent = ex.prints;
      card.querySelector('.example-actions').append(makeButton('text-button', 'Open in sandbox and run →', () => openExample(ex)));
      return card;
    }));
  }
  function openExample(ex) {
    if (sandbox.value !== SANDBOX_STARTER && sandbox.value !== ex.code && sandbox.value.trim()
      && !confirm('Replace your sandbox code with this example? Download your sandbox code first if you want to keep it.')) return;
    sandbox.value = ex.code;
    saved.sandbox = ex.code;
    $('sandbox-stdin').value = ex.stdin || '';
    persist();
    showView('sandbox');
    window.scrollTo({ top: 0 });
    runSandbox();
  }

  function buildQuizTopics() {
    $('quiz-topics').replaceChildren(...QUIZ_SETS.map((set) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiz-topic';
      button.dataset.quiz = set.id;
      button.title = set.summary;
      button.innerHTML = '<span></span><small></small>';
      button.querySelector('span').textContent = set.title;
      button.addEventListener('click', () => { openTopic(set.id); focusQuiz(); });
      return button;
    }));
  }

  function renderQuizProgress() {
    const correct = QUIZ.filter((q) => quizCorrect(q.id)).length;
    $('quiz-progress').textContent = `${correct} / ${QUIZ.length}`;
    $('quiz-button-meta').textContent = correct ? `${correct} of ${QUIZ.length} questions answered correctly` : `${QUIZ_TOPICS.length} topics · ${QUIZ.length} questions`;
    $('quiz-topics').querySelectorAll('.quiz-topic').forEach((button) => {
      const ids = idsFor(button.dataset.quiz);
      const done = ids.filter(quizCorrect).length;
      button.classList.toggle('complete', done === ids.length);
      button.setAttribute('aria-pressed', String(!!quiz && quiz.set === button.dataset.quiz));
      button.querySelector('small').textContent = done === ids.length ? '✓' : `${done}/${ids.length}`;
    });
  }

  function renderQuiz() {
    const set = setFor(quiz.set);
    const day = set.day !== undefined;
    const reading = quizPart === 'guide' && !!GUIDES[set.id];
    $('exercise-kicker').textContent = day ? `DAY ${set.day + 1} · ${reading ? 'STUDY GUIDE' : 'QUIZ'}`
      : reading ? 'STUDY GUIDE' : `CONCEPT QUIZ · ${QUIZ.length} QUESTIONS`;
    $('exercise-title').textContent = set.title;
    $('quiz-topics').hidden = day;
    $('quiz-back').hidden = !day;
    $('quiz-parts').hidden = !GUIDES[set.id];
    $('quiz-parts').querySelectorAll('.quiz-part').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.part === (reading ? 'guide' : 'quiz'))));
    $('quiz-guide').hidden = !reading;
    if (reading) {
      $('quiz-question').hidden = true;
      $('quiz-summary').hidden = true;
      renderQuizProgress();
      renderGuide(set);
      return;
    }
    const finished = quiz.index >= quiz.order.length;
    $('quiz-question').hidden = finished;
    $('quiz-summary').hidden = !finished;
    $('quiz-dots').replaceChildren(...quiz.order.map((id, i) => {
      const dot = document.createElement('span');
      dot.className = id in quiz.session ? (quiz.session[id] ? 'right' : 'wrong') : i === quiz.index ? 'current' : '';
      return dot;
    }));
    renderQuizProgress();
    if (finished) { renderQuizSummary(); return; }

    const q = QUESTIONS[quiz.order[quiz.index]];
    $('quiz-position').textContent = `Question ${quiz.index + 1} of ${quiz.order.length}`;
    $('quiz-prompt').innerHTML = q.prompt;
    $('quiz-options').replaceChildren(...q.options.map((text, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiz-option';
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(quiz.selected === i));
      if (quiz.selected === i) button.classList.add('selected');
      if (quiz.checked) {
        button.disabled = true;
        if (i === q.answer) button.classList.add('correct');
        else if (i === quiz.selected) button.classList.add('wrong');
      }
      button.innerHTML = `<span class="quiz-key">${i + 1}</span><span>${text}</span>`;
      button.addEventListener('click', () => chooseOption(i));
      return button;
    }));
    const feedback = $('quiz-feedback');
    feedback.hidden = !quiz.checked;
    if (quiz.checked) {
      const right = quiz.selected === q.answer;
      feedback.className = `quiz-feedback ${right ? 'success' : 'failure'}`;
      $('quiz-verdict').textContent = right ? '✓ Correct' : `✗ Not quite. The answer is ${q.answer + 1}.`;
      $('quiz-explain').innerHTML = q.explain;
    }
    const check = $('quiz-check');
    check.disabled = !quiz.checked && quiz.selected === null;
    check.textContent = !quiz.checked ? 'Check answer' : quiz.index + 1 < quiz.order.length ? 'Next question →' : 'See results →';
  }

  function renderQuizSummary() {
    const total = quiz.order.length;
    const right = quiz.order.filter((id) => quiz.session[id]).length;
    const missed = total - right;
    $('quiz-score').textContent = `${right} / ${total}`;
    $('quiz-summary-title').textContent = right === total ? 'All correct. Nicely done.' : right >= total * 0.7 ? 'Good work.' : 'Worth another pass.';
    $('quiz-summary-text').textContent = missed
      ? `You missed ${missed}. Read the explanations again, then retry just those questions.`
      : 'Now try explaining each answer out loud, as you would in an interview.';
    $('quiz-retry').hidden = !missed;
    $('quiz-retry').textContent = `Retry the ${missed} you missed`;
    const set = setFor(quiz.set);
    if (set.id === REVIEW_SET.id) {
      $('quiz-next-topic').textContent = 'Back to Smart review →';
    } else if (set.id === MISTAKE_SET.id) {
      $('quiz-next-topic').textContent = 'Back to your mistakes →';
    } else if (set.day !== undefined) {
      $('quiz-next-topic').textContent = set.day + 1 < PLAN.length ? `Next: Day ${set.day + 2} →` : 'Back to the training plan →';
    } else {
      const i = QUIZ_SETS.indexOf(set);
      $('quiz-next-topic').textContent = i + 1 < QUIZ_SETS.length ? `Next: ${QUIZ_SETS[i + 1].title} →` : 'Start again →';
    }
    $('quiz-review-guide').hidden = !(missed && GUIDES[quiz.set]);
  }

  /* Move focus into the quiz so Enter checks the answer instead of
     re-pressing whichever button opened it. */
  const focusQuiz = () => $('quiz-panel').focus({ preventScroll: true });

  function chooseOption(i) {
    if (quiz.checked) return;
    quiz.selected = i;
    renderQuiz();
  }

  function checkOrAdvance() {
    if (!quiz || quiz.index >= quiz.order.length) return;
    if (!quiz.checked) {
      if (quiz.selected === null) return;
      const id = quiz.order[quiz.index];
      const right = quiz.selected === QUESTIONS[id].answer;
      quiz.checked = true;
      quiz.session[id] = right;
      saved.quiz[id] = { correct: right || quizCorrect(id), last: right, at: new Date().toISOString() };
      grade(`q:${id}`, right);
      persist();
      renderProgress();   // updates "Last activity"
    } else {
      quiz.index++;
      quiz.selected = null;
      quiz.checked = false;
    }
    renderQuiz();
    $('quiz-check').focus();
  }

  /* ---------------------------------------------------------- learning guide
   * One page summarising every area as "remember" and "understand" lists
   * (notes.js), with links into the full guides and quizzes. */
  function openGuide(setId) {
    setPart('guide', false);
    startQuiz(setId);
    showView(isDaySet(setId) ? 'day' : 'quiz');
    focusQuiz();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function buildNotes() {
    $('notes-intro').innerHTML = NOTES_INTRO;
    $('notes-jump').replaceChildren(...NOTES.map((area) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiz-topic notes-jump-link';
      button.textContent = area.title;
      button.addEventListener('click', () => $(`notes-${area.id}`).scrollIntoView({ behavior: 'smooth', block: 'start' }));
      return button;
    }));
    $('notes-areas').replaceChildren(...NOTES.map((area) => {
      const section = document.createElement('section');
      section.className = 'notes-area';
      section.id = `notes-${area.id}`;
      section.innerHTML = `<div class="notes-area-head"><h3></h3><p></p></div>
        <div class="notes-cols">
          <div class="notes-col notes-remember"><h4>What to remember</h4><ul>${area.remember.map((r) => `<li>${r}</li>`).join('')}</ul></div>
          <div class="notes-col notes-understand"><h4>What to understand</h4><ul>${area.understand.map((u) => `<li><b>${u.title}.</b> ${u.body}</li>`).join('')}</ul></div>
        </div>
        <div class="notes-links"><span>Go deeper:</span></div>`;
      section.querySelector('h3').textContent = area.title;
      section.querySelector('.notes-area-head p').textContent = area.summary;
      const links = section.querySelector('.notes-links');
      const link = (label, setId) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'text-button';
        button.textContent = label;
        button.addEventListener('click', () => openGuide(setId));
        links.append(button);
      };
      area.topics.forEach((id) => link(`${setFor(id).title} guide and quiz`, id));
      area.days.forEach((n) => link(`Day ${n}: ${PLAN[n - 1].title}`, daySetId(n - 1)));
      return section;
    }));
    document.querySelectorAll('.notes-show').forEach((button) => button.addEventListener('click', () => {
      saved.notesShow = button.dataset.show;
      persist();
      renderNotesFilter();
    }));
    renderNotesFilter();
  }

  function renderNotesFilter() {
    const show = ['remember', 'understand'].includes(saved.notesShow) ? saved.notesShow : 'all';
    $('notes-panel').dataset.show = show;
    document.querySelectorAll('.notes-show').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.show === show)));
  }

  /* The workspace shows the open problem, the training plan, the learning
     guide, the concept quiz, the C sandbox, or one plan day's guide and quiz
     ('day', shown in the quiz panel). */
  /* The sidebar item that is highlighted for each view. */
  const NAV_FOR_VIEW = {
    dashboard: 'dashboard-button', report: 'report-button', problem: 'problems-button', quiz: 'quiz-button', day: 'plan-button', plan: 'plan-button',
    review: 'review-button', notes: 'notes-button', mock: 'mock-button', interview: 'interview-button', stories: 'behavioural-button', mistakes: 'mistakes-button', cards: 'cards-button', sandbox: 'sandbox-button', welcome: 'welcome-button',
  };
  const PAGE_TITLES = {
    welcome: ['WELCOME', 'Where would you like to start?'],
    sandbox: ['SANDBOX · NOT CHECKED', 'Write and run any C'],
    mock: ['MOCK INTERVIEW · EMBEDDED SOFTWARE', 'Interview prep test'],
    report: ['PROGRESS REPORT', 'How your preparation is going'],
    stories: ['BEHAVIOURAL QUESTIONS · STAR STORIES', 'Prepare your stories'],
    mistakes: ['MISTAKE NOTEBOOK', 'What went wrong, and why'],
    cards: ['FLASHCARDS · LEARNING GUIDE', 'What to remember'],
  };

  function showView(next) {
    const plan = next === 'plan', inQuiz = next === 'quiz', inDay = next === 'day', inNotes = next === 'notes', inSandbox = next === 'sandbox', inWelcome = next === 'welcome', inMockTest = next === 'mock';
    const inReviewView = next === 'review', inInterview = next === 'interview', inDashboard = next === 'dashboard';
    saved.view = next;
    persist();
    document.body.dataset.view = next;
    Object.values(NAV_FOR_VIEW).forEach((id) => $(id).removeAttribute('aria-current'));
    if (NAV_FOR_VIEW[next]) $(NAV_FOR_VIEW[next]).setAttribute('aria-current', 'page');
    $('dashboard-panel').hidden = !inDashboard;
    $('workspace').hidden = inDashboard;
    if (inDashboard) { document.querySelectorAll('.count-up').forEach((el) => { delete el.dataset.shown; }); renderDashboard(); }
    $('interview-panel').hidden = !inInterview;
    if (inInterview) {
      $('exercise-kicker').textContent = `INTERVIEW PRACTICE · ${INTERVIEW.length} QUESTIONS`;
      $('exercise-title').textContent = 'Answer out loud, then check yourself';
      renderInterview();
    } else stopRecording();
    $('review-panel').hidden = !inReviewView;
    if (inReviewView) {
      $('exercise-kicker').textContent = 'SMART REVIEW · SPACED REPETITION';
      $('exercise-title').textContent = 'What to practise today';
      renderReview();
    }
    $('plan-panel').hidden = !plan;
    $('notes-panel').hidden = !inNotes;
    $('quiz-panel').hidden = !(inQuiz || inDay);
    $('sandbox-panel').hidden = !inSandbox;
    $('welcome-panel').hidden = !inWelcome;
    $('mock-panel').hidden = !inMockTest;
    $('report-panel').hidden = next !== 'report';
    $('behavioural-panel').hidden = next !== 'stories';
    $('mistakes-panel').hidden = next !== 'mistakes';
    if (next === 'mistakes') renderMistakes();
    $('cards-panel').hidden = next !== 'cards';
    if (next === 'cards') renderFlashcards();
    if (next === 'report') renderReport();
    $('exercise-panel').hidden = next !== 'problem';
    renderMock();
    if (PAGE_TITLES[next]) [$('exercise-kicker').textContent, $('exercise-title').textContent] = PAGE_TITLES[next];
    if (inNotes) {
      $('exercise-kicker').textContent = `LEARNING GUIDE · ${NOTES.length} AREAS`;
      $('exercise-title').textContent = 'What to remember and understand';
    }
    if (plan) {
      $('exercise-kicker').textContent = `TRAINING PLAN · ${PLAN.length} DAYS`;
      $('exercise-title').textContent = PLAN_TITLE;
    }
    if (inQuiz) {
      if (quiz && !isDaySet(quiz.set)) renderQuiz();
      else if (!SETS[saved.quizSet] || isDaySet(saved.quizSet)) openTopic(QUIZ_TOPICS[0].id);
      else startQuiz(saved.quizSet);
    }
    if (inDay) {
      if (quiz && isDaySet(quiz.set)) renderQuiz();
      else openTopic(isDaySet(saved.daySet) ? saved.daySet : daySetId(0));
    }
  }

  /* ------------------------------------------------------------ smart review
   * Spaced repetition over quiz questions and solved problems, Leitner style.
   * saved.srs[key] = { box, due, last, lapses }, key 'q:<question>' or
   * 'p:<problem>', dates as local 'YYYY-MM-DD'. Box n waits REVIEW_DAYS[n]
   * days. A clean answer on a due (or new) item moves it up a box; a wrong
   * answer, a problem solved with hints, a timed solve over the target, or
   * "I've forgotten this one" sends it back to box 0 (tomorrow). Answering an
   * item early, before it is due, does not move it up. */
  const REVIEW_DAYS = [1, 3, 7, 16, 35, 90];
  const REVIEW_BATCH = { q: 15, p: 3 };   // one sitting's worth; more appear once these are done
  const pad2 = (n) => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const addDays = (key, n) => { const [y, m, d] = key.split('-').map(Number); return dayKey(new Date(y, m - 1, d + n)); };
  const daysBetween = (a, b) => { const [ya, ma, da] = a.split('-').map(Number), [yb, mb, db] = b.split('-').map(Number); return Math.round((new Date(yb, mb - 1, db) - new Date(ya, ma - 1, da)) / 864e5); };
  const itemExists = (key) => (key.startsWith('q:') ? !!QUESTIONS[key.slice(2)] : !!EXERCISES[key.slice(2)]);

  function logActivity() {
    const today = dayKey();
    saved.activity[today] = (saved.activity[today] || 0) + 1;
    const cutoff = addDays(today, -400);
    Object.keys(saved.activity).forEach((d) => { if (d < cutoff) delete saved.activity[d]; });
  }

  function grade(key, ok) {
    const today = dayKey(), item = saved.srs[key];
    logActivity();
    if (item && ok && item.due > today) return;   // answered early: keep the schedule
    const box = !item ? (ok ? 1 : 0) : ok ? Math.min(item.box + 1, REVIEW_DAYS.length - 1) : 0;
    saved.srs[key] = { box, due: addDays(today, REVIEW_DAYS[box]), last: today, lapses: (item?.lapses || 0) + (ok ? 0 : 1) };
  }

  /* A pass is clean unless hints or the solution were opened (outside a review),
     or a timed attempt ran over the target. */
  function gradeProblem(id, reviewRun) {
    const slow = lastTimed && lastTimed.id === id && lastTimed.seconds > EXERCISES[id].minutes * 60;
    const hinted = !reviewRun && (saved.hints[id] || 0) > 0;
    grade(`p:${id}`, !slow && !hinted);
  }

  /* First run with Smart review: schedule what the learner has already done. */
  function seedReview() {
    if (saved.srsSeeded) return;
    const today = dayKey();
    const fromIso = (iso) => (iso ? dayKey(new Date(iso)) : today);
    Object.entries(saved.quiz).forEach(([id, q]) => {
      if (!QUESTIONS[id] || saved.srs[`q:${id}`]) return;
      const last = fromIso(q.at), box = q.last ? 1 : 0;
      saved.srs[`q:${id}`] = { box, due: q.last ? addDays(last, REVIEW_DAYS[1]) : today, last, lapses: q.last ? 0 : 1 };
    });
    Object.values(saved.results).forEach((r) => {
      if (!r || !r.passed || !EXERCISES[r.exercise] || saved.srs[`p:${r.exercise}`]) return;
      const last = fromIso(r.at), clean = !(saved.hints[r.exercise] > 0);
      saved.srs[`p:${r.exercise}`] = { box: clean ? 1 : 0, due: clean ? addDays(last, REVIEW_DAYS[1]) : today, last, lapses: 0 };
    });
    [...Object.values(saved.quiz), ...Object.values(saved.results)].forEach((r) => {
      if (r && r.at) { const d = fromIso(r.at); saved.activity[d] = (saved.activity[d] || 0) + 1; }
    });
    saved.srsSeeded = true;
    persist();
  }

  /* Due items of one kind ('q' or 'p'), most overdue and least known first. */
  function dueItems(kind, limit = Infinity) {
    const today = dayKey();
    return Object.entries(saved.srs)
      .filter(([key, item]) => key.startsWith(`${kind}:`) && item.due <= today && itemExists(key))
      .sort(([, a], [, b]) => a.due.localeCompare(b.due) || a.box - b.box)
      .slice(0, limit)
      .map(([key]) => key.slice(2));
  }

  function streakDays() {
    let day = dayKey();
    if (!saved.activity[day]) day = addDays(day, -1);   // today not started yet: the streak is still alive
    let n = 0;
    while (saved.activity[day]) { n++; day = addDays(day, -1); }
    return n;
  }

  /* Topics scored 0-100 from the learner's own record: quiz topics by the share
     of answered questions whose last answer was right; problem topics by solved
     cleanly (1), solved with hints or forgotten since (0.5) or tried and not
     solved (0). Topics with fewer than 2 data points are left out. */
  function weakSpots() {
    const spots = [];
    QUIZ_TOPICS.forEach((topic) => {
      const answered = idsFor(topic.id).filter((id) => saved.quiz[id]);
      if (answered.length < 2) return;
      const right = answered.filter((id) => saved.quiz[id].last).length;
      spots.push({ kind: 'quiz', id: topic.id, title: topic.title, score: Math.round((100 * right) / answered.length), detail: `${right} of ${answered.length} answered right last time` });
    });
    TOPICS.forEach((topic) => {
      const tried = ORDER.filter((id) => EXERCISES[id].topic === topic && (saved.results[id] || saved.srs[`p:${id}`]));
      if (tried.length < 2) return;
      const points = tried.map((id) => {
        if (!isSolved(id)) return 0;
        const s = saved.srs[`p:${id}`];
        return s && (s.box === 0 || s.lapses > 0) ? 0.5 : 1;
      });
      const score = Math.round((100 * points.reduce((a, b) => a + b, 0)) / tried.length);
      spots.push({ kind: 'problems', id: topic, title: topic, score, detail: `${tried.filter(isSolved).length} of ${tried.length} tried problems solved` });
    });
    return spots.sort((a, b) => a.score - b.score);
  }

  function renderReviewSummary() {
    const q = dueItems('q').length, p = dueItems('p').length, total = q + p;
    $('review-button-meta').textContent = total ? `${total} due today · ${q} question${q === 1 ? '' : 's'}, ${p} problem${p === 1 ? '' : 's'}` : 'Nothing due · come back tomorrow';
    $('review-button').classList.toggle('has-due', total > 0);
    $('review-badge').hidden = !total;
    $('review-badge').textContent = total > 99 ? '99+' : String(total);
    $('bell-dot').hidden = !total;
    $('bell-button').setAttribute('aria-label', total ? `Smart review: ${total} due today` : 'Smart review: nothing due today');
    $('bell-button').title = total ? `${total} due today in Smart review` : 'Nothing due today in Smart review';
    const streak = streakDays();
    $('streak-count').textContent = `${streak} day${streak === 1 ? '' : 's'}`;
  }

  function startReview(id) {
    if (saved.mock) { alert('Finish the mock interview test first.'); return; }
    if (saved.timer) delete saved.timer;
    saved.review = { id, code: EXERCISES[id].starter, startedAt: Date.now() };
    persist();
    selectExercise(id);
    setPanel('idle', '↻', 'Review: solve it again from the starter', 'No hints this time. Pass the checks to move it to a longer interval; your saved solution is kept and comes back afterwards.');
    editor.focus();
  }

  function endReview(id, message) {
    delete saved.review;
    persist();
    if (active === id && saved.view === 'problem') {
      selectExercise(id);
      if (message) setPanel('idle', '↳', 'Back to your solution', message);
    }
    renderProgress();
  }

  function finishReviewPass(id, result) {
    const s = saved.srs[`p:${id}`], days = s ? daysBetween(dayKey(), s.due) : REVIEW_DAYS[1];
    delete saved.review;
    persist();
    if (active === id) {
      selectExercise(id);
      setPanel('success', '✓', 'Review passed', `${(result.checks || []).length ? `All ${result.checks.length} checks pass. ` : ''}Next review in ${days} day${days === 1 ? '' : 's'}. Your saved solution is back in the editor; compare the two.`, '', '', result.checks || []);
    }
  }

  function renderReview() {
    const today = dayKey();
    const qDue = dueItems('q'), pDue = dueItems('p');
    const qBatch = qDue.slice(0, REVIEW_BATCH.q), pBatch = pDue.slice(0, REVIEW_BATCH.p);
    const scheduled = Object.entries(saved.srs).filter(([key]) => itemExists(key));
    const upcoming = scheduled.filter(([, s]) => s.due > today).map(([, s]) => s.due).sort();
    const doneToday = scheduled.filter(([, s]) => s.last === today).length;
    const streak = streakDays();

    $('review-stats').innerHTML = [
      ['Due today', qDue.length + pDue.length],
      ['Practised today', doneToday],
      ['Streak', `${streak} day${streak === 1 ? '' : 's'}`],
      ['In rotation', scheduled.length],
    ].map(([k, v]) => `<div class="review-stat"><span>${k}</span><b>${v}</b></div>`).join('');

    // the last 28 days as a strip of squares, darker for busier days
    $('review-calendar').replaceChildren(...Array.from({ length: 28 }, (_, i) => {
      const day = addDays(today, i - 27), n = saved.activity[day] || 0;
      const cell = document.createElement('span');
      cell.className = `review-day level-${n === 0 ? 0 : n < 5 ? 1 : n < 15 ? 2 : 3}${day === today ? ' today' : ''}`;
      cell.title = `${new Date(day + 'T12:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}: ${n ? `${n} practised` : 'nothing'}`;
      return cell;
    }));

    const qButton = $('review-start-questions');
    qButton.hidden = !qBatch.length;
    qButton.textContent = `Review ${qBatch.length} question${qBatch.length === 1 ? '' : 's'} →`;
    $('review-questions-note').textContent = qDue.length
      ? `${qDue.length} question${qDue.length === 1 ? ' is' : 's are'} due${qDue.length > qBatch.length ? `; this round takes the ${qBatch.length} most overdue` : ''}.`
      : 'No questions due. Answer quiz questions and the ones you miss come back here.';

    $('review-problems').replaceChildren(...pBatch.map((id) => {
      const s = saved.srs[`p:${id}`], late = daysBetween(s.due, today);
      const button = taskButton('problem-item review-item', EXERCISES[id].title, `${EXERCISES[id].topic} · ${late > 0 ? `${late} day${late === 1 ? '' : 's'} overdue` : 'due today'}${s.lapses ? ' · forgotten before' : ''}`, EXERCISES[id].difficulty, () => startReview(id));
      setTaskState(button, 'problem-item review-item', { cls: 'attempted', mark: '↻', text: 'Due for review' });
      return button;
    }));
    $('review-problems-note').textContent = pDue.length
      ? `Re-solve each from the starter, without hints, in about its target time.${pDue.length > pBatch.length ? ` ${pDue.length - pBatch.length} more after these.` : ''}`
      : 'No problems due. Solved problems come back here after a few days.';

    const caughtUp = !qDue.length && !pDue.length;
    $('review-done').hidden = !caughtUp;
    if (caughtUp) {
      const next = upcoming[0];
      $('review-done-text').textContent = !scheduled.length
        ? 'Nothing to review yet. Solve problems and answer quiz questions; Smart review schedules each one to come back just before you would forget it.'
        : `All caught up. ${next ? `Next review: ${new Date(next + 'T12:00').toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })} (${upcoming.filter((d) => d === next).length} item${upcoming.filter((d) => d === next).length === 1 ? '' : 's'}).` : ''}`;
    }

    const spots = weakSpots().slice(0, 6);
    $('review-weak-empty').hidden = !!spots.length;
    $('review-weak').replaceChildren(...spots.map((s) => {
      const row = document.createElement('div');
      row.className = 'weak-row';
      row.innerHTML = '<div class="weak-text"><b></b><small></small></div><div class="weak-bar"><span></span></div><b class="weak-score"></b><button type="button" class="text-button"></button>';
      row.querySelector('.weak-text b').textContent = `${s.kind === 'quiz' ? 'Quiz' : 'Problems'} · ${s.title}`;
      row.querySelector('small').textContent = s.detail;
      const bar = row.querySelector('.weak-bar span');
      bar.style.width = `${Math.max(3, s.score)}%`;
      bar.dataset.level = s.score < 50 ? 'low' : s.score < 80 ? 'mid' : 'high';
      row.querySelector('.weak-score').textContent = `${s.score}%`;
      const action = row.querySelector('button');
      if (s.kind === 'quiz') {
        action.textContent = 'Study guide →';
        action.addEventListener('click', () => openGuide(s.id));
      } else {
        const ids = ORDER.filter((id) => EXERCISES[id].topic === s.id);
        const target = ids.find((id) => !isSolved(id)) || ids.find((id) => saved.srs[`p:${id}`]?.lapses) || ids[0];
        action.textContent = isSolved(target) ? 'Practise →' : 'Next problem →';
        action.addEventListener('click', () => (isSolved(target) ? startReview(target) : selectExercise(target)));
      }
      return row;
    }));
  }

  $('review-start-questions').addEventListener('click', () => {
    const batch = dueItems('q', REVIEW_BATCH.q);
    if (!batch.length) return;
    setPart('quiz', false);
    startQuiz(REVIEW_SET.id, batch);
    showView('quiz');
    focusQuiz();
    window.scrollTo({ top: 0 });
  });

  /* The next unsolved problem after the active one, wrapping round. */
  function nextProblem() {
    const start = ORDER.indexOf(active);
    for (let step = 1; step < ORDER.length; step++) {
      const id = ORDER[(start + step) % ORDER.length];
      if (!isSolved(id)) return id;
    }
    return null;
  }

  function buildProblemList() {
    const nav = $('problem-list'), select = $('problem-select');
    TOPICS.forEach((topic) => {
      const ids = ORDER.filter((id) => EXERCISES[id].topic === topic);
      if (!ids.length) return;
      const heading = document.createElement('h3');
      heading.textContent = topic;
      nav.append(heading);
      const group = document.createElement('optgroup');
      group.label = topic;
      ids.forEach((id) => {
        const p = EXERCISES[id];
        const button = taskButton('problem-item', p.title, p.summary, p.difficulty, () => selectExercise(id));
        button.dataset.exercise = id;
        nav.append(button);
        const option = document.createElement('option');
        option.value = id;
        option.id = `option-${id}`;
        group.append(option);
      });
      select.append(group);
    });
    select.addEventListener('change', () => selectExercise(select.value));
    $('welcome-count').textContent = ORDER.length;
  }

  const CHECK_MARKS = { pass: '✓', fail: '✗', crash: '!', skipped: '–' };
  const CHECK_NOTES = { crash: 'crashed', skipped: 'did not run' };
  function renderChecklist(checks = []) {
    const list = $('check-list');
    list.replaceChildren(...checks.map(({ label, state }) => {
      const li = document.createElement('li');
      li.className = `check-${state}`;
      const mark = document.createElement('span');
      mark.className = 'check-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = CHECK_MARKS[state] || '–';
      const text = document.createElement('span');
      text.textContent = label;
      li.append(mark, text);
      const note = CHECK_NOTES[state];
      if (note) { const small = document.createElement('small'); small.textContent = ` · ${note}`; li.append(small); }
      const sr = document.createElement('span');
      sr.className = 'visually-hidden';
      sr.textContent = state === 'pass' ? ' (passed)' : state === 'fail' ? ' (failed)' : '';
      li.append(sr);
      return li;
    }));
    list.hidden = !checks.length;
  }

  function setPanel(state, icon, title, message, output = '', compiler = '', checks = []) {
    $('result-panel').className = `result-panel ${state}`;
    $('result-icon').textContent = icon;
    $('result-title').textContent = title;
    $('result-message').textContent = message;
    clearDiagnostics(editor);
    showDiagnostics($('result-output'), output, editor, EXERCISES[active].filename);
    $('result-output').hidden = !output;
    $('result-compiler').textContent = compiler;
    renderChecklist(checks);
  }

  /* The problem and the sandbox each have an output panel; these name its
     elements and the wording that differs between them. */
  const PROBLEM_OUTPUT = {
    panel: 'program-panel', meta: 'program-meta', out: 'program-output', note: 'program-note',
    source: () => [editor, EXERCISES[active].filename],
    error: 'could not build on its own',
    none: 'Your code has no main(), so there is nothing to run. Add one to print values while you work; the checker ignores it.',
  };
  const SANDBOX_OUTPUT = {
    panel: 'sandbox-output-panel', meta: 'sandbox-meta', out: 'sandbox-output', note: 'sandbox-note',
    source: () => [sandbox, SANDBOX_FILE],
    error: 'did not compile',
    none: 'Your code has no main(), so there is nothing to run.',
  };

  function renderProgram(program, view = PROBLEM_OUTPUT) {
    const panel = $(view.panel), out = $(view.out), note = $(view.note);
    const [area, filename] = view.source();
    panel.hidden = !program;
    if (view === SANDBOX_OUTPUT) clearDiagnostics(area);   // the problem's are cleared by setPanel
    if (!program) return;
    panel.className = `program-panel ${program.state}`;
    const meta = {
      ran: `main() exited with code ${program.exitCode} · ${program.ms} ms`,
      error: view.error,
      crash: 'crashed while running',
      none: '',
    };
    $(view.meta).textContent = meta[program.state] || '';
    if (program.state === 'none') {
      note.textContent = view.none;
    } else if (program.state === 'ran' && !program.output.trim()) {
      note.textContent = 'Your program printed nothing.';
    } else {
      note.textContent = '';
    }
    note.hidden = !note.textContent;
    if (program.state === 'error') showDiagnostics(out, program.output, area, filename);
    else out.textContent = program.output;
    out.hidden = !program.output.trim();
  }

  const TITLES = { compile: 'Compilation failed', crash: 'Your program crashed', setup: 'Checker needs setup', timeout: 'Check timed out' };
  function showResult(result) {
    setPanel(result.passed ? 'success' : 'failure', result.passed ? '✓' : '!',
      result.passed ? 'All checks passed' : (TITLES[result.phase] || 'Some checks failed'),
      result.message || 'Check complete.', result.output || '', result.compiler || '', result.checks || []);
    renderProgram(result.program);
  }
  function showChecking() {
    setPanel('idle', '…', 'Compiling and running tests…', 'The compiler runs in your browser. Your source is not uploaded.');
    renderProgram(null);
  }
  function showIdle() {
    setPanel('idle', '↳', 'Ready when you are', 'Run the checks to compile your code and see exactly what passes. Shortcut: Ctrl+Enter (⌘+Enter on Mac).');
    renderProgram(null);
  }

  /* Hints open one at a time; after the last one the solution can be shown.
     Hint text and explanations are trusted HTML from hints.js. */
  function renderHints() {
    const entry = HINTS[active];
    $('hints').hidden = !entry || timerRunning() || inMock(active) || reviewing(active);   // no hints in a timed attempt, mock test or review
    if (!entry) return;
    const shown = Math.min(saved.hints[active] || 0, entry.hints.length + 1);
    const hintsShown = Math.min(shown, entry.hints.length);
    $('hint-list').innerHTML = entry.hints.slice(0, hintsShown).map((h) => `<li>${h}</li>`).join('');
    $('hint-list').hidden = !hintsShown;
    $('hint-button').hidden = hintsShown >= entry.hints.length;
    $('hint-button').textContent = `Show hint ${hintsShown + 1} of ${entry.hints.length}`;
    $('hints-note').textContent = hintsShown < entry.hints.length
      ? 'Reveal one hint at a time. Try each before the next.'
      : 'That is every hint. The solution is there if you need it.';
    const solutionOpen = shown > entry.hints.length;
    $('solution-button').hidden = hintsShown < entry.hints.length || solutionOpen;
    $('solution').hidden = !solutionOpen;
    if (solutionOpen) {
      $('solution-explain').innerHTML = entry.explain;
      $('solution-code').textContent = entry.solution;
    }
  }
  function revealHint() {
    saved.hints[active] = (saved.hints[active] || 0) + 1;
    persist();
    renderHints();
  }

  /* ----------------------------------------------------------- interview mode
   * A timed attempt counts down from the problem's target time and keeps
   * counting past it. Passing the checks stops it and records the time;
   * saved.timer survives a reload, and only one attempt runs at a time. */
  let timerTick = null;
  let lastTimed = null;   // { id, seconds } of the attempt that just finished
  const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const timerRunning = () => !!(saved.timer && saved.timer.id === active);

  function renderTimer() {
    const meta = EXERCISES[active], target = meta.minutes * 60, best = saved.best[active];
    const el = $('timer'), button = $('timer-button');
    clearInterval(timerTick); timerTick = null;
    button.hidden = inMock(active);
    $('exercise-time').textContent = `Aim for about ${meta.minutes} minutes${best ? ` · best ${clock(best)}` : ''}`;
    if (timerRunning()) {
      const { startedAt } = saved.timer;
      const update = () => {
        const left = target - Math.floor((Date.now() - startedAt) / 1000);
        el.textContent = left >= 0 ? `${clock(left)} left` : `${clock(-left)} over`;
        el.className = `timer${left < 0 ? ' over' : ''}`;
      };
      update();
      timerTick = setInterval(update, 1000);
      el.hidden = false;
      button.textContent = 'Stop timer';
    } else if (lastTimed && lastTimed.id === active) {
      const within = lastTimed.seconds <= target;
      el.textContent = `Solved in ${clock(lastTimed.seconds)}${within ? ', within the target' : ', over the target'}`;
      el.className = `timer ${within ? 'done' : 'over'}`;
      el.hidden = false;
      button.textContent = 'Try again, timed';
    } else {
      el.hidden = true;
      button.textContent = 'Start timed attempt';
    }
  }

  function finishTimer(id) {
    const seconds = Math.max(1, Math.round((Date.now() - saved.timer.startedAt) / 1000));
    delete saved.timer;
    saved.best[id] = Math.min(saved.best[id] || Infinity, seconds);
    lastTimed = { id, seconds };
    if (id === active) { renderTimer(); renderHints(); }
  }

  $('timer-button').addEventListener('click', () => {
    if (timerRunning()) {
      delete saved.timer;
    } else {
      const starter = EXERCISES[active].starter;
      if (isCurrentPass(active) && editor.value !== starter) {
        if (!confirm('This problem is already solved, so the timed attempt starts from the starter code. Your current code is replaced; download it first to keep it.')) return;
        editor.value = starter;
        editor.dispatchEvent(new Event('input'));
        showIdle();
      }
      saved.timer = { id: active, startedAt: Date.now() };
      lastTimed = null;
      editor.focus();
    }
    persist();
    renderTimer();
    renderHints();
  });

  /* Each follow-up can open a model answer (answers.js), except during a mock test. */
  function renderFollowups(id) {
    const answers = inMock(id) ? [] : ANSWERS[id] || [];
    $('followups').innerHTML = EXERCISES[id].followups.map((q, i) => `<li>${q}${answers[i] ? `<details class="model-answer"><summary>Model answer</summary><div>${answers[i]}</div></details>` : ''}</li>`).join('');
  }

  function selectExercise(id) {
    active = id;
    saved.active = id;
    showView('problem');
    const meta = EXERCISES[id];
    document.querySelectorAll('.problem-item').forEach((item) => {
      if (item.dataset.exercise === id) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    });
    $('problem-select').value = id;
    $('exercise-kicker').textContent = `PROBLEM ${ORDER.indexOf(id) + 1} OF ${ORDER.length} · ${meta.topic.toUpperCase()}`;
    $('exercise-title').textContent = meta.title;
    $('exercise-difficulty').textContent = meta.difficulty.toUpperCase();
    $('exercise-difficulty').dataset.level = meta.difficulty;
    renderTimer();
    $('exercise-description').textContent = meta.description;
    $('requirements').innerHTML = meta.requirements;
    renderFollowups(id);
    renderHints();
    $('mock-banner').hidden = !inMock(id);
    $('review-banner').hidden = !reviewing(id);
    renderMockClock();
    editor.value = codeFor(id);
    updateLines();
    editor.scrollTop = 0;
    if (pending && pending.exercise === id) showChecking();
    else if (lastResult[id] && lastResult[id].code === editor.value) showResult(lastResult[id]);
    else showIdle();
    $('save-hint').textContent = saved.code[id] ? 'Draft restored from this browser.' : 'Edits stay in this browser until you download them.';
    renderProgress();
  }

  /* ----------------------------------------------------------------- editor
   * Editing clears the compiler's line marks, because the numbers no longer match. */
  editor.addEventListener('input', () => clearDiagnostics(editor));
  sandbox.addEventListener('input', () => clearDiagnostics(sandbox));

  /* Typing updates the draft in memory at once; saving to localStorage and
     redrawing the progress displays wait for a short pause, so each keystroke
     stays cheap. Anything pending is written straight away when the page is
     hidden or closed. */
  let typingTimer = 0;
  const flushTyping = () => {
    if (!typingTimer) return;
    clearTimeout(typingTimer);
    typingTimer = 0;
    persist();
    renderProgress();
  };
  const afterTyping = () => { clearTimeout(typingTimer); typingTimer = setTimeout(() => { typingTimer = 0; persist(); renderProgress(); }, 300); };
  editor.addEventListener('input', () => {
    setDraft(active, editor.value);
    saved.lastEdit = new Date().toISOString();
    $('save-hint').textContent = 'Saved in this browser.';
    afterTyping();
  });
  let sandboxTimer = 0;
  sandbox.addEventListener('input', () => { saved.sandbox = sandbox.value; clearTimeout(sandboxTimer); sandboxTimer = setTimeout(persist, 300); });
  const flushAll = () => { flushTyping(); if (sandboxTimer) { clearTimeout(sandboxTimer); sandboxTimer = 0; persist(); } };
  window.addEventListener('pagehide', flushAll);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushAll(); });

  /* -------------------------------------------------------------- dashboard
   * The home view: a greeting, the problem to continue, three headline
   * numbers, one card per problem topic, what to do next and the last 7 days
   * of practice (saved.activity counts things practised per day). */
  const TOPIC_ART = {
    'Bits and registers': ['01', '#2563eb'], 'Memory and pointers': ['*p', '#7c3aed'], 'Lists and strings': ['[ ]', '#0891b2'],
    'Data and protocols': ['{ }', '#059669'], 'Math and signal processing': ['Σ', '#d97706'], Networking: ['IP', '#0284c7'],
    'Platform and hardware': ['HW', '#475569'], 'State machines': ['FSM', '#db2777'], 'Storage and NAND': ['SSD', '#4f46e5'],
    'Find the bug': ['BUG', '#dc2626'],
  };
  const topicIds = (topic) => ORDER.filter((id) => EXERCISES[id].topic === topic);
  const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
  const duration = (minutes) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`);
  const svgIcon = (name) => `<svg class="ico" aria-hidden="true"><use href="#i-${name}"/></svg>`;

  function topicMark(topic) {
    const [text, color] = TOPIC_ART[topic] || [topic.slice(0, 2).toUpperCase(), '#2563eb'];
    const mark = document.createElement('span');
    mark.className = 'topic-mark';
    mark.style.setProperty('--hue', color);
    mark.textContent = text;
    mark.setAttribute('aria-hidden', 'true');
    return mark;
  }

  function renderDashboard() {
    const hour = new Date().getHours();
    const greeting = hour < 5 ? 'Working late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    $('dash-greeting').innerHTML = `${greeting} <span aria-hidden="true">👋</span>`;
    const solvedCount = ORDER.filter(isSolved).length;
    const dueQ = dueItems('q').length, dueP = dueItems('p').length, due = dueQ + dueP;
    $('dash-sub').textContent = solvedCount === 0 && !Object.keys(saved.quiz).length ? 'Pick a learning path below, or start with the first problem.'
      : due ? `${plural(due, 'review item')} due today. Ready to keep building?` : 'Ready to keep building?';

    /* Continue learning: the open problem and its topic. */
    const p = EXERCISES[active], ids = topicIds(p.topic), done = ids.filter(isSolved).length, pct = Math.round((done / ids.length) * 100);
    $('hero-title').textContent = p.topic;
    $('hero-lesson').textContent = `Current problem: ${p.title}`;
    $('hero-fill').style.width = `${pct}%`;
    $('hero-pct').textContent = `${pct}%`;
    $('hero-meta').textContent = `Problem ${ids.indexOf(active) + 1} of ${ids.length} · ~${p.minutes} min`;
    $('hero-continue-label').textContent = isSolved(active) ? 'Review problem' : saved.code[active] !== undefined ? 'Continue problem' : 'Start problem';
    /* A peek at the open file, highlighted like the editor. */
    const source = (saved.code[active] ?? p.starter ?? '').split('\n').slice(0, 16).join('\n');
    $('hero-file').textContent = p.filename || 'main.c';
    $('hero-code').innerHTML = highlightC(source);

    /* Headline numbers, each with a progress ring. */
    const quizRight = QUIZ.filter((q) => quizCorrect(q.id)).length, streak = streakDays();
    countUp($('dash-solved'), solvedCount);
    $('dash-solved-label').textContent = `of ${ORDER.length} problems solved`;
    countUp($('dash-quiz'), quizRight);
    $('dash-quiz-label').textContent = `of ${QUIZ.length} quiz answers correct`;
    $('dash-streak').textContent = plural(streak, 'day');
    $('ring-solved').style.setProperty('--pct', solvedCount / ORDER.length);
    $('ring-quiz').style.setProperty('--pct', quizRight / QUIZ.length);
    $('ring-streak').style.setProperty('--pct', Math.min(streak, 7) / 7);
    renderHeat();

    /* One card per topic. */
    $('dash-paths').replaceChildren(...TOPICS.filter((topic) => topicIds(topic).length).map((topic) => {
      const tids = topicIds(topic), solved = tids.filter(isSolved).length, share = Math.round((solved / tids.length) * 100);
      const levels = DIFFICULTIES.filter((level) => tids.some((id) => EXERCISES[id].difficulty === level));
      const minutes = tids.reduce((sum, id) => sum + EXERCISES[id].minutes, 0);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'path-card';
      card.innerHTML = `<div class="path-top"><div class="path-text"><b></b><span class="path-level"></span><span class="path-meta">${svgIcon('book')}<span></span></span></div></div>
        <div class="path-progress"><div class="path-track"><span></span></div><b></b></div>`;
      card.querySelector('.path-top').prepend(topicMark(topic));
      card.querySelector('.path-text b').textContent = topic;
      card.querySelector('.path-level').textContent = levels.length > 1 ? `${levels[0]} to ${levels[levels.length - 1]}` : levels[0];
      card.querySelector('.path-meta span').textContent = `${plural(tids.length, 'problem')} · ${duration(minutes)}`;
      card.querySelector('.path-track span').style.width = `${share}%`;
      card.querySelector('.path-progress b').textContent = `${share}%`;
      card.title = `${solved} of ${tids.length} solved · opens the next unsolved problem`;
      card.addEventListener('click', () => { selectExercise(tids.find((id) => !isSolved(id)) || tids[0]); window.scrollTo({ top: 0 }); });
      return card;
    }));

    /* Up next: the few things most worth doing now. */
    const items = [];
    if (due) items.push({ icon: 'review', hue: '#d97706', title: 'Smart review', meta: `${plural(dueQ, 'question')} · ${plural(dueP, 'problem')}`, tag: 'Due today', tagClass: 'warn', go: () => showView('review') });
    const nextDay = PLAN.findIndex((day, d) => dayDone(day, d) < dayTotal(day));
    if (nextDay >= 0) {
      const day = PLAN[nextDay];
      items.push({ icon: 'calendar', hue: '#2563eb', title: `Day ${nextDay + 1}: ${day.title}`, meta: `${dayDone(day, nextDay)} of ${dayTotal(day)} tasks done`, tag: 'Training plan', go: () => showView('plan') });
    }
    const topicLeft = QUIZ_TOPICS.find((t) => !idsFor(t.id).every(quizCorrect));
    if (topicLeft) {
      const tq = idsFor(topicLeft.id);
      items.push({ icon: 'book', hue: '#059669', title: `Quiz: ${topicLeft.title}`, meta: `${tq.filter(quizCorrect).length} of ${tq.length} answered correctly`, tag: 'Study guide', go: () => { showView('quiz'); openTopic(topicLeft.id); focusQuiz(); } });
    }
    const lastMock = saved.mockHistory[0];
    items.push({ icon: 'test', hue: '#7c3aed', title: 'Mock interview test', meta: '10 questions · 2 coding problems',
      tag: saved.mock ? `In progress · ${clock(Math.max(0, mockLeft()))} left` : lastMock ? `Last score ${lastMock.score}%` : 'Not taken yet', tagClass: saved.mock ? 'warn' : '', go: () => showView('mock') });
    const weak = ivWeak().length;
    if (weak) items.push({ icon: 'mic', hue: '#db2777', title: 'Interview answers to rework', meta: `${plural(weak, 'answer')} marked “needs work”`, tag: 'Speak it again', go: () => showView('interview') });
    $('dash-upnext').replaceChildren(...items.slice(0, 4).map((item) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'upnext-item';
      row.innerHTML = `<span class="upnext-icon">${svgIcon(item.icon)}</span><span class="upnext-text"><b></b><small></small><span class="upnext-tag ${item.tagClass || ''}"></span></span>${svgIcon('chevron')}`;
      row.querySelector('.upnext-icon').style.setProperty('--hue', item.hue);
      row.querySelector('b').textContent = item.title;
      row.querySelector('small').textContent = item.meta;
      row.querySelector('.upnext-tag').textContent = item.tag;
      row.addEventListener('click', () => { item.go(); window.scrollTo({ top: 0 }); });
      return row;
    }));

    /* The last 7 days, oldest first, today last. */
    const today = dayKey(), days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
    const counts = days.map((d) => saved.activity[d] || 0), total = counts.reduce((a, b) => a + b, 0);
    const step = Math.max(1, Math.ceil(Math.max(...counts) / 4)), scale = step * 4;
    $('dash-week-total').textContent = plural(total, 'activity', 'activities');
    const axis = [4, 3, 2, 1, 0].map((n) => `<span>${n * step}</span>`).join('');
    $('dash-week').innerHTML = `<div class="week-axis" aria-hidden="true">${axis}</div><div class="week-bars">${days.map((d, i) => {
      const [y, m, dd] = d.split('-').map(Number), name = new Date(y, m - 1, dd).toLocaleDateString([], { weekday: 'short' });
      const h = counts[i] ? Math.max(6, Math.round((counts[i] / scale) * 100)) : 3;
      return `<div class="week-col${d === today ? ' today' : ''}" title="${name}: ${plural(counts[i], 'thing')} practised"><div class="week-bar-wrap"><span class="week-bar${counts[i] ? '' : ' empty'}" style="height:${h}%"></span></div><span class="week-day">${name}</span></div>`;
    }).join('')}</div>`;
    $('dash-week').setAttribute('aria-label', `Practice over the last 7 days: ${days.map((d, i) => `${d}: ${counts[i]}`).join(', ')}`);
  }

  /* ---------------------------------------------------- dashboard effects
   * Count-up numbers, the 20-week "commit history" heatmap, a burst of code
   * glyphs when a fresh check run passes, and a glow that follows the pointer
   * over cards. All motion is skipped under prefers-reduced-motion. */
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Animates from the last shown value; showView('dashboard') clears
     data-shown so the numbers count up again from 0 each visit. */
  function countUp(el, target) {
    const from = Number(el.dataset.shown ?? 0);
    el.dataset.shown = String(target);
    if (from === target || reducedMotion()) { el.textContent = String(target); return; }
    const start = performance.now(), ms = 700;
    const step = (now) => {
      if (el.dataset.shown !== String(target)) return;   // a newer render took over
      const t = Math.min(1, (now - start) / ms), eased = 1 - (1 - t) ** 3;
      el.textContent = String(Math.round(from + (target - from) * eased));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  const HEAT_WEEKS = 20;
  function renderHeat() {
    const today = dayKey(), [y, m, d] = today.split('-').map(Number);
    const monday = (new Date(y, m - 1, d).getDay() + 6) % 7;   // days since Monday
    const first = addDays(today, -monday - (HEAT_WEEKS - 1) * 7);
    let total = 0, active = 0;
    const cells = [];
    for (let i = 0; i < HEAT_WEEKS * 7; i++) {
      const key = addDays(first, i), n = saved.activity[key] || 0, future = key > today;
      total += n; if (n) active++;
      const level = future ? 'future' : n === 0 ? 'hm-0' : n < 3 ? 'hm-1' : n < 6 ? 'hm-2' : n < 10 ? 'hm-3' : 'hm-4';
      cells.push(`<span class="hm-cell ${level}${key === today ? ' today' : ''}"${future ? '' : ` title="${key}: ${plural(n, 'thing')} practised"`} style="--i:${i}"></span>`);
    }
    $('dash-heat').innerHTML = `<div class="hm-grid">${cells.join('')}</div><p class="heat-sum">${plural(total, 'thing')} practised on ${plural(active, 'day')} in the last ${HEAT_WEEKS} weeks</p>`;
    $('dash-heat').setAttribute('aria-label', `Practice over the last ${HEAT_WEEKS} weeks: ${plural(total, 'thing')} on ${plural(active, 'day')}`);
  }

  function celebrate() {
    const panel = $('result-panel');
    panel.classList.remove('just-passed');
    void panel.offsetWidth;   // restart the glow animation
    panel.classList.add('just-passed');
    if (reducedMotion()) return;
    const box = $('run-button').getBoundingClientRect();
    const burst = document.createElement('div');
    burst.className = 'burst';
    burst.setAttribute('aria-hidden', 'true');
    burst.style.left = `${box.left + box.width / 2}px`;
    burst.style.top = `${box.top + box.height / 2}px`;
    const glyphs = ['{', '}', ';', '0', '1', '&&', '<<', '✓', '*p', '0x', '++', '#'];
    for (let i = 0; i < 26; i++) {
      const s = document.createElement('span'), angle = (Math.PI * 2 * i) / 26 + Math.random() * 0.4, dist = 70 + Math.random() * 110;
      s.textContent = glyphs[i % glyphs.length];
      s.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
      s.style.setProperty('--dy', `${Math.sin(angle) * dist - 40}px`);
      s.style.setProperty('--r', `${Math.round(Math.random() * 360 - 180)}deg`);
      s.style.setProperty('--c', `var(--burst-${i % 4})`);
      burst.append(s);
    }
    document.body.append(burst);
    setTimeout(() => burst.remove(), 1200);
  }

  /* A soft light that follows the pointer across cards (.glow and friends). */
  document.addEventListener('pointermove', (e) => {
    const card = e.target.closest?.('.glow, .path-card, .upnext-item, .welcome-path, .iv-start');
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${e.clientX - r.left}px`);
    card.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, { passive: true });

  /* ----------------------------------------------------------------- search
   * The top-bar search finds problems, quiz topics, learning-guide areas,
   * plan days and the main sections. Ctrl+K (⌘K on Mac) focuses it. */
  const SEARCH_ITEMS = [
    ...ORDER.map((id) => { const p = EXERCISES[id]; return { label: p.title, sub: `Problem · ${p.topic} · ${p.difficulty}`, text: `${p.summary} ${id}`, go: () => selectExercise(id) }; }),
    ...QUIZ_TOPICS.map((t) => ({ label: t.title, sub: `Study guide and quiz · ${t.summary}`, go: () => { showView('quiz'); openTopic(t.id); focusQuiz(); } })),
    ...NOTES.map((area) => ({ label: area.title, sub: 'Learning guide', text: area.summary || '', go: () => { showView('notes'); requestAnimationFrame(() => $(`notes-${area.id}`).scrollIntoView({ block: 'start' })); } })),
    ...PLAN.map((day, d) => ({ label: `Day ${d + 1}: ${day.title}`, sub: 'Training plan', text: day.goal || '', go: () => openDay(d) })),
    { label: 'Dashboard', sub: 'Section', go: () => showView('dashboard') },
    { label: 'Progress report', sub: 'Section · charts and CSV export', text: 'graphs statistics stats', go: () => showView('report') },
    { label: 'Smart review', sub: 'Section · spaced repetition', go: () => showView('review') },
    { label: 'Mock interview test', sub: 'Section · timed test', go: () => showView('mock') },
    { label: 'Interview practice run', sub: 'Section · spoken questions', go: () => showView('interview') },
    { label: 'STAR stories', sub: 'Section · behavioural questions', text: 'behavioural star situation task action result', go: () => showView('stories') },
    ...BEHAVIOURAL.map((q) => ({ label: q.question, sub: `STAR story · ${q.group}`, go: () => { showView('stories'); const d = document.querySelector(`details.story[data-story="${q.id}"]`); if (d) { d.open = true; requestAnimationFrame(() => d.scrollIntoView({ block: 'start' })); } } })),
    { label: 'C sandbox', sub: 'Section · run any C', go: () => showView('sandbox') },
    { label: 'Mistakes', sub: 'Section · mistake notebook', text: 'wrong errors notebook', go: () => showView('mistakes') },
    { label: 'Flashcards', sub: 'Section · remember drill', text: 'cards memorise recall', go: () => showView('cards') },
    { label: 'Getting started', sub: 'Section · choose where to start', go: () => showView('welcome') },
  ].map((item) => ({ ...item, haystack: `${item.label} ${item.sub} ${item.text || ''}`.toLowerCase() }));
  let searchHits = [], searchIndex = 0;
  const searchInput = $('search-input'), searchList = $('search-results');

  function closeSearch() {
    searchList.hidden = true;
    searchInput.setAttribute('aria-expanded', 'false');
    searchInput.removeAttribute('aria-activedescendant');
  }
  function renderSearch() {
    const words = searchInput.value.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) { searchHits = []; closeSearch(); return; }
    const first = words[0];
    searchHits = SEARCH_ITEMS.filter((item) => words.every((w) => item.haystack.includes(w)))
      .sort((a, b) => Number(!a.label.toLowerCase().startsWith(first)) - Number(!b.label.toLowerCase().startsWith(first)))
      .slice(0, 8);
    searchIndex = Math.min(searchIndex, Math.max(0, searchHits.length - 1));
    searchList.replaceChildren(...(searchHits.length ? searchHits.map((item, i) => {
      const li = document.createElement('li');
      li.id = `search-hit-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === searchIndex));
      li.innerHTML = '<b></b><small></small>';
      li.querySelector('b').textContent = item.label;
      li.querySelector('small').textContent = item.sub;
      li.addEventListener('mousedown', (e) => { e.preventDefault(); pickSearch(i); });
      return li;
    }) : [Object.assign(document.createElement('li'), { className: 'search-empty', textContent: 'Nothing found. Try a topic such as pointers, NAND or UART.' })]));
    searchList.hidden = false;
    searchInput.setAttribute('aria-expanded', 'true');
    if (searchHits.length) searchInput.setAttribute('aria-activedescendant', `search-hit-${searchIndex}`);
    else searchInput.removeAttribute('aria-activedescendant');
  }
  function pickSearch(i) {
    const item = searchHits[i];
    if (!item) return;
    searchInput.value = '';
    closeSearch();
    searchInput.blur();
    item.go();
    window.scrollTo({ top: 0 });
  }
  searchInput.addEventListener('input', () => { searchIndex = 0; renderSearch(); });
  searchInput.addEventListener('focus', renderSearch);
  searchInput.addEventListener('blur', () => setTimeout(closeSearch, 100));
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!searchHits.length) return;
      searchIndex = (searchIndex + (e.key === 'ArrowDown' ? 1 : searchHits.length - 1)) % searchHits.length;
      renderSearch();
    } else if (e.key === 'Enter') { e.preventDefault(); pickSearch(searchIndex); }
    else if (e.key === 'Escape') { searchInput.value = ''; closeSearch(); searchInput.blur(); }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); searchInput.focus(); searchInput.select(); }
  });
  if (/Mac|iPhone|iPad/.test(navigator.platform)) document.querySelector('.search-keys kbd').textContent = '⌘';

  /* --------------------------------------------------------- progress report
   * A page of charts built from this browser's record: headline numbers, a
   * practice calendar, problems solved over time, progress per topic and
   * difficulty, quiz accuracy per topic, Smart review stages and what falls
   * due, mock test scores and interview self-ratings. Every chart has a
   * hover/focus tooltip and a table view. Charts are drawn at the width they
   * get, so the page redraws on resize. Download CSV exports one row per
   * problem; Print uses the print stylesheet. */
  const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pctOf = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const tipAttr = (value, label) => `data-tip="${esc(value)}" data-tip-label="${esc(label)}" tabindex="0"`;
  const shortDate = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString([], { month: 'short', day: 'numeric' }); };
  const localDay = (iso) => dayKey(new Date(iso));
  const SRS_STAGES = [
    { name: 'Not started', note: 'not answered or solved yet', test: (item) => !item },
    { name: 'Learning', note: 'comes back in 1 to 3 days', test: (item) => !!item && item.box <= 1 },
    { name: 'Reviewing', note: 'comes back in 7 to 16 days', test: (item) => !!item && item.box >= 2 && item.box <= 3 },
    { name: 'Mastered', note: 'comes back in 35 to 90 days', test: (item) => !!item && item.box >= 4 },
  ];
  const IV_PARTS = [
    { id: 'good', name: 'Strong', cls: 'good' },
    { id: 'ok', name: 'Okay', cls: 'warning' },
    { id: 'work', name: 'Needs work', cls: 'critical' },
    { id: 'none', name: 'Not rated yet', cls: 'none' },
  ];

  function chartCard(cls, title, sub, body, table) {
    return `<section class="chart-card ${cls}"><div class="chart-head"><h3>${esc(title)}</h3><p>${esc(sub)}</p></div><div class="chart-body">${body}</div>${table ? `<details class="chart-table"><summary>Show as a table</summary>${table}</details>` : ''}</section>`;
  }
  function tableHtml(head, rows) {
    return `<table><thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td>${esc(c)}</td>` : `<th scope="row">${esc(c)}</th>`)).join('')}</tr>`).join('')}</tbody></table>`;
  }
  const emptyNote = (text) => `<p class="chart-empty">${esc(text)}</p>`;

  /* One row per category: name, a bar on a track, the value. */
  function hbars(rows) {
    return `<div class="hbars">${rows.map((r) => `<div class="hbar" ${tipAttr(r.tip, r.label)}><span class="hbar-label">${esc(r.label)}</span><span class="hbar-track"><span class="hbar-fill" style="width:${r.max ? Math.max(r.value ? 2 : 0, (r.value / r.max) * 100) : 0}%"></span></span><span class="hbar-value">${esc(r.valueText)}</span></div>`).join('')}</div>`;
  }

  /* A tall segmented bar (one whole split into parts) with its legend. */
  function segmented(parts, total, legendNote = (p) => p.note || '') {
    const bar = parts.map((p) => {
      const share = pctOf(p.value, total);
      if (!p.value) return '';
      return `<span class="seg ${p.cls}" style="flex:${p.value}" ${tipAttr(`${p.value} · ${share}%`, p.name)} aria-label="${esc(`${p.name}: ${p.value}, ${share}%`)}">${share >= 9 ? `${share}%` : ''}</span>`;
    }).join('');
    const legend = parts.map((p) => `<li><span class="swatch ${p.cls}"></span><b>${esc(p.name)}</b><small>${esc(p.value)}${legendNote(p) ? ` · ${esc(legendNote(p))}` : ''}</small></li>`).join('');
    return `<div class="seg-bar">${bar || '<span class="seg none" style="flex:1"></span>'}</div><ul class="seg-legend">${legend}</ul>`;
  }

  /* A single-series line (optionally stepped, with an area wash) drawn in px
     at the card's width. points: [{ x, y, tip, label }]. */
  function lineChart(points, { width, height = 230, yMax, ticks, yFormat = (v) => String(v), step = false, area = false, endLabel = true }) {
    const pad = { l: 40, r: 18, t: 14, b: 30 };
    const w = Math.max(280, Math.floor(width)), iw = w - pad.l - pad.r, ih = height - pad.t - pad.b, n = points.length;
    const X = (i) => pad.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
    const Y = (v) => pad.t + ih - (v / yMax) * ih;
    const grid = ticks.map((t) => `<line class="grid" x1="${pad.l}" x2="${w - pad.r}" y1="${Y(t)}" y2="${Y(t)}"/><text class="tick" x="${pad.l - 8}" y="${Y(t) + 4}" text-anchor="end">${esc(yFormat(t))}</text>`).join('');
    const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 78))));
    const xlabels = points.map((p, i) => ((i % every === 0 || i === n - 1) && !(i !== n - 1 && n - 1 - i < every / 2)
      ? `<text class="tick" x="${X(i)}" y="${height - 8}" text-anchor="${i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'}">${esc(p.x)}</text>` : '')).join('');
    let d = '';
    points.forEach((p, i) => {
      if (i === 0) d += `M${X(0)},${Y(p.y)}`;
      else if (step) d += `H${X(i)}V${Y(p.y)}`;
      else d += `L${X(i)},${Y(p.y)}`;
    });
    const wash = area && n > 1 ? `<path class="area" d="${d}V${Y(0)}H${X(0)}Z"/>` : '';
    const dots = !step || n <= 12 ? points.map((p, i) => `<circle class="dot" cx="${X(i)}" cy="${Y(p.y)}" r="4.5"/>`).join('') : '';
    const half = n > 1 ? iw / (n - 1) / 2 : iw / 2;
    const hits = points.map((p, i) => `<g class="pt" ${tipAttr(p.tip, p.label)}><rect class="hit" x="${Math.max(pad.l, X(i) - half)}" y="${pad.t}" width="${Math.min(X(i) + half, w - pad.r) - Math.max(pad.l, X(i) - half)}" height="${ih}"/><line class="guide" x1="${X(i)}" x2="${X(i)}" y1="${pad.t}" y2="${pad.t + ih}"/><circle class="focus-dot" cx="${X(i)}" cy="${Y(p.y)}" r="6"/></g>`).join('');
    const last = points[n - 1];
    const label = endLabel && last ? `<text class="end-label" x="${Math.min(X(n - 1), w - pad.r)}" y="${Math.max(12, Y(last.y) - 12)}" text-anchor="end">${esc(yFormat(last.y))}</text>` : '';
    return `<svg class="line-chart" width="${w}" height="${height}" viewBox="0 0 ${w} ${height}" role="img" aria-label="Line chart; values are in the table below">${grid}<line class="axis" x1="${pad.l}" x2="${w - pad.r}" y1="${Y(0)}" y2="${Y(0)}"/>${wash}<path class="line" d="${d}"/>${dots}${label}${xlabels}${hits}</svg>`;
  }

  /* Vertical bars for a short run of days. */
  function columns(items, height = 150) {
    const top = Math.max(1, ...items.map((i) => i.value));
    return `<div class="cols" style="height:${height}px">${items.map((i) => `<div class="col${i.today ? ' today' : ''}" ${tipAttr(i.tip, i.label)}><span class="col-wrap"><span class="col-bar${i.value ? '' : ' empty'}" style="height:${i.value ? Math.max(5, (i.value / top) * 100) : 2}%"></span></span><span class="col-x">${esc(i.x)}</span></div>`).join('')}</div>`;
  }

  /* The practice calendar: weeks as columns, Monday to Sunday as rows. */
  function heatmap(width) {
    const weeks = Math.max(12, Math.min(53, Math.floor((width - 34) / 17)));
    const today = dayKey(), [ty, tm, td] = today.split('-').map(Number), now = new Date(ty, tm - 1, td);
    const mondayOffset = (now.getDay() + 6) % 7;
    const start = addDays(today, -mondayOffset - (weeks - 1) * 7);
    const counts = Object.entries(saved.activity).filter(([d]) => d >= start).map(([, c]) => c);
    const top = Math.max(1, ...counts), level = (c) => (!c ? 0 : Math.min(4, Math.ceil((c / top) * 4)));
    let cells = '', months = '', lastMonth = -1;
    for (let w = 0; w < weeks; w++) {
      const weekStart = addDays(start, w * 7), m = Number(weekStart.split('-')[1]);
      months += `<span style="grid-column:${w + 1}">${m !== lastMonth ? esc(new Date(Number(weekStart.slice(0, 4)), m - 1, 1).toLocaleDateString([], { month: 'short' })) : ''}</span>`;
      lastMonth = m;
      for (let d = 0; d < 7; d++) {
        const key = addDays(weekStart, d);
        if (key > today) { cells += '<span class="cell future"></span>'; continue; }
        const c = saved.activity[key] || 0;
        cells += `<span class="cell l${level(c)}${key === today ? ' today' : ''}" ${tipAttr(`${c} practised`, shortDate(key))}></span>`;
      }
    }
    const rows = ['Mon', '', 'Wed', '', 'Fri', '', ''].map((n) => `<span>${n}</span>`).join('');
    return `<div class="heat" style="--weeks:${weeks}"><div class="heat-months">${months}</div><div class="heat-days">${rows}</div><div class="heat-cells">${cells}</div></div>
      <div class="heat-legend"><span>Less</span>${[0, 1, 2, 3, 4].map((l) => `<span class="cell l${l}"></span>`).join('')}<span>More</span></div>`;
  }

  function renderReport() {
    const panel = $('report-panel');
    if (panel.hidden) return;
    const width = Math.max(300, $('report-grid').clientWidth);
    const half = width >= 900 ? (width - 20) / 2 - 42 : width - 42;
    const today = dayKey();

    /* Problems */
    const solvedIds = ORDER.filter(isSolved);
    const triedIds = ORDER.filter((id) => !isSolved(id) && (saved.results[id] || (saved.code[id] !== undefined && saved.code[id] !== EXERCISES[id].starter)));
    /* Quiz */
    const answered = QUIZ.filter((q) => saved.quiz[q.id]);
    const lastRight = answered.filter((q) => saved.quiz[q.id].last).length;
    /* Activity */
    const last30 = Array.from({ length: 30 }, (_, i) => addDays(today, -i));
    const daysPractised = last30.filter((d) => saved.activity[d]).length;
    /* Smart review */
    const srsKeys = [...QUIZ.map((q) => `q:${q.id}`), ...ORDER.map((id) => `p:${id}`)];
    const mastered = srsKeys.filter((k) => saved.srs[k] && saved.srs[k].box >= 4).length;
    /* Mock and interview */
    const mocks = [...saved.mockHistory].reverse();
    const bestMock = mocks.length ? Math.max(...mocks.map((m) => m.score)) : null;
    const ivCounts = Object.fromEntries(IV_PARTS.map((p) => [p.id, INTERVIEW.filter((q) => ivRating(q.id) === p.id).length]));

    $('report-intro').textContent = `From this browser's record, as of ${new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`;
    const tiles = [
      ['Problems solved', `${solvedIds.length}`, `of ${ORDER.length} · ${pctOf(solvedIds.length, ORDER.length)}%`],
      ['Quiz accuracy', answered.length ? `${pctOf(lastRight, answered.length)}%` : '–', answered.length ? `last answer right on ${lastRight} of ${answered.length} answered` : 'no questions answered yet'],
      ['Days practised', `${daysPractised}`, `in the last 30 days · streak ${plural(streakDays(), 'day')}`],
      ['Mastered in review', `${mastered}`, `of ${srsKeys.length} questions and problems`],
      ['Best mock score', bestMock === null ? '–' : `${bestMock}%`, mocks.length ? `${plural(mocks.length, 'test')} taken` : 'no tests taken yet'],
      ['Strong interview answers', `${ivCounts.good}`, `of ${INTERVIEW.length} questions`],
    ];
    $('report-tiles').innerHTML = tiles.map(([label, value, note]) => `<div class="report-tile"><span>${esc(label)}</span><b>${esc(value)}</b><small>${esc(note)}</small></div>`).join('');

    const cards = [];

    /* 0. This week against last week */
    cards.push(chartCard('wide', 'This week against last week', 'The last 7 days next to the 7 days before, and your latest mock score next to the previous one', `<div class="compare-row">${compareWeeks()}</div>`));

    /* 1. Practice calendar */
    const activeDays = Object.keys(saved.activity).filter((d) => saved.activity[d]).sort();
    cards.push(chartCard('wide', 'Practice calendar', 'Things practised each day: problems checked, quiz answers and reviews', heatmap(width - 42),
      tableHtml(['Day', 'Things practised'], activeDays.slice(-60).reverse().map((d) => [shortDate(d), saved.activity[d]]))));

    /* 2. Problems solved over time (cumulative) */
    const solvedDay = Object.fromEntries(solvedIds.map((id) => [id, localDay(saved.results[id].at)]));
    if (solvedIds.length) {
      const first = Object.values(solvedDay).sort()[0];
      const span = Math.min(90, Math.max(14, daysBetween(first, today) + 1));
      const startDay = addDays(today, -(span - 1));
      let running = Object.values(solvedDay).filter((d) => d < startDay).length;
      const points = Array.from({ length: span }, (_, i) => {
        const d = addDays(startDay, i), add = Object.values(solvedDay).filter((x) => x === d).length;
        running += add;
        return { x: shortDate(d), y: running, tip: `${running} solved${add ? ` · +${add} that day` : ''}`, label: shortDate(d), day: d, add };
      });
      const yMax = Math.max(4, Math.ceil(running / 4) * 4);
      cards.push(chartCard('', 'Problems solved over time', `Running total over the last ${span} days`,
        lineChart(points, { width: half, yMax, ticks: [0, yMax / 4, yMax / 2, (3 * yMax) / 4, yMax], step: true, area: true }),
        tableHtml(['Day', 'Solved that day', 'Running total'], points.filter((p) => p.add).reverse().map((p) => [p.label, p.add, p.y]))));
    } else {
      cards.push(chartCard('', 'Problems solved over time', 'Running total', emptyNote('Solve a problem and your running total starts here.')));
    }

    /* 3. Problems by topic */
    const topicRows = TOPICS.filter((t) => topicIds(t).length).map((t) => {
      const ids = topicIds(t), s = ids.filter(isSolved).length;
      return { label: t, value: s, max: ids.length, valueText: `${s}/${ids.length}`, tip: `${s} of ${ids.length} solved · ${pctOf(s, ids.length)}%` };
    });
    cards.push(chartCard('', 'Problems by topic', 'Solved out of each topic\'s problems', hbars(topicRows),
      tableHtml(['Topic', 'Solved', 'Problems', 'Share'], topicRows.map((r) => [r.label, r.value, r.max, `${pctOf(r.value, r.max)}%`]))));

    /* 4. Difficulty, and how solved problems were reached */
    const diffRows = DIFFICULTIES.map((level) => {
      const ids = ORDER.filter((id) => EXERCISES[id].difficulty === level), s = ids.filter(isSolved).length;
      return { label: level, value: s, max: ids.length, valueText: `${s}/${ids.length}`, tip: `${s} of ${ids.length} solved · ${pctOf(s, ids.length)}%` };
    });
    const withHelp = solvedIds.filter((id) => (saved.hints[id] || 0) > 0).length;
    const statusParts = [
      { name: 'Solved without hints', value: solvedIds.length - withHelp, cls: 'o4' },
      { name: 'Solved with hints', value: withHelp, cls: 'o3' },
      { name: 'Tried, not solved', value: triedIds.length, cls: 'o2' },
      { name: 'Not started', value: ORDER.length - solvedIds.length - triedIds.length, cls: 'o1' },
    ];
    cards.push(chartCard('', 'Problems by difficulty', 'Solved out of each level, then where all problems stand',
      `${hbars(diffRows)}<div class="chart-sub">All ${ORDER.length} problems</div>${segmented(statusParts, ORDER.length, () => '')}`,
      tableHtml(['Group', 'Problems'], [...diffRows.map((r) => [`${r.label} solved`, `${r.value} of ${r.max}`]), ...statusParts.map((p) => [p.name, p.value])])));

    /* 5. Quiz accuracy by topic */
    const quizRows = QUIZ_TOPICS.map((t) => {
      const ids = idsFor(t.id), right = ids.filter(quizCorrect).length, seen = ids.filter((id) => saved.quiz[id]).length;
      return { label: t.title, value: right, max: ids.length, valueText: `${pctOf(right, ids.length)}%`, tip: `${right} of ${ids.length} answered correctly · ${seen} attempted` };
    });
    cards.push(chartCard('', 'Quiz by topic', 'Questions answered correctly at least once, out of each topic', hbars(quizRows),
      tableHtml(['Topic', 'Correct', 'Questions', 'Share'], quizRows.map((r) => [r.label, r.value, r.max, `${pctOf(r.value, r.max)}%`]))));

    /* 6. Smart review stages and what falls due */
    const stageParts = SRS_STAGES.map((s, i) => ({ ...s, cls: `o${i + 1}`, value: srsKeys.filter((k) => s.test(saved.srs[k])).length }));
    const dueDays = Array.from({ length: 14 }, (_, i) => addDays(today, i));
    const dueCounts = dueDays.map((d, i) => srsKeys.filter((k) => saved.srs[k] && (i === 0 ? saved.srs[k].due <= d : saved.srs[k].due === d)).length);
    const dueItemsCols = dueDays.map((d, i) => ({ x: i === 0 ? 'Today' : i % 3 === 0 ? shortDate(d) : '', value: dueCounts[i], today: i === 0, tip: `${plural(dueCounts[i], 'item')} due${i === 0 ? ' (including overdue)' : ''}`, label: i === 0 ? 'Today' : shortDate(d) }));
    cards.push(chartCard('', 'Smart review', 'Where every question and problem sits in spaced repetition, and what comes back over the next 14 days',
      `${segmented(stageParts, srsKeys.length)}<div class="chart-sub">Due over the next 14 days</div>${columns(dueItemsCols, 130)}`,
      tableHtml(['Stage or day', 'Items'], [...stageParts.map((p) => [p.name, p.value]), ...dueItemsCols.map((c) => [c.label, c.value])])));

    /* 7. Mock test scores */
    if (mocks.length) {
      const points = mocks.map((m) => { const d = shortDate(localDay(m.at)); return { x: d, y: m.score, tip: `${m.score}% · ${m.right ?? '?'} of ${m.questions.length} questions, ${m.problems.filter((id) => m.solved?.[id]).length} of ${m.problems.length} problems`, label: d }; });
      cards.push(chartCard('', 'Mock test scores', `Your last ${plural(mocks.length, 'test')}, oldest first (score out of 100)`,
        lineChart(points, { width: half, yMax: 100, ticks: [0, 25, 50, 75, 100], yFormat: (v) => `${v}%` }),
        tableHtml(['Taken', 'Score', 'Questions right', 'Problems solved'], [...mocks].reverse().map((m) => [shortDate(localDay(m.at)), `${m.score}%`, `${m.right ?? '?'} of ${m.questions.length}`, `${m.problems.filter((id) => m.solved?.[id]).length} of ${m.problems.length}`]))));
    } else {
      cards.push(chartCard('', 'Mock test scores', 'Score out of 100 for each test', emptyNote('Take the mock interview test and your scores are charted here.')));
    }

    /* 8. Interview self-ratings */
    const ivParts = IV_PARTS.map((p) => ({ ...p, value: ivCounts[p.id] }));
    const roundRows = INTERVIEW_ROUNDS.map((r) => {
      const qs = INTERVIEW.filter((q) => q.round === r.id), good = qs.filter((q) => ivRating(q.id) === 'good').length;
      return { label: r.short || r.title || r.id, value: good, max: qs.length, valueText: `${good}/${qs.length}`, tip: `${good} of ${qs.length} rated strong` };
    });
    cards.push(chartCard('', 'Interview answers', 'Your own rating of each spoken answer, then strong answers per round',
      `${segmented(ivParts, INTERVIEW.length, () => '')}<div class="chart-sub">Rated strong, per round</div>${hbars(roundRows)}`,
      tableHtml(['Rating or round', 'Answers'], [...ivParts.map((p) => [p.name, p.value]), ...roundRows.map((r) => [`${r.label}: strong`, `${r.value} of ${r.max}`])])));

    $('report-grid').innerHTML = cards.join('');
  }

  /* One tooltip for every chart mark: [data-tip] holds the value, [data-tip-label] the label. */
  const chartTip = $('chart-tip');
  function showTip(mark, x, y) {
    chartTip.replaceChildren(Object.assign(document.createElement('b'), { textContent: mark.dataset.tip }), Object.assign(document.createElement('span'), { textContent: mark.dataset.tipLabel || '' }));
    chartTip.hidden = false;
    const box = $('report-panel').getBoundingClientRect(), tw = chartTip.offsetWidth, th = chartTip.offsetHeight;
    const left = Math.min(Math.max(8, x - box.left - tw / 2), box.width - tw - 8);
    const top = y - box.top - th - 14 < 0 ? y - box.top + 18 : y - box.top - th - 14;
    chartTip.style.left = `${left}px`;
    chartTip.style.top = `${top}px`;
  }
  $('report-panel').addEventListener('pointermove', (e) => {
    const mark = e.target.closest('[data-tip]');
    if (mark) showTip(mark, e.clientX, e.clientY); else chartTip.hidden = true;
  });
  $('report-panel').addEventListener('pointerleave', () => { chartTip.hidden = true; });
  $('report-panel').addEventListener('focusin', (e) => {
    const mark = e.target.closest('[data-tip]');
    if (!mark) return;
    const r = mark.getBoundingClientRect();
    showTip(mark, r.left + r.width / 2, r.top);
  });
  $('report-panel').addEventListener('focusout', () => { chartTip.hidden = true; });

  let reportResize = 0;
  window.addEventListener('resize', () => { clearTimeout(reportResize); reportResize = setTimeout(renderReport, 150); });

  /* One CSV row per problem. */
  $('report-csv').addEventListener('click', () => {
    const cell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const rows = [['id', 'title', 'topic', 'difficulty', 'status', 'solved_on', 'hints_opened', 'best_time_seconds', 'target_minutes', 'review_stage', 'next_review']];
    ORDER.forEach((id) => {
      const p = EXERCISES[id], r = saved.results[id], s = saved.srs[`p:${id}`];
      const stage = SRS_STAGES.find((st) => st.test(s));
      rows.push([id, p.title, p.topic, p.difficulty, problemState(id).text, isSolved(id) && r?.at ? localDay(r.at) : '', saved.hints[id] || 0, saved.best[id] ?? '', p.minutes, stage.name, s ? s.due : '']);
    });
    downloadFile(rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n', `embedded-c-trainer-report-${dayKey()}.csv`, 'text/csv');
  });
  $('report-print').addEventListener('click', () => window.print());

  /* ----------------------------------------------------------- STAR stories
   * Behavioural questions (behavioural.js). Each question opens to what the
   * interviewer is checking, tips and pitfalls, and four boxes for the
   * learner's own story in STAR form, saved as they type:
   *   saved.stories[id] = { situation, task, action, result, practised }
   * What the learner types is only ever set as a textarea's value. */
  const story = (id) => saved.stories[id] || {};
  const storyParts = (id) => STAR.filter((part) => (story(id)[part.key] || '').trim()).length;
  const storyReady = (id) => storyParts(id) === STAR.length;

  function updateStory(id, field, value) {
    const s = { ...story(id), [field]: value };
    if (!STAR.some((part) => (s[part.key] || '').trim()) && !s.practised) delete saved.stories[id];
    else saved.stories[id] = s;
    persist();
    renderStoriesProgress();
  }
  function storyStatus(id) {
    const n = storyParts(id);
    if (story(id).practised) return '✓ Practised out loud';
    if (n === STAR.length) return 'Story written · practise it out loud';
    return n ? `${n} of ${STAR.length} parts written` : 'Not started';
  }
  function storyCard(q) {
    const details = document.createElement('details');
    details.className = 'story';
    details.dataset.story = q.id;
    details.innerHTML = `<summary><span class="story-question"></span><small class="story-status"></small></summary>
      <div class="story-body">
        <p class="story-why"><b>What they are checking:</b> ${q.why}</p>
        <div class="story-advice">
          <div><h4>Tips</h4><ul>${q.tips.map((t) => `<li>${t}</li>`).join('')}</ul></div>
          <div><h4>Avoid</h4><ul>${q.pitfalls.map((t) => `<li>${t}</li>`).join('')}</ul></div>
        </div>
        <div class="story-star"></div>
        <label class="story-practised"><input type="checkbox"> I have practised this answer out loud, in about 2 minutes</label>
      </div>`;
    details.querySelector('.story-question').textContent = q.question;
    const status = details.querySelector('.story-status');
    const star = details.querySelector('.story-star');
    STAR.forEach((part) => {
      const boxId = `story-${q.id}-${part.key}`;
      const label = document.createElement('label');
      label.htmlFor = boxId;
      label.innerHTML = '<b></b> <span></span>';
      label.querySelector('b').textContent = part.label;
      label.querySelector('span').textContent = part.prompt;
      const box = document.createElement('textarea');
      box.id = boxId;
      box.rows = 3;
      box.value = story(q.id)[part.key] || '';
      box.addEventListener('input', () => { updateStory(q.id, part.key, box.value); status.textContent = storyStatus(q.id); });
      star.append(label, box);
    });
    const practised = details.querySelector('.story-practised input');
    practised.checked = !!story(q.id).practised;
    practised.addEventListener('change', () => { updateStory(q.id, 'practised', practised.checked); status.textContent = storyStatus(q.id); });
    status.textContent = storyStatus(q.id);
    return details;
  }
  function buildStories() {
    $('behavioural-intro').innerHTML = BEHAVIOURAL_INTRO;
    const groups = [...new Set(BEHAVIOURAL.map((q) => q.group))];
    $('behavioural-groups').replaceChildren(...groups.map((group) => {
      const section = document.createElement('section');
      section.className = 'story-group';
      const heading = document.createElement('h3');
      heading.textContent = group;
      section.append(heading, ...BEHAVIOURAL.filter((q) => q.group === group).map(storyCard));
      return section;
    }));
    renderStoriesProgress();
  }
  function renderStoriesProgress() {
    const ready = BEHAVIOURAL.filter((q) => storyReady(q.id)).length;
    const practised = BEHAVIOURAL.filter((q) => story(q.id).practised).length;
    $('behavioural-progress').textContent = `${ready} of ${BEHAVIOURAL.length} stories written · ${practised} practised out loud. Your notes stay in this browser and are included in Export progress.`;
    $('behavioural-button-meta').textContent = ready || practised ? `${ready} of ${BEHAVIOURAL.length} stories written` : `${BEHAVIOURAL.length} questions, answered in STAR form`;
  }

  /* -------------------------------------------------------- mistake notebook
   * Every quiz question whose last answer was wrong, and every problem whose
   * checks still fail or that was solved with the model solution open, in one
   * list with the right answer and a note box for why it went wrong.
   * saved.mistakeNotes[key] = { note, done } with key 'q:<id>' or 'p:<id>';
   * done is when it was marked understood, and a newer mistake brings it back. */
  let mistakeFilter = 'all';
  const makeButton = (className, text, onClick) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = className; b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  };
  const solutionOpened = (id) => (saved.hints[id] || 0) > HINTS[id].hints.length;

  function mistakeItems() {
    const quizItems = Object.entries(saved.quiz)
      .filter(([id, r]) => QUESTIONS[id] && r && r.last === false)
      .map(([id, r]) => ({ key: `q:${id}`, kind: 'quiz', id, at: r.at || '' }));
    const problemItems = ORDER
      .filter((id) => (saved.results[id] && !saved.results[id].passed && !isSolved(id)) || (isSolved(id) && solutionOpened(id)))
      .map((id) => ({ key: `p:${id}`, kind: 'problem', id, at: saved.results[id]?.at || '', why: isSolved(id) ? 'Solved with the model solution open' : 'Checks still failing' }));
    return [...quizItems, ...problemItems]
      .filter((m) => { const n = saved.mistakeNotes[m.key]; return !(n && n.done && n.done >= m.at); })
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  function setMistakeNote(key, patch) {
    const next = { ...(saved.mistakeNotes[key] || {}), ...patch };
    if (!next.note && !next.done) delete saved.mistakeNotes[key];
    else saved.mistakeNotes[key] = next;
    persist();
  }

  function renderMistakeCount() {
    const n = mistakeItems().length;
    $('mistakes-count').textContent = n ? String(n) : '';
  }

  function renderMistakes() {
    const all = mistakeItems();
    const items = all.filter((m) => mistakeFilter === 'all' || m.kind === mistakeFilter);
    const quizIds = all.filter((m) => m.kind === 'quiz').map((m) => m.id);
    document.querySelectorAll('.mistakes-filter .quiz-part').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === mistakeFilter)));
    $('mistakes-practise').hidden = !quizIds.length;
    $('mistakes-practise').textContent = `Practise ${plural(quizIds.length, 'question')} again →`;
    $('mistakes-summary').textContent = all.length
      ? `${plural(quizIds.length, 'quiz question')} and ${plural(all.length - quizIds.length, 'problem')} to look at again. Write down why each one went wrong, then mark it understood.`
      : '';
    $('mistakes-empty').hidden = !!all.length;
    $('mistakes-list').replaceChildren(...items.map((m) => {
      const card = document.createElement('article');
      card.className = `mistake ${m.kind}`;
      card.dataset.key = m.key;
      const note = saved.mistakeNotes[m.key]?.note || '';
      const when = m.at ? dateLabel(m.at) : '';
      if (m.kind === 'quiz') {
        const q = QUESTIONS[m.id], set = setFor(q.topic);
        card.innerHTML = `<div class="mistake-head"><span class="mistake-tag">Quiz · ${esc(set ? set.title : q.topic)}</span><small>${esc(when)}</small></div>
          <div class="mistake-prompt">${q.prompt}</div>
          <p class="mistake-answer"><b>Right answer:</b> ${q.options[q.answer]}</p>
          <p class="mistake-explain">${q.explain}</p>`;
      } else {
        const p = EXERCISES[m.id];
        card.innerHTML = `<div class="mistake-head"><span class="mistake-tag problem">Problem · ${esc(p.topic)}</span><small>${esc(when)}</small></div>
          <div class="mistake-prompt"><b></b></div>
          <p class="mistake-answer">${esc(m.why)}.</p>`;
        card.querySelector('.mistake-prompt b').textContent = p.title;
      }
      const label = document.createElement('label');
      label.className = 'mistake-note';
      label.innerHTML = '<span>Why it went wrong (your note)</span><textarea rows="2"></textarea>';
      const box = label.querySelector('textarea');
      box.value = note;
      box.placeholder = m.kind === 'quiz' ? 'For example: mixed up integer promotion with the usual arithmetic conversions' : 'For example: forgot the wraparound case when the index reaches the end';
      box.addEventListener('input', () => setMistakeNote(m.key, { note: box.value }));
      const actions = document.createElement('div');
      actions.className = 'mistake-actions';
      if (m.kind === 'problem') actions.append(makeButton('text-button', 'Open the problem', () => { selectExercise(m.id); window.scrollTo({ top: 0 }); }));
      actions.append(makeButton('text-button', 'Mark as understood', () => {
        setMistakeNote(m.key, { done: new Date().toISOString() });
        renderMistakes();
        renderMistakeCount();
      }));
      card.append(label, actions);
      return card;
    }));
  }
  document.querySelectorAll('.mistakes-filter .quiz-part').forEach((b) => b.addEventListener('click', () => { mistakeFilter = b.dataset.filter; renderMistakes(); }));
  $('mistakes-practise').addEventListener('click', () => {
    const ids = mistakeItems().filter((m) => m.kind === 'quiz').map((m) => m.id);
    if (!ids.length) return;
    setPart('quiz', false);
    startQuiz(MISTAKE_SET.id, ids);
    showView('quiz');
    focusQuiz();
    window.scrollTo({ top: 0 });
  });

  /* ------------------------------------------------------------- flashcards
   * One card per "remember" line in the learning guide (notes.js). A line
   * written as "Label: fact" asks for the fact; otherwise its first code or
   * bold term is blanked out. Rating a card schedules it like Smart review:
   * Knew it moves it out (1, 3, 7, 16, 35, 90 days), Didn't know brings it
   * back later in the session and tomorrow. saved.cards[id] = { box, due }. */
  const CARD_DAYS = [1, 3, 7, 16, 35, 90];
  const CARDS = NOTES.flatMap((area) => area.remember.map((html, i) => {
    const id = `${area.id}-${i}`;
    const labelled = /^([^<:]{3,60}):\s+([\s\S]+)$/.exec(html);
    if (labelled) return { id, area, mode: 'Recall the details', front: `<b>${labelled[1]}</b>`, back: labelled[2] };
    const term = /<(code|b)>([\s\S]*?)<\/\1>/.exec(html);
    if (term) return { id, area, mode: 'Fill the gap', front: html.replace(term[0], '<span class="cloze">?</span>'), back: html.replace(term[0], `<mark>${term[0]}</mark>`) };
    const words = html.split(' '), cut = Math.max(3, Math.ceil(words.length * 0.45));
    return { id, area, mode: 'Finish the sentence', front: `${words.slice(0, cut).join(' ')} …`, back: html };
  }));
  const CARD_BY_ID = Object.fromEntries(CARDS.map((c) => [c.id, c]));
  const cardDue = (id) => !saved.cards[id] || saved.cards[id].due <= dayKey();
  let deck = null;   // { order: [ids], index, shown, known, again }
  let cardArea = 'all';

  function buildFlashcards() {
    const select = $('cards-area');
    select.replaceChildren(new Option(`All areas (${CARDS.length} cards)`, 'all'), ...NOTES.map((a) => new Option(`${a.title} (${a.remember.length})`, a.id)));
    select.addEventListener('change', () => { cardArea = select.value; deck = null; renderFlashcards(); });
  }
  function startDeck(onlyDue) {
    const pool = CARDS.filter((c) => cardArea === 'all' || c.area.id === cardArea).filter((c) => !onlyDue || cardDue(c.id));
    deck = { order: shuffle(pool.map((c) => c.id)).slice(0, 20), index: 0, shown: false, known: 0, again: 0 };
    renderFlashcards();
  }
  function rateCard(knew) {
    const id = deck.order[deck.index], item = saved.cards[id];
    const box = knew ? Math.min((item ? item.box + 1 : 1), CARD_DAYS.length - 1) : 0;
    saved.cards[id] = { box, due: addDays(dayKey(), knew ? CARD_DAYS[box] : 1) };
    logActivity();
    persist();
    if (knew) deck.known++;
    else { deck.again++; if (deck.order.indexOf(id, deck.index + 1) < 0) deck.order.push(id); }
    deck.index++;
    deck.shown = false;
    renderFlashcards();
  }
  function renderFlashcards() {
    const pool = CARDS.filter((c) => cardArea === 'all' || c.area.id === cardArea);
    const due = pool.filter((c) => cardDue(c.id)).length, known = pool.filter((c) => saved.cards[c.id] && saved.cards[c.id].box >= 2).length;
    $('cards-stats').textContent = `${plural(due, 'card')} due · ${known} of ${pool.length} well known (seen 2 or more times in a row)`;
    $('cards-meta').textContent = `${plural(CARDS.filter((c) => cardDue(c.id)).length, 'card')} due`;
    const running = deck && deck.index < deck.order.length;
    $('cards-start').hidden = running;
    $('cards-start-due').textContent = due ? `Study the ${plural(Math.min(due, 20), 'due card')} →` : 'Nothing due · study anyway →';
    $('cards-card').hidden = !running;
    $('cards-done').hidden = !(deck && !running);
    if (deck && !running) {
      $('cards-done-text').textContent = deck.order.length ? `Session done: ${deck.known} known, ${deck.again} to see again.` : 'No cards to study in this area right now.';
      return;
    }
    if (!running) return;
    const card = CARD_BY_ID[deck.order[deck.index]];
    $('cards-position').textContent = `Card ${deck.index + 1} of ${deck.order.length} · ${card.area.title}`;
    $('cards-mode').textContent = card.mode;
    $('cards-front').innerHTML = card.front;
    $('cards-back').innerHTML = card.back;
    $('cards-back').hidden = !deck.shown;
    $('cards-show').hidden = deck.shown;
    $('cards-rate').hidden = !deck.shown;
  }
  $('cards-start-due').addEventListener('click', () => startDeck(CARDS.some((c) => (cardArea === 'all' || c.area.id === cardArea) && cardDue(c.id))));
  $('cards-start-all').addEventListener('click', () => startDeck(false));
  $('cards-again').addEventListener('click', () => { deck = null; renderFlashcards(); });
  $('cards-show').addEventListener('click', () => { deck.shown = true; renderFlashcards(); $('cards-knew').focus(); });
  $('cards-knew').addEventListener('click', () => rateCard(true));
  $('cards-missed').addEventListener('click', () => rateCard(false));
  /* Keys: Space shows the answer, 1 = didn't know, 2 = knew it. */
  document.addEventListener('keydown', (e) => {
    if (saved.view !== 'cards' || !deck || deck.index >= deck.order.length || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest('input, textarea, select')) return;
    if (!deck.shown && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); deck.shown = true; renderFlashcards(); }
    else if (deck.shown && e.key === '1') { e.preventDefault(); rateCard(false); }
    else if (deck.shown && e.key === '2') { e.preventDefault(); rateCard(true); }
  });

  /* ---------------------------------------------------- report: this vs last week
   * Four side-by-side numbers for the last 7 days against the 7 before, plus
   * the latest mock score against the previous one. */
  function compareWeeks() {
    const today = dayKey(), inRange = (key, from, to) => key >= from && key <= to;
    const thisFrom = addDays(today, -6), lastFrom = addDays(today, -13), lastTo = addDays(today, -7);
    const sumActivity = (from, to) => Object.entries(saved.activity).filter(([d]) => inRange(d, from, to)).reduce((n, [, c]) => n + c, 0);
    const daysActive = (from, to) => Object.entries(saved.activity).filter(([d, c]) => c && inRange(d, from, to)).length;
    const solvedIn = (from, to) => ORDER.filter((id) => isSolved(id) && saved.results[id]?.at && inRange(localDay(saved.results[id].at), from, to)).length;
    const quizIn = (from, to) => Object.values(saved.quiz).filter((r) => r && r.at && inRange(localDay(r.at), from, to)).length;
    const rows = [
      ['Things practised', sumActivity(thisFrom, today), sumActivity(lastFrom, lastTo)],
      ['Days practised', daysActive(thisFrom, today), daysActive(lastFrom, lastTo)],
      ['Problems solved', solvedIn(thisFrom, today), solvedIn(lastFrom, lastTo)],
      ['Quiz questions answered', quizIn(thisFrom, today), quizIn(lastFrom, lastTo)],
    ];
    const mocks = saved.mockHistory;   // newest first
    if (mocks.length) rows.push(['Mock score', mocks[0].score, mocks.length > 1 ? mocks[1].score : null, '%', 'latest vs previous test']);
    return rows.map(([label, now, before, unit = '', note = 'last 7 days vs the 7 before']) => {
      const diff = before === null ? null : now - before;
      const dir = diff === null || diff === 0 ? 'same' : diff > 0 ? 'up' : 'down';
      const text = diff === null ? 'first test' : diff === 0 ? 'no change' : `${diff > 0 ? '▲' : '▼'} ${Math.abs(diff)}${unit} vs ${before}${unit}`;
      return `<div class="compare-tile" ${tipAttr(`${now}${unit} now · ${before === null ? '–' : `${before}${unit}`} before`, `${label}: ${note}`)}><span>${esc(label)}</span><b>${esc(`${now}${unit}`)}</b><small class="delta ${dir}">${esc(text)}</small><small class="compare-note">${esc(note)}</small></div>`;
    }).join('');
  }

  /* ---------------------------------------------------------------- buttons */
  $('next-button').addEventListener('click', () => {
    const next = nextProblem();
    if (next) { selectExercise(next); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  });

  $('run-button').addEventListener('click', runCheck);

  $('hint-button').addEventListener('click', revealHint);
  $('solution-button').addEventListener('click', revealHint);
  $('solution-hide').addEventListener('click', () => {
    saved.hints[active] = HINTS[active].hints.length;
    persist();
    renderHints();
  });
  $('solution-load').addEventListener('click', () => {
    const { solution } = HINTS[active];
    if (editor.value !== solution && !confirm('Replace your code with the model solution? Download your draft first if you want to keep it.')) return;
    editor.value = solution;
    editor.dispatchEvent(new Event('input'));   // saves the draft, as typing would
    renderProgram(null);
    setPanel('idle', '↳', 'Solution loaded', 'Run the checks to see it pass, then try rewriting it from memory.');
    editor.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });

  /* The sidebar collapses to an icon rail on wide screens; the choice is
     remembered, and index.html restores it before the first paint. Labels stay
     in the page for screen readers and show as tooltips while collapsed. */
  const NAV_KEY = 'embedded-c-trainer-nav';
  function applyNavState(collapsed) {
    document.documentElement.toggleAttribute('data-nav', collapsed);
    if (collapsed) document.documentElement.dataset.nav = 'collapsed';
    const toggle = $('nav-collapse'), label = collapsed ? 'Expand the sidebar' : 'Collapse the sidebar';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    document.querySelectorAll('.sidenav .nav-item').forEach((item) => {
      if (collapsed) item.title = item.querySelector('.nav-label').textContent;
      else item.removeAttribute('title');
    });
  }
  $('nav-collapse').addEventListener('click', () => {
    const collapsed = document.documentElement.dataset.nav !== 'collapsed';
    try { localStorage.setItem(NAV_KEY, collapsed ? 'collapsed' : 'open'); } catch (_) {}
    applyNavState(collapsed);
  });
  applyNavState(document.documentElement.dataset.nav === 'collapsed');

  /* Each sidebar item opens its view and scrolls to the top. */
  const toggleView = (view, then = () => {}) => () => {
    showView(view);
    window.scrollTo({ top: 0 });
    then();
  };
  $('dashboard-button').addEventListener('click', toggleView('dashboard'));
  $('report-button').addEventListener('click', toggleView('report'));
  $('behavioural-button').addEventListener('click', toggleView('stories'));
  $('mistakes-button').addEventListener('click', toggleView('mistakes'));
  $('cards-button').addEventListener('click', toggleView('cards'));
  $('dash-report').addEventListener('click', toggleView('report'));
  $('problems-button').addEventListener('click', () => { selectExercise(active); window.scrollTo({ top: 0 }); });
  $('bell-button').addEventListener('click', toggleView('review'));
  $('dash-see-all').addEventListener('click', toggleView('review'));
  $('dash-explore').addEventListener('click', toggleView('quiz', focusQuiz));
  $('hero-continue').addEventListener('click', () => { selectExercise(active); window.scrollTo({ top: 0 }); $('code-editor').focus({ preventScroll: true }); });
  $('plan-button').addEventListener('click', toggleView('plan'));
  $('quiz-button').addEventListener('click', toggleView('quiz', focusQuiz));
  $('notes-button').addEventListener('click', toggleView('notes', () => window.scrollTo({ top: 0 })));
  $('sandbox-button').addEventListener('click', toggleView('sandbox', () => sandbox.focus()));
  $('mock-button').addEventListener('click', toggleView('mock', () => window.scrollTo({ top: 0 })));
  $('review-button').addEventListener('click', toggleView('review', () => window.scrollTo({ top: 0 })));
  $('interview-button').addEventListener('click', toggleView('interview', () => window.scrollTo({ top: 0 })));
  $('review-forgot').addEventListener('click', () => {
    const id = saved.review && saved.review.id;
    if (!id) return;
    grade(`p:${id}`, false);
    endReview(id, 'Marked to practise again tomorrow. Your saved solution is back in the editor; read it through once more.');
  });
  $('review-stop').addEventListener('click', () => { if (saved.review) endReview(saved.review.id, 'Review stopped. Your saved solution is back in the editor.'); });
  $('welcome-button').addEventListener('click', toggleView('welcome', () => window.scrollTo({ top: 0, behavior: 'smooth' })));

  /* Each path on the welcome page opens the part of the site that fits it. */
  const WELCOME_PATHS = {
    learn: () => { showView('quiz'); focusQuiz(); },
    problems: () => { selectExercise(ORDER[0]); $('code-editor').focus(); },
    plan: () => showView('plan'),
    storage: () => { showView('quiz'); openTopic('nand'); focusQuiz(); },
    sandbox: () => { showView('sandbox'); sandbox.focus(); },
    interview: () => { showView('interview'); window.scrollTo({ top: 0 }); },
  };
  document.querySelectorAll('.welcome-path').forEach((button) => button.addEventListener('click', () => {
    WELCOME_PATHS[button.dataset.path]();
    window.scrollTo({ top: 0 });
  }));
  $('quiz-back').addEventListener('click', () => showView('plan'));

  $('quiz-check').addEventListener('click', checkOrAdvance);
  $('quiz-retry').addEventListener('click', () => startQuiz(quiz.set, quiz.order.filter((id) => !quiz.session[id])));
  $('quiz-next-topic').addEventListener('click', () => {
    const set = setFor(quiz.set);
    if (set.id === REVIEW_SET.id) { showView('review'); window.scrollTo({ top: 0 }); return; }
    if (set.id === MISTAKE_SET.id) { showView('mistakes'); window.scrollTo({ top: 0 }); return; }
    if (set.day !== undefined) {
      if (set.day + 1 < PLAN.length) openDay(set.day + 1);
      else showView('plan');
      return;
    }
    const i = QUIZ_SETS.indexOf(set);
    openTopic(QUIZ_SETS[(i + 1) % QUIZ_SETS.length].id);
    focusQuiz();
  });
  $('quiz-review-guide').addEventListener('click', () => { setPart('guide'); focusQuiz(); });
  $('quiz-parts').querySelectorAll('.quiz-part').forEach((b) => b.addEventListener('click', () => setPart(b.dataset.part)));
  $('guide-start').addEventListener('click', () => {
    setPart('quiz', false);
    if (quiz.index >= quiz.order.length) startQuiz(quiz.set);   // finished: start afresh
    else renderQuiz();
    focusQuiz();
    $('quiz-panel').scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  /* In the quiz, keys 1-9 choose an option and Enter checks or moves on. */
  document.addEventListener('keydown', (event) => {
    if (!['quiz', 'day'].includes(saved.view) || !quiz || !$('quiz-guide').hidden || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest('input, textarea, select')) return;
    if (/^[1-9]$/.test(event.key) && quiz.index < quiz.order.length) {
      const i = Number(event.key) - 1;
      if (i < QUESTIONS[quiz.order[quiz.index]].options.length) { event.preventDefault(); chooseOption(i); }
    } else if (event.key === 'Enter' && !event.target.closest('button')) {
      event.preventDefault();
      checkOrAdvance();
    }
  });

  $('reset-button').addEventListener('click', () => {
    const starter = EXERCISES[active].starter;
    if (editor.value !== starter && !confirm('Replace your draft with the starter code? Your current code for this exercise will be lost. Download it first if you want to keep it.')) return;
    editor.value = starter;
    setDraft(active, starter);
    delete saved.results[active];
    delete lastResult[active];
    persist(); updateLines(); renderProgress();
    renderProgram(null);
    setPanel('idle', '↳', 'Starter restored', 'Your saved draft for this exercise was replaced with the starter code.');
  });

  function downloadFile(text, filename, type = 'text/x-c') {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);   // revoking immediately can cancel the download in Firefox
  }
  $('download-button').addEventListener('click', () => downloadFile(editor.value, EXERCISES[active].filename));

  /* --------------------------------------------------------- mock interview
   * A timed test: concept questions from the quiz, then coding problems run
   * through the normal checker. saved.mock holds the test in progress:
   *   { startedAt, limit (s), questions: [ids], answers: {id: option},
   *     problems: [ids], solved: {id: true}, code: {id: draft} }
   * Finishing scores it, adds it to saved.mockHistory and deletes saved.mock. */
  const MOCK_QUESTIONS = 10;
  const MOCK_QUIZ_WEIGHT = 40, MOCK_CODE_WEIGHT = 60;
  const MOCK_SKIP_TOPICS = ['Networking', 'Storage and NAND'];   // the test is for general embedded roles
  const MOCK_SKIP_QUIZ = ['networking', 'nand', 'storage_if'];
  let mockView = 'intro';                 // which part of the panel shows when no test is running

  const shuffle = (items) => {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };

  /* Questions are dealt round-robin across topics so one test covers many. */
  function pickMockQuestions() {
    const byTopic = {};
    shuffle(QUIZ.filter((q) => !MOCK_SKIP_QUIZ.includes(q.topic))).forEach((q) => (byTopic[q.topic] ||= []).push(q.id));
    const topics = shuffle(Object.keys(byTopic)), picked = [];
    while (picked.length < MOCK_QUESTIONS && topics.some((t) => byTopic[t].length)) {
      topics.forEach((t) => { if (picked.length < MOCK_QUESTIONS && byTopic[t].length) picked.push(byTopic[t].pop()); });
    }
    return picked;
  }

  /* One easier and one harder problem from different topics, unsolved ones first. */
  function pickMockProblems() {
    const pool = (levels) => shuffle(ORDER.filter((id) => levels.includes(EXERCISES[id].difficulty) && !MOCK_SKIP_TOPICS.includes(EXERCISES[id].topic)))
      .sort((a, b) => Number(isSolved(a)) - Number(isSolved(b)));
    const first = pool(['Easy', 'Medium'])[0];
    const second = pool(['Medium', 'Hard']).find((id) => id !== first && EXERCISES[id].topic !== EXERCISES[first].topic);
    return [first, second].filter(Boolean);
  }

  const mockLimit = (problems) => Math.ceil((10 + problems.reduce((sum, id) => sum + EXERCISES[id].minutes, 0)) / 5) * 5 * 60;
  const mockLeft = () => saved.mock.limit - Math.floor((Date.now() - saved.mock.startedAt) / 1000);

  function startMock() {
    const problems = pickMockProblems();
    saved.mock = { startedAt: Date.now(), limit: mockLimit(problems), questions: pickMockQuestions(), answers: {}, problems, solved: {}, code: {} };
    persist();
    renderMock();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function finishMock() {
    const m = saved.mock;
    if (!m) return;
    const right = m.questions.filter((id) => m.answers[id] === QUESTIONS[id].answer).length;
    const passed = m.problems.filter((id) => m.solved[id]).length;
    const score = Math.round(MOCK_QUIZ_WEIGHT * right / m.questions.length + MOCK_CODE_WEIGHT * passed / Math.max(1, m.problems.length));
    saved.mockHistory.unshift({
      at: new Date().toISOString(), score, right, questions: m.questions, answers: m.answers,
      problems: m.problems, solved: m.solved, seconds: Math.min(m.limit, Math.round((Date.now() - m.startedAt) / 1000)), limit: m.limit,
    });
    saved.mockHistory.length = Math.min(saved.mockHistory.length, 10);
    m.questions.forEach((id) => { if (id in m.answers) grade(`q:${id}`, m.answers[id] === QUESTIONS[id].answer); });   // test answers feed Smart review too
    delete saved.mock;
    mockView = 'result';
    persist();
    if (EXERCISES[active] && saved.view === 'problem') selectExercise(active);   // back to the learner's own draft
    renderMock();
    renderProgress();
  }

  /* The countdown in the test bar and on a test problem's banner. */
  function renderMockClock() {
    $('mock-button-meta').textContent = saved.mock ? `In progress · ${clock(Math.max(0, mockLeft()))} left` : 'Timed questions and coding, scored';
    if (!saved.mock) return;
    const left = Math.max(0, mockLeft());
    $('mock-timer').textContent = `${clock(left)} left`;
    $('mock-timer').className = `timer${left < 120 ? ' over' : ''}`;
    $('mock-banner-timer').textContent = `${clock(left)} left`;
    const answered = saved.mock.questions.filter((id) => saved.mock.answers[id] !== undefined).length;
    const passed = saved.mock.problems.filter((id) => saved.mock.solved[id]).length;
    $('mock-status').textContent = `${answered}/${saved.mock.questions.length} answered · ${passed}/${saved.mock.problems.length} coding passed`;
  }
  setInterval(() => {
    if (!saved.mock) return;
    if (mockLeft() <= 0) finishMock();
    else renderMockClock();
  }, 1000);

  function questionOptions(q, { selected, reveal, onChoose }) {
    const options = document.createElement('div');
    options.className = 'quiz-options';
    options.setAttribute('role', 'radiogroup');
    options.append(...q.options.map((text, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiz-option';
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(selected === i));
      if (selected === i) button.classList.add('selected');
      if (reveal) {
        button.disabled = true;
        if (i === q.answer) button.classList.add('correct');
        else if (i === selected) button.classList.add('wrong');
      }
      button.innerHTML = `<span class="quiz-key">${i + 1}</span><span>${text}</span>`;
      if (onChoose) button.addEventListener('click', () => onChoose(i));
      return button;
    }));
    return options;
  }

  function renderMock() {
    renderMockClock();
    const m = saved.mock;
    $('mock-intro').hidden = !!m || mockView !== 'intro';
    $('mock-run').hidden = !m;
    $('mock-result').hidden = !!m || mockView !== 'result' || !saved.mockHistory.length;
    if (!m && mockView === 'result' && !saved.mockHistory.length) $('mock-intro').hidden = false;
    if (m) renderMockRun(m);
    else if (!$('mock-result').hidden) renderMockResult(saved.mockHistory[0]);
    else renderMockIntro();
  }

  function renderMockIntro() {
    const history = saved.mockHistory;
    if (!history.length) { $('mock-history').replaceChildren(); return; }
    $('mock-history').innerHTML = `<table class="mock-history"><thead><tr><th>DATE</th><th>SCORE</th><th>QUESTIONS</th><th>CODING</th><th>TIME</th></tr></thead><tbody>${
      history.map((h) => `<tr><td>${dateLabel(h.at)}</td><td><b>${h.score}%</b></td><td>${h.right} / ${h.questions.length}</td><td>${h.problems.filter((id) => h.solved[id]).length} / ${h.problems.length}</td><td>${clock(h.seconds)}</td></tr>`).join('')
    }</tbody></table>`;
  }

  function renderMockRun(m) {
    $('mock-questions').replaceChildren(...m.questions.map((id) => {
      const q = QUESTIONS[id], li = document.createElement('li');
      const prompt = document.createElement('div');
      prompt.className = 'quiz-prompt';
      prompt.innerHTML = q.prompt;
      li.append(prompt, questionOptions(q, {
        selected: m.answers[id],
        onChoose: (i) => { m.answers[id] = i; persist(); renderMockRun(m); renderMockClock(); },
      }));
      return li;
    }));
    $('mock-problems').replaceChildren(...m.problems.map((id, i) => {
      const p = EXERCISES[id], card = document.createElement('div');
      card.className = `mock-problem${m.solved[id] ? ' passed' : ''}`;
      card.innerHTML = `<small>PROBLEM ${i + 1} · ${p.difficulty.toUpperCase()} · ABOUT ${p.minutes} MIN</small><b></b><small></small>`;
      card.querySelector('b').textContent = p.title;
      card.querySelectorAll('small')[1].textContent = m.solved[id] ? '✓ All checks passed' : p.summary;
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'next-button';
      open.textContent = m.solved[id] ? 'Review the code' : 'Open and solve →';
      open.addEventListener('click', () => { selectExercise(id); window.scrollTo({ top: 0 }); editor.focus(); });
      card.append(open);
      return card;
    }));
  }

  function renderMockResult(h) {
    const passed = h.problems.filter((id) => h.solved[id]).length;
    $('mock-score').textContent = `${h.score}%`;
    $('mock-verdict').textContent = h.score >= 80 ? 'Interview ready on this round.' : h.score >= 60 ? 'Close. Review the misses and go again.' : 'Keep practising before the real thing.';
    $('mock-summary').textContent = `${h.right} of ${h.questions.length} questions right and ${passed} of ${h.problems.length} coding problems passed, in ${clock(h.seconds)} of the ${clock(h.limit)} allowed.`;

    const missed = h.questions.filter((id) => h.answers[id] !== QUESTIONS[id].answer);
    const weakTopics = [...new Set(missed.map((id) => QUESTIONS[id].topic))];
    const topicTitle = (t) => (QUIZ_TOPICS.find((x) => x.id === t) || { title: t }).title;
    const stat = (label, value, items) => `<div class="mock-stat"><span>${label}</span><b>${value}</b>${items.length ? `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}</div>`;
    $('mock-breakdown').innerHTML =
      stat('Concept questions', `${h.right} / ${h.questions.length}`, weakTopics.map((t) => `Missed: ${topicTitle(t)}`)) +
      stat('Coding', `${passed} / ${h.problems.length}`, h.problems.map((id) => `${h.solved[id] ? '✓' : '✗'} ${EXERCISES[id] ? EXERCISES[id].title : id}`)) +
      stat('Time', clock(h.seconds), [`of ${clock(h.limit)} allowed`]);

    // What to do next: the study guide for each weak topic, and the unsolved problems.
    const next = document.createElement('div');
    next.className = 'mock-links';
    weakTopics.forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'next-button';
      b.textContent = `Study: ${topicTitle(t)}`;
      b.addEventListener('click', () => { showView('quiz'); openTopic(t); focusQuiz(); window.scrollTo({ top: 0 }); });
      next.append(b);
    });
    h.problems.filter((id) => !h.solved[id] && EXERCISES[id]).forEach((id) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'next-button';
      b.textContent = `Retry: ${EXERCISES[id].title}`;
      b.addEventListener('click', () => { selectExercise(id); window.scrollTo({ top: 0 }); });
      next.append(b);
    });
    $('mock-next').replaceChildren(...(next.children.length ? [Object.assign(document.createElement('h3'), { className: 'mock-part', textContent: 'What to work on next' }), next] : []));

    $('mock-review').replaceChildren(...(missed.length ? [Object.assign(document.createElement('h3'), { className: 'mock-part', textContent: `Questions to review (${missed.length})` })] : []),
      ...missed.map((id) => {
        const q = QUESTIONS[id], item = document.createElement('div');
        item.className = 'mock-review-item';
        const prompt = document.createElement('div');
        prompt.className = 'quiz-prompt';
        prompt.innerHTML = q.prompt;
        const explain = document.createElement('p');
        explain.innerHTML = `${h.answers[id] === undefined ? '<b>Not answered.</b> ' : ''}${q.explain}`;
        item.append(prompt, questionOptions(q, { selected: h.answers[id], reveal: true }), explain);
        return item;
      }));
  }

  function submitMock() {
    const m = saved.mock;
    const unanswered = m.questions.filter((id) => m.answers[id] === undefined).length;
    const unsolved = m.problems.filter((id) => !m.solved[id]).length;
    const left = [unanswered && `${unanswered} unanswered ${unanswered === 1 ? 'question' : 'questions'}`, unsolved && `${unsolved} unsolved ${unsolved === 1 ? 'problem' : 'problems'}`].filter(Boolean);
    if (left.length && !confirm(`Submit with ${left.join(' and ')}? Time is still running, so you can keep going.`)) return;
    finishMock();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  $('mock-start').addEventListener('click', startMock);
  $('mock-submit').addEventListener('click', submitMock);
  $('mock-submit-bottom').addEventListener('click', submitMock);
  $('mock-again').addEventListener('click', startMock);
  $('mock-overview').addEventListener('click', () => { mockView = 'intro'; renderMock(); });
  $('mock-banner-back').addEventListener('click', () => { showView('mock'); window.scrollTo({ top: 0 }); });

  /* ------------------------------------------------ interview practice run
   * Spoken questions about the learner's own experience, from interview.js.
   * Nothing is auto-graded: the learner answers out loud, opens the guide,
   * then rates the answer. saved.interview holds:
   *   ratings: { id: { r: 'work'|'ok'|'good', at: 'YYYY-MM-DD' } }  latest per question
   *   notes:   { id: text }                                          the learner's own answer notes
   *   run:     { ids, i, qStart, revealed, times: {id: s}, ratings: {id: r} }  a run in progress
   *   history: [{ at, ids, ratings, times }]                         finished runs, newest first
   * A run survives leaving the page; the clock for the open question restarts. */
  const IV = Object.fromEntries(INTERVIEW.map((q) => [q.id, q]));
  const IV_ROUND = Object.fromEntries(INTERVIEW_ROUNDS.map((r) => [r.id, r]));
  const IV_RATES = { work: 'Needs work', ok: 'Okay', good: 'Strong' };
  const IV_RANK = { work: 0, none: 1, ok: 2, good: 3 };   // weakest first when picking questions
  const IV_SHORT = [['opening', 1, ['intro']], ['lead', 1], ['technical', 2], ['behavioural', 1]];
  const IV_FULL = [['opening', 1, ['intro']], ['story', 1], ['lead', 1], ['technical', 3], ['behavioural', 2], ['logistics', 1, [], ['log-questions']], ['logistics', 1, ['log-questions']]];
  if (!saved.interview || typeof saved.interview !== 'object') saved.interview = {};
  const ivs = saved.interview;
  ivs.ratings ||= {}; ivs.notes ||= {}; ivs.history ||= [];
  if (ivs.run && !(Array.isArray(ivs.run.ids) && ivs.run.ids.every((id) => IV[id]))) delete ivs.run;   // a question was removed
  let ivFilter = 'all', ivView = 'home';

  const ivRating = (id) => (ivs.ratings[id] ? ivs.ratings[id].r : 'none');
  const ivWeak = () => INTERVIEW.filter((q) => ivRating(q.id) === 'work').map((q) => q.id);

  /* From one round: the fixed ids first, then the weakest and least recently
     practised, shuffled within each level so runs vary. */
  function ivPick(round, count, fixed = [], exclude = [], taken = new Set()) {
    const picked = fixed.filter((id) => IV[id] && !taken.has(id));
    const pool = shuffle(INTERVIEW.filter((q) => q.round === round && !taken.has(q.id) && !picked.includes(q.id) && !exclude.includes(q.id) && !fixed.includes(q.id)))
      .sort((a, b) => IV_RANK[ivRating(a.id)] - IV_RANK[ivRating(b.id)] || (ivs.ratings[a.id]?.at || '').localeCompare(ivs.ratings[b.id]?.at || ''));
    return [...picked, ...pool.map((q) => q.id)].slice(0, Math.max(count, picked.length));
  }

  function ivStart(kind) {
    let ids = [];
    if (kind === 'weak') ids = shuffle(ivWeak()).slice(0, 10);
    if (!ids.length) {
      const taken = new Set();
      (kind === 'full' ? IV_FULL : IV_SHORT).forEach(([round, n, fixed, exclude]) => ivPick(round, n, fixed, exclude, taken).forEach((id) => { taken.add(id); ids.push(id); }));
    }
    ivs.run = { ids, i: 0, qStart: Date.now(), revealed: false, times: {}, ratings: {} };
    persist();
    renderInterview();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function ivFinish() {
    const run = ivs.run;
    if (!run) return;
    stopRecording();
    const done = run.ids.filter((id) => run.ratings[id]);
    if (done.length) {
      ivs.history.unshift({ at: new Date().toISOString(), ids: done, ratings: run.ratings, times: run.times });
      ivs.history.length = Math.min(ivs.history.length, 10);
    }
    delete ivs.run;
    ivView = done.length ? 'result' : 'home';
    persist();
    renderInterview();
    renderProgress();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function ivAdvance() {
    const run = ivs.run;
    stopRecording();
    run.i++;
    run.qStart = Date.now();
    run.revealed = false;
    persist();
    if (run.i >= run.ids.length) ivFinish();
    else { renderInterview(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  }

  function ivRate(r) {
    const run = ivs.run, id = run.ids[run.i];
    run.ratings[id] = r;
    ivs.ratings[id] = { r, at: dayKey() };
    logActivity();   // counts toward the practice streak
    ivAdvance();
  }

  function ivReveal() {
    const run = ivs.run, id = run.ids[run.i];
    run.times[id] = Math.round((Date.now() - run.qStart) / 1000);
    run.revealed = true;
    stopRecording();
    persist();
    renderInterview();
    $('iv-round').scrollIntoView({ behavior: 'smooth', block: 'start' });   // keep the question in view above its guide
  }

  const ivList = (cls, items) => {
    const ul = document.createElement(cls === 'outline' ? 'ol' : 'ul');
    ul.className = `iv-${cls}`;
    ul.append(...items.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
    return ul;
  };
  const ivHeading = (text) => Object.assign(document.createElement('h4'), { textContent: text });

  /* The guide for one question: what they test, the points, pitfalls,
     likely follow-ups, and the learner's own notes. */
  function ivGuide(q) {
    const box = document.createElement('div');
    box.className = 'iv-guide';
    const why = document.createElement('p');
    why.className = 'iv-why';
    why.append(Object.assign(document.createElement('b'), { textContent: 'What they are testing: ' }), q.why);
    box.append(why, ivHeading('Points to hit'), ivList('outline', q.outline));
    if (q.avoid.length) box.append(ivHeading('Avoid'), ivList('avoid', q.avoid));
    if (q.followups.length) box.append(ivHeading('Likely follow-ups'), ivList('followups', q.followups));
    const label = document.createElement('label');
    label.className = 'iv-notes-label';
    label.textContent = 'My answer notes';
    const notes = document.createElement('textarea');
    notes.className = 'iv-notes';
    notes.placeholder = 'Your own version: the real example, the numbers, the result. Saved in this browser.';
    notes.value = ivs.notes[q.id] || '';
    notes.addEventListener('input', () => {
      if (notes.value.trim()) ivs.notes[q.id] = notes.value; else delete ivs.notes[q.id];
      persist();
    });
    label.append(notes);
    box.append(label);
    return box;
  }

  const ivChip = (r) => {
    const s = document.createElement('span');
    s.className = `iv-chip ${r}`;
    s.textContent = r === 'none' ? 'Not practised' : IV_RATES[r];
    return s;
  };

  function renderInterviewMeta() {
    const run = ivs.run;
    $('interview-button-meta').textContent = run ? `In progress · question ${Math.min(run.i + 1, run.ids.length)} of ${run.ids.length}` : 'Answer out loud about your own experience';
  }

  function renderInterview() {
    renderInterviewMeta();
    const run = ivs.run;
    $('iv-home').hidden = !!run || ivView !== 'home';
    $('iv-run').hidden = !run;
    $('iv-result').hidden = !!run || ivView !== 'result';
    if (run) renderIvRun(run);
    else if (ivView === 'result' && ivs.history.length) renderIvResult(ivs.history[0]);
    else { ivView = 'home'; $('iv-home').hidden = false; $('iv-result').hidden = true; renderIvHome(); }
  }

  function renderIvHome() {
    const counts = { work: 0, ok: 0, good: 0, none: 0 };
    INTERVIEW.forEach((q) => counts[ivRating(q.id)]++);
    const stat = (label, value, cls = '') => `<div class="mock-stat ${cls}"><span>${label}</span><b>${value}</b></div>`;
    $('iv-stats').innerHTML = stat('Practised', `${INTERVIEW.length - counts.none} / ${INTERVIEW.length}`) + stat('Strong', counts.good, 'good') + stat('Okay', counts.ok, 'ok') + stat('Needs work', counts.work, 'work');
    const weak = counts.work;
    $('iv-start-weak').disabled = !weak;
    $('iv-weak-meta').textContent = weak ? `${Math.min(weak, 10)} question${weak === 1 ? '' : 's'} you marked needs work` : 'Questions you mark "needs work" collect here';

    const h = ivs.history;
    $('iv-history').innerHTML = h.length ? `<table class="mock-history"><thead><tr><th>DATE</th><th>QUESTIONS</th><th>STRONG</th><th>OKAY</th><th>NEEDS WORK</th></tr></thead><tbody>${
      h.map((x) => { const c = (r) => x.ids.filter((id) => x.ratings[id] === r).length; return `<tr><td>${dateLabel(x.at)}</td><td>${x.ids.length}</td><td><b>${c('good')}</b></td><td>${c('ok')}</td><td>${c('work')}</td></tr>`; }).join('')
    }</tbody></table>` : '';

    const filters = [{ id: 'all', short: 'All' }, ...INTERVIEW_ROUNDS];
    $('iv-filter').replaceChildren(...filters.map((f) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quiz-part';
      b.textContent = f.short;
      b.setAttribute('aria-pressed', String(ivFilter === f.id));
      b.addEventListener('click', () => { ivFilter = f.id; renderIvHome(); });
      return b;
    }));
    $('iv-round-blurb').textContent = ivFilter === 'all' ? 'Open any question to read its guide and write your own answer notes.' : IV_ROUND[ivFilter].blurb;

    const qs = INTERVIEW.filter((q) => ivFilter === 'all' || q.round === ivFilter);
    $('iv-bank').replaceChildren(...qs.map((q) => {
      const d = document.createElement('details');
      d.className = 'iv-item';
      const s = document.createElement('summary');
      const text = document.createElement('span');
      text.className = 'iv-item-text';
      text.append(Object.assign(document.createElement('small'), { textContent: `${IV_ROUND[q.round].short.toUpperCase()} · ABOUT ${clock(q.seconds)}${ivs.notes[q.id] ? ' · HAS NOTES' : ''}` }), Object.assign(document.createElement('b'), { textContent: q.prompt }));
      s.append(text, ivChip(ivRating(q.id)));
      d.append(s);
      d.addEventListener('toggle', () => { if (d.open && d.children.length === 1) d.append(ivGuide(q)); }, { once: false });
      return d;
    }));
  }

  function renderIvRun(run) {
    const id = run.ids[run.i], q = IV[id];
    $('iv-status').textContent = `Question ${run.i + 1} of ${run.ids.length}`;
    $('iv-round').textContent = IV_ROUND[q.round].title;
    $('iv-prompt').textContent = q.prompt;
    $('iv-reveal-row').hidden = run.revealed;
    $('iv-rate').hidden = !run.revealed;
    $('iv-skip').hidden = run.revealed;
    $('iv-record').hidden = run.revealed || !canRecord;
    $('iv-guide').replaceChildren(...(run.revealed ? [ivGuide(q)] : []));
    if (!run.revealed) { $('iv-audio').hidden = true; $('iv-record-note').textContent = ''; }
    renderIvClock();
  }

  function renderIvClock() {
    const run = ivs.run;
    if (!run || run.i >= run.ids.length) return;
    const id = run.ids[run.i], target = IV[id].seconds;
    const secs = run.revealed ? run.times[id] : Math.round((Date.now() - run.qStart) / 1000);
    $('iv-timer').textContent = `${clock(secs)} / ${clock(target)}`;
    $('iv-timer').className = `timer${secs > target ? ' over' : run.revealed ? ' done' : ''}`;
    $('iv-timer').title = `Target length about ${clock(target)}`;
  }
  setInterval(() => { if (ivs.run && !ivs.run.revealed && saved.view === 'interview') renderIvClock(); }, 1000);

  function renderIvResult(h) {
    const c = (r) => h.ids.filter((id) => h.ratings[id] === r).length;
    const good = c('good'), ok = c('ok'), work = c('work');
    $('iv-score').textContent = `${good + ok}/${h.ids.length}`;
    $('iv-verdict').textContent = work === 0 ? 'Every answer held up. Do another run in a few days.' : work <= 2 ? 'Mostly there. Tighten the answers marked needs work.' : 'Worth another pass before the real interview.';
    const over = h.ids.filter((id) => (h.times[id] || 0) > IV[id].seconds).length;
    $('iv-summary').textContent = `${good} strong, ${ok} okay and ${work} needing work.${over ? ` ${over} answer${over === 1 ? '' : 's'} ran over the target length.` : ''} Write your own version of the weak ones in their notes, then say them out loud again.`;
    $('iv-again').disabled = !ivWeak().length;
    $('iv-result-list').replaceChildren(...h.ids.map((id) => {
      const q = IV[id], d = document.createElement('details');
      d.className = 'iv-item';
      const s = document.createElement('summary');
      const text = document.createElement('span');
      text.className = 'iv-item-text';
      const t = h.times[id];
      text.append(Object.assign(document.createElement('small'), { textContent: `${IV_ROUND[q.round].short.toUpperCase()}${t !== undefined ? ` · ${clock(t)} OF ABOUT ${clock(q.seconds)}` : ''}` }), Object.assign(document.createElement('b'), { textContent: q.prompt }));
      s.append(text, ivChip(h.ratings[id]));
      d.append(s, ivGuide(q));
      if (h.ratings[id] === 'work') d.open = true;
      return d;
    }));
  }

  /* Optional recording, so the learner can hear their own answer. Audio
     stays in memory for this tab only and is never saved or uploaded. */
  const canRecord = typeof window.MediaRecorder === 'function' && !!navigator.mediaDevices?.getUserMedia;
  let recorder = null, recordUrl = null;
  async function startRecording() {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (_) { $('iv-record-note').textContent = 'Microphone not available. Allow it in the browser to record.'; return; }
    const chunks = [];
    recorder = new MediaRecorder(stream);
    recorder.addEventListener('dataavailable', (e) => { if (e.data.size) chunks.push(e.data); });
    recorder.addEventListener('stop', () => {
      stream.getTracks().forEach((t) => t.stop());
      if (recordUrl) URL.revokeObjectURL(recordUrl);
      recordUrl = chunks.length ? URL.createObjectURL(new Blob(chunks, { type: recorder.mimeType })) : null;
      recorder = null;
      $('iv-record-button').textContent = '● Record again';
      $('iv-record-button').classList.remove('recording');
      const audio = $('iv-audio');
      audio.hidden = !recordUrl;
      if (recordUrl) audio.src = recordUrl;
      $('iv-record-note').textContent = recordUrl ? 'Play it back before you open the guide.' : '';
    });
    recorder.start();
    $('iv-record-button').textContent = '■ Stop recording';
    $('iv-record-button').classList.add('recording');
    $('iv-audio').hidden = true;
    $('iv-record-note').textContent = 'Recording… answer now.';
  }
  function stopRecording() { if (recorder && recorder.state !== 'inactive') recorder.stop(); }
  $('iv-record-button').addEventListener('click', () => (recorder ? stopRecording() : startRecording()));

  document.querySelectorAll('.iv-start').forEach((b) => b.addEventListener('click', () => ivStart(b.dataset.run)));
  $('iv-reveal').addEventListener('click', ivReveal);
  document.querySelectorAll('.iv-rate-button').forEach((b) => b.addEventListener('click', () => ivRate(b.dataset.rate)));
  $('iv-skip').addEventListener('click', ivAdvance);
  $('iv-end').addEventListener('click', () => {
    const answered = ivs.run.ids.filter((id) => ivs.run.ratings[id]).length;
    if (!confirm(answered ? `End the run now? The ${answered} answer${answered === 1 ? '' : 's'} you rated are kept.` : 'End the run? Nothing has been rated yet, so it will not be saved.')) return;
    ivFinish();
  });
  $('iv-overview').addEventListener('click', () => { ivView = 'home'; renderInterview(); window.scrollTo({ top: 0 }); });
  $('iv-again').addEventListener('click', () => ivStart('weak'));
  renderInterviewMeta();

  /* ---------------------------------------------------------- share links
   * A link carries the sandbox code and stdin in the URL hash, deflated and
   * base64url-encoded, so nothing is uploaded: #sandbox=<data>. */
  const SHARE_PREFIX = '#sandbox=';
  async function pipeBytes(bytes, stream) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  }
  async function encodeShare(code, input) {
    const packed = await pipeBytes(new TextEncoder().encode(JSON.stringify({ code, input })), new CompressionStream('deflate-raw'));
    let text = '';
    packed.forEach((b) => { text += String.fromCharCode(b); });
    return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  async function decodeShare(data) {
    const text = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
    const { code, input } = JSON.parse(new TextDecoder().decode(await pipeBytes(bytes, new DecompressionStream('deflate-raw'))));
    if (typeof code !== 'string') throw new Error('no code in link');
    return { code, input: typeof input === 'string' ? input : '' };
  }
  const sandboxHint = (text) => { $('sandbox-hint').textContent = text; };

  $('sandbox-share').addEventListener('click', async () => {
    try {
      const url = `${location.href.split('#')[0]}${SHARE_PREFIX}${await encodeShare(sandbox.value, $('sandbox-stdin').value)}`;
      try { await navigator.clipboard.writeText(url); sandboxHint('Link copied. Anyone who opens it sees this code and input.'); }
      catch (_) { window.prompt('Copy this link:', url); }
    } catch (error) {
      sandboxHint(`Could not make a link: ${error.message}`);
    }
  });

  /* Opening a shared link shows its code without saving it, so the learner's
     own draft is kept until they edit the shared code. */
  async function openSharedLink() {
    if (!location.hash.startsWith(SHARE_PREFIX)) return;
    try {
      const { code, input } = await decodeShare(location.hash.slice(SHARE_PREFIX.length));
      sandbox.value = code;
      $('sandbox-stdin').value = input;
      updateLines(sandbox);
      renderProgram(null, SANDBOX_OUTPUT);
      showView('sandbox');
      sandboxHint('Opened code from a shared link. Editing it replaces your saved sandbox draft.');
    } catch (_) {
      showView('sandbox');
      sandboxHint('That share link is damaged or incomplete, so your own sandbox code is shown.');
    }
    history.replaceState(null, '', location.href.split('#')[0]);
  }
  window.addEventListener('hashchange', openSharedLink);

  /* ----------------------------------------------------------------- backup
   * One JSON file holds everything this browser stores for the trainer:
   * drafts, results, plan ticks, quiz answers, hints, sandbox code and theme. */
  const BACKUP_APP = 'embedded-c-trainer';
  const backupNote = (text, error = false) => {
    $('backup-note').textContent = text;
    $('backup-note').classList.toggle('error', error);
  };

  $('export-button').addEventListener('click', () => {
    const exportedAt = new Date().toISOString();
    const backup = { app: BACKUP_APP, format: 1, exportedAt, progress: saved, theme };
    downloadFile(JSON.stringify(backup, null, 2), `${BACKUP_APP}-progress-${exportedAt.slice(0, 10)}.json`, 'application/json');
    backupNote('Progress exported. Keep the file somewhere safe; Import from file restores it.');
  });

  $('import-button').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async () => {
    const file = $('import-file').files[0];
    $('import-file').value = '';   // so choosing the same file again still fires change
    if (!file) return;
    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch (_) {
      backupNote('That file is not a trainer backup: it is not valid JSON.', true);
      return;
    }
    const progress = backup && backup.app === BACKUP_APP ? backup.progress : null;
    if (!progress || typeof progress !== 'object' || Array.isArray(progress)) {
      backupNote('That file is not a trainer backup. Choose a file made with Export progress.', true);
      return;
    }
    const when = backup.exportedAt ? new Date(backup.exportedAt).toLocaleString() : 'an unknown date';
    if (!confirm(`Replace the progress in this browser with the backup from ${when}? What is here now will be lost; export it first if you want to keep it.`)) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(progress));
      if (THEMES.includes(backup.theme)) localStorage.setItem(THEME_KEY, backup.theme);
    } catch (_) {
      backupNote('This browser would not save the backup. Check that site storage is allowed.', true);
      return;
    }
    location.reload();
  });

  $('sandbox-run').addEventListener('click', runSandbox);
  $('sandbox-download').addEventListener('click', () => downloadFile(sandbox.value, SANDBOX_FILE));
  $('sandbox-reset').addEventListener('click', () => {
    if (sandbox.value !== SANDBOX_STARTER && !confirm('Replace your sandbox code with the example? Download it first if you want to keep it.')) return;
    sandbox.value = SANDBOX_STARTER;
    delete saved.sandbox;
    persist(); updateLines(sandbox);
    renderProgram(null, SANDBOX_OUTPUT);
  });

  /* ------------------------------------------------------------------ theme
   * 'system' follows the OS; 'light' and 'dark' set data-theme on <html>,
   * which the inline script in index.html also reads before first paint. */
  const THEME_KEY = 'embedded-c-trainer-theme';
  const THEMES = ['system', 'light', 'dark'];
  let theme = 'system';
  try { theme = THEMES.includes(localStorage.getItem(THEME_KEY)) ? localStorage.getItem(THEME_KEY) : 'system'; } catch (_) {}
  function applyTheme() {
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    const button = $('theme-toggle');
    button.innerHTML = `<span class="theme-word">Theme: </span>${theme}`;
    button.setAttribute('aria-label', `Colour theme: ${theme}. Select to change.`);
  }
  $('theme-toggle').addEventListener('click', () => {
    theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
    try { localStorage.setItem(THEME_KEY, theme); } catch (_) {}
    applyTheme();
  });
  applyTheme();

  /* ---------------------------------------------------- offline and install
   * sw.js (generated by vite.config.js from sw-template.js) caches the app
   * and the clang runtime, so practice works without a connection after the
   * first visit. Only the deployed site uses it: not `pnpm dev`, and not the
   * one-file build opened from disk. */
  const askOfflineStatus = () => navigator.serviceWorker?.controller?.postMessage({ type: 'offline-status' });
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && import.meta.env.PROD) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type !== 'offline-status') return;
      offlineReady = !!event.data.ready;
      if (compilerReady) setReadyStatus();
    });
    navigator.serviceWorker.addEventListener('controllerchange', askOfflineStatus);
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(askOfflineStatus).catch(() => {});
    });
  }
  ['online', 'offline'].forEach((name) => window.addEventListener(name, () => { if (compilerReady) setReadyStatus(); }));

  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installPrompt = event; $('install-button').hidden = false; });
  window.addEventListener('appinstalled', () => { installPrompt = null; $('install-button').hidden = true; });
  $('install-button').addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    try { await installPrompt.userChoice; } catch (_) { /* dismissed */ }
    installPrompt = null;
    $('install-button').hidden = true;
  });

  /* ------------------------------------------------------------------ start */
  extrasReady.then(() => {
    renderFollowups(active);
    if (quiz && !$('quiz-guide').hidden && GUIDES[quiz.set]) renderGuide(setFor(quiz.set));
  });

  const startView = saved.view;
  seedReview();
  buildProblemList();
  buildPlan();
  buildQuizTopics();
  buildNotes();
  buildStories();
  buildFlashcards();
  sandbox.value = saved.sandbox ?? SANDBOX_STARTER;
  updateLines(sandbox);
  /* The compiler worker and its ~28 MB of assets start once the page has
     drawn, so they do not compete with the page's own files. */
  (window.requestIdleCallback || ((fn) => setTimeout(fn, 200)))(startChecker, { timeout: 1200 });
  selectExercise(active);
  if (saved.mock && mockLeft() <= 0) finishMock();   // time ran out while the page was closed
  if (['plan', 'quiz', 'day', 'notes', 'sandbox', 'welcome', 'mock', 'review', 'interview', 'dashboard', 'report', 'stories', 'mistakes', 'cards'].includes(startView)) showView(startView);
  else if (startView !== 'problem') showView('dashboard');
  if (firstVisit) showView('welcome');
  openSharedLink();
})();

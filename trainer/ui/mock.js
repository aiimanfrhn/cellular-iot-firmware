/* ---------------------------------------------------------------------------
 * The mock interview test: concept questions from the quiz, then coding
 * problems run through the normal checker, under one clock. saved.mock holds
 * the test in progress:
 *   { startedAt, limit (s), questions: [ids], answers: {id: option},
 *     problems: [ids], solved: {id: true}, code: {id: draft} }
 * Finishing scores it, adds it to saved.mockHistory and deletes saved.mock.
 * ------------------------------------------------------------------------- */
import { QUIZ } from '../quiz.js';
import { $, app, button, clock, dateLabel, persist, saved, shuffle } from './store.js';
import { EXERCISES, ORDER, isSolved } from './problem-state.js';
import { QUESTIONS, scheduleReview, topicTitle } from './quiz-sets.js';
import { focusQuiz, openTopic, questionOptions } from './quiz-view.js';

const MOCK_QUESTIONS = 10;
const MOCK_QUIZ_WEIGHT = 40, MOCK_CODE_WEIGHT = 60;
const MOCK_SKIP_TOPIC = 'Networking';   // the test is for embedded roles
let mockView = 'intro';                 // which part of the panel shows when no test is running

/* Questions are dealt round-robin across topics so one test covers many. */
function pickMockQuestions() {
  const byTopic = {};
  shuffle(QUIZ.filter((q) => q.topic !== 'networking')).forEach((q) => (byTopic[q.topic] ||= []).push(q.id));
  const topics = shuffle(Object.keys(byTopic)), picked = [];
  while (picked.length < MOCK_QUESTIONS && topics.some((t) => byTopic[t].length)) {
    topics.forEach((t) => { if (picked.length < MOCK_QUESTIONS && byTopic[t].length) picked.push(byTopic[t].pop()); });
  }
  return picked;
}

/* One easier and one harder problem from different topics, unsolved ones first. */
function pickMockProblems() {
  const pool = (levels) => shuffle(ORDER.filter((id) => levels.includes(EXERCISES[id].difficulty) && EXERCISES[id].topic !== MOCK_SKIP_TOPIC))
    .sort((a, b) => Number(isSolved(a)) - Number(isSolved(b)));
  const first = pool(['Easy', 'Medium'])[0];
  const second = pool(['Medium', 'Hard']).find((id) => id !== first && EXERCISES[id].topic !== EXERCISES[first].topic);
  return [first, second].filter(Boolean);
}

const mockLimit = (problems) => Math.ceil((10 + problems.reduce((sum, id) => sum + EXERCISES[id].minutes, 0)) / 5) * 5 * 60;
export const mockLeft = () => saved.mock.limit - Math.floor((Date.now() - saved.mock.startedAt) / 1000);

function startMock() {
  const problems = pickMockProblems();
  saved.mock = { startedAt: Date.now(), limit: mockLimit(problems), questions: pickMockQuestions(), answers: {}, problems, solved: {}, code: {} };
  persist();
  renderMock();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function finishMock() {
  const m = saved.mock;
  if (!m) return;
  const right = m.questions.filter((id) => m.answers[id] === QUESTIONS[id].answer).length;
  m.questions.forEach((id) => { if (m.answers[id] !== undefined) scheduleReview(id, m.answers[id] === QUESTIONS[id].answer); });
  const passed = m.problems.filter((id) => m.solved[id]).length;
  const score = Math.round(MOCK_QUIZ_WEIGHT * right / m.questions.length + MOCK_CODE_WEIGHT * passed / Math.max(1, m.problems.length));
  saved.mockHistory.unshift({
    at: new Date().toISOString(), score, right, questions: m.questions, answers: m.answers,
    problems: m.problems, solved: m.solved, seconds: Math.min(m.limit, Math.round((Date.now() - m.startedAt) / 1000)), limit: m.limit,
  });
  saved.mockHistory.length = Math.min(saved.mockHistory.length, 10);
  delete saved.mock;
  mockView = 'result';
  persist();
  if (EXERCISES[saved.active] && saved.view === 'problem') app.selectExercise(saved.active);   // back to the learner's own draft
  renderMock();
  app.renderProgress();
}

/* A test problem passed its checks. */
export function markMockSolved(id) {
  saved.mock.solved[id] = true;
  renderMock();
}

/* The countdown in the test bar and on a test problem's banner. */
export function renderMockClock() {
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

export function renderMock() {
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
    card.append(button('next-button', m.solved[id] ? 'Review the code' : 'Open and solve →',
      () => { app.selectExercise(id); window.scrollTo({ top: 0 }); app.focusEditor(); }));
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
  const stat = (label, value, items) => `<div class="mock-stat"><span>${label}</span><b>${value}</b>${items.length ? `<ul>${items.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}</div>`;
  $('mock-breakdown').innerHTML =
    stat('Concept questions', `${h.right} / ${h.questions.length}`, weakTopics.map((t) => `Missed: ${topicTitle(t)}`)) +
    stat('Coding', `${passed} / ${h.problems.length}`, h.problems.map((id) => `${h.solved[id] ? '✓' : '✗'} ${EXERCISES[id] ? EXERCISES[id].title : id}`)) +
    stat('Time', clock(h.seconds), [`of ${clock(h.limit)} allowed`]);

  // What to do next: the study guide for each weak topic, and the unsolved problems.
  const next = document.createElement('div');
  next.className = 'mock-links';
  weakTopics.forEach((t) => next.append(button('next-button', `Study: ${topicTitle(t)}`,
    () => { app.showView('quiz'); openTopic(t); focusQuiz(); window.scrollTo({ top: 0 }); })));
  h.problems.filter((id) => !h.solved[id] && EXERCISES[id]).forEach((id) => next.append(button('next-button', `Retry: ${EXERCISES[id].title}`,
    () => { app.selectExercise(id); window.scrollTo({ top: 0 }); })));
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

export function initMock() {
  $('mock-start').addEventListener('click', startMock);
  $('mock-submit').addEventListener('click', submitMock);
  $('mock-submit-bottom').addEventListener('click', submitMock);
  $('mock-again').addEventListener('click', startMock);
  $('mock-overview').addEventListener('click', () => { mockView = 'intro'; renderMock(); });
  $('mock-banner-back').addEventListener('click', () => { app.showView('mock'); window.scrollTo({ top: 0 }); });
  setInterval(() => {
    if (!saved.mock) return;
    if (mockLeft() <= 0) finishMock();
    else renderMockClock();
  }, 1000);
}

/* At start-up: the time may have run out while the page was closed. */
export function finishIfExpired() {
  if (saved.mock && mockLeft() <= 0) finishMock();
}

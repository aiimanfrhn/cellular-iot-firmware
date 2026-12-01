/* ---------------------------------------------------------------------------
 * The study guide and quiz view, also used for each plan day ('day'). The
 * quiz shows one question at a time: pick an option, check it, read the
 * explanation. Keys 1-9 choose an option and Enter checks or moves on.
 * ------------------------------------------------------------------------- */
import { QUIZ, QUIZ_TOPICS } from '../quiz.js';
import { PLAN } from '../plan.js';
import { $, app, persist, saved, shuffle } from './store.js';
import {
  GUIDES, MIXED, QUESTIONS, QUIZ_SETS, REVIEW, TOPIC_SETS, daySetId, dueIds, idsFor, isDaySet,
  quizCorrect, scheduleReview, setFor,
} from './quiz-sets.js';

let quiz = null;   // { set, order, index, selected, checked, session }
let quizPart = saved.quizPart === 'quiz' ? 'quiz' : 'guide';   // which half of a set is showing

export function startQuiz(setId, order = setId === MIXED.id ? shuffle(idsFor(setId)) : idsFor(setId)) {
  quiz = { set: setId, order, index: 0, selected: null, checked: false, session: {} };
  if (isDaySet(setId)) saved.daySet = setId;
  else if (setId !== REVIEW.id) saved.quizSet = setId;   // the review list may be empty next time
  persist();
  renderQuiz();
}

/* Open a topic on its study guide until any of its questions has been
   answered; after that, go straight to the questions. */
export function openTopic(setId) {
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

/* Called by showView for the 'quiz' and 'day' views: carry on with the set
   that is open, or reopen the last one. */
export function showQuiz(day) {
  if (quiz && isDaySet(quiz.set) === day) renderQuiz();
  else if (day) openTopic(isDaySet(saved.daySet) ? saved.daySet : daySetId(0));
  else if (!setFor(saved.quizSet) || isDaySet(saved.quizSet)) openTopic(QUIZ_TOPICS[0].id);
  else startQuiz(saved.quizSet);
}

/* Open a set on its study guide, from the learning guide or a mock result. */
export function openGuide(setId) {
  setPart('guide', false);
  startQuiz(setId);
  app.showView(isDaySet(setId) ? 'day' : 'quiz');
  focusQuiz();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* Move focus into the quiz so Enter checks the answer instead of
   re-pressing whichever button opened it. */
export const focusQuiz = () => $('quiz-panel').focus({ preventScroll: true });

function renderGuide(set) {
  const guide = GUIDES[set.id];
  $('guide-intro').innerHTML = guide.intro;
  $('guide-sections').innerHTML = guide.sections.map((s) => `<section class="guide-section"><h3>${s.title}</h3>${s.body}</section>`).join('');
  $('guide-tips').innerHTML = guide.tips.map((t) => `<li>${t}</li>`).join('');
  const count = idsFor(set.id).length;
  $('guide-hint').textContent = `${count} questions on ${set.day === undefined ? 'this topic' : 'today\'s material'} follow.`;
  const finished = quiz.index >= quiz.order.length;
  $('guide-start').textContent = finished ? 'Retake the quiz →' : quiz.index > 0 || quiz.checked ? 'Back to the quiz →' : 'Start the quiz →';
}

export function buildQuizTopics() {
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

export function renderQuizProgress() {
  const correct = QUIZ.filter((q) => quizCorrect(q.id)).length;
  const due = dueIds().length;
  $('quiz-progress').textContent = `${correct} / ${QUIZ.length}`;
  $('quiz-button-meta').textContent = due ? `${due} ${due === 1 ? 'question' : 'questions'} due for review`
    : correct ? `${correct} of ${QUIZ.length} questions answered correctly` : `${QUIZ_TOPICS.length} topics · ${QUIZ.length} questions`;
  $('quiz-topics').querySelectorAll('.quiz-topic').forEach((button) => {
    if (button.dataset.quiz === REVIEW.id) {
      const current = !!quiz && quiz.set === REVIEW.id;
      button.hidden = !due && !current;
      button.classList.add('review');
      button.setAttribute('aria-pressed', String(current));
      button.querySelector('small').textContent = due ? `${due} due` : '✓';
      return;
    }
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
    : reading ? 'STUDY GUIDE' : set.id === REVIEW.id ? `SPACED REVIEW · ${quiz.order.length} DUE` : `CONCEPT QUIZ · ${QUIZ.length} QUESTIONS`;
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
  $('quiz-options').replaceChildren(...questionOptions(q, {
    selected: quiz.selected, reveal: quiz.checked, onChoose: chooseOption,
  }).children);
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

/* The answer buttons for a question, shared with the mock test. With reveal,
   the right answer and a wrong choice are marked and the buttons disabled. */
export function questionOptions(q, { selected, reveal, onChoose }) {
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

function renderQuizSummary() {
  const total = quiz.order.length;
  const right = quiz.order.filter((id) => quiz.session[id]).length;
  const missed = total - right;
  $('quiz-score').textContent = `${right} / ${total}`;
  $('quiz-summary-title').textContent = right === total ? 'All correct. Nicely done.' : right >= total * 0.7 ? 'Good work.' : 'Worth another pass.';
  $('quiz-summary-text').textContent = missed
    ? `You missed ${missed}. Read the explanations again, then retry just those questions. ${missed === 1 ? 'It comes' : 'They come'} back for review tomorrow.`
    : quiz.set === REVIEW.id ? 'Each one comes back after a longer gap, until you have it.'
    : 'Now try explaining each answer out loud, as you would in an interview.';
  $('quiz-retry').hidden = !missed;
  $('quiz-retry').textContent = `Retry the ${missed} you missed`;
  const set = setFor(quiz.set);
  if (set.day !== undefined) {
    $('quiz-next-topic').textContent = set.day + 1 < PLAN.length ? `Next: Day ${set.day + 2} →` : 'Back to the training plan →';
  } else {
    const i = TOPIC_SETS.indexOf(set);
    $('quiz-next-topic').textContent = i + 1 < TOPIC_SETS.length ? `Next: ${TOPIC_SETS[i + 1].title} →` : 'Start again →';
  }
  $('quiz-review-guide').hidden = !(missed && GUIDES[quiz.set]);
}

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
    scheduleReview(id, right);
    persist();
    app.renderProgress();   // updates "Last activity"
  } else {
    quiz.index++;
    quiz.selected = null;
    quiz.checked = false;
  }
  renderQuiz();
  $('quiz-check').focus();
}

export function initQuiz() {
  buildQuizTopics();
  $('quiz-back').addEventListener('click', () => app.showView('plan'));
  $('quiz-check').addEventListener('click', checkOrAdvance);
  $('quiz-retry').addEventListener('click', () => startQuiz(quiz.set, quiz.order.filter((id) => !quiz.session[id])));
  $('quiz-next-topic').addEventListener('click', () => {
    const set = setFor(quiz.set);
    if (set.day !== undefined) {
      if (set.day + 1 < PLAN.length) app.openDay(set.day + 1);
      else app.showView('plan');
      return;
    }
    const i = TOPIC_SETS.indexOf(set);   // -1 for the review set, so it goes on to Mixed review
    openTopic(TOPIC_SETS[(i + 1) % TOPIC_SETS.length].id);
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

  document.addEventListener('keydown', (event) => {
    if (!['quiz', 'day'].includes(saved.view) || !quiz || !$('quiz-guide').hidden || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest('input, textarea, select, dialog')) return;
    if (/^[1-9]$/.test(event.key) && quiz.index < quiz.order.length) {
      const i = Number(event.key) - 1;
      if (i < QUESTIONS[quiz.order[quiz.index]].options.length) { event.preventDefault(); chooseOption(i); }
    } else if (event.key === 'Enter' && !event.target.closest('button')) {
      event.preventDefault();
      checkOrAdvance();
    }
  });
}

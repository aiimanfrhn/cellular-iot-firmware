/* ---------------------------------------------------------------------------
 * Study next: one list of weak spots, built from everything already saved.
 *   - quiz questions due for review
 *   - quiz topics answered under 70% right on the last try (at least 3
 *     answered), or missed twice or more in recent mock tests
 *   - problems not passed in a mock test, solved only with the model
 *     solution open, failing their checks, or solved over the target time
 *   - quiz topics and problem topics not started yet
 * Nothing new is stored; the page is recomputed each time it opens.
 * ------------------------------------------------------------------------- */
import { QUIZ, QUIZ_TOPICS } from '../quiz.js';
import { TOPICS } from '../problems.js';
import { HINTS } from '../hints.js';
import { $, app, button, clock, saved } from './store.js';
import { EXERCISES, ORDER, isSolved, solutionSeen } from './problem-state.js';
import { QUESTIONS, REVIEW, dueIds } from './quiz-sets.js';
import { focusQuiz, openTopic } from './quiz-view.js';

const RECENT_MOCKS = 5;
const WEAK_ACCURACY = 0.7;
const MIN_ANSWERED = 3;

function openQuizSet(setId) { app.showView('quiz'); openTopic(setId); focusQuiz(); window.scrollTo({ top: 0 }); }
function openProblem(id) { app.selectExercise(id); window.scrollTo({ top: 0 }); }

/* Per quiz topic: answered, right on the last try, and misses in recent mocks. */
function topicStats() {
  const stats = Object.fromEntries(QUIZ_TOPICS.map((t) => [t.id, { answered: 0, right: 0, mockMissed: 0 }]));
  QUIZ.forEach((q) => {
    const a = saved.quiz[q.id];
    if (!a || !stats[q.topic]) return;
    stats[q.topic].answered++;
    if (a.last) stats[q.topic].right++;
  });
  saved.mockHistory.slice(0, RECENT_MOCKS).forEach((h) => h.questions.forEach((id) => {
    const q = QUESTIONS[id];
    if (q && stats[q.topic] && h.answers[id] !== q.answer) stats[q.topic].mockMissed++;
  }));
  return stats;
}

/* Every weak spot, as { section, title, detail, action, label, rank }. */
export function weakSpots() {
  const items = [];
  const due = dueIds().length;
  if (due) {
    items.push({ section: 'review', rank: 0, title: `${due} quiz ${due === 1 ? 'question' : 'questions'} due for review`,
      detail: 'Questions you missed, brought back after 1, 3 and 7 days.', label: 'Review now', action: () => openQuizSet(REVIEW.id) });
  }

  const stats = topicStats();
  QUIZ_TOPICS.forEach((t) => {
    const s = stats[t.id];
    const accuracy = s.answered ? s.right / s.answered : 1;
    const weakQuiz = s.answered >= MIN_ANSWERED && accuracy < WEAK_ACCURACY;
    if (!weakQuiz && s.mockMissed < 2) return;
    const parts = [];
    if (s.answered) parts.push(`${s.right} of ${s.answered} right on the last try`);
    if (s.mockMissed) parts.push(`missed ${s.mockMissed} in recent mock tests`);
    items.push({ section: 'topics', rank: accuracy - s.mockMissed * 0.1, title: t.title,
      detail: parts.join(' · '), label: 'Study the guide', action: () => openQuizSet(t.id) });
  });

  const mockFailed = new Set();
  saved.mockHistory.slice(0, RECENT_MOCKS).forEach((h) => h.problems.forEach((id) => { if (!h.solved[id] && EXERCISES[id]) mockFailed.add(id); }));
  ORDER.forEach((id) => {
    const p = EXERCISES[id], solved = isSolved(id);
    const result = saved.results[id], best = saved.best[id];
    const add = (rank, detail) => items.push({ section: 'problems', rank, title: p.title, detail: `${p.topic} · ${detail}`, label: 'Redo it', action: () => openProblem(id) });
    if (mockFailed.has(id) && !solved) add(0, 'not passed in a mock test');
    else if (HINTS[id] && solutionSeen(id, HINTS[id].hints.length)) add(1, solved ? 'solved with the model solution open: redo it from a blank starter' : 'model solution opened, not solved yet');
    else if (result && !result.passed && !solved) add(2, 'checks still failing');
    else if (best && best > p.minutes * 60) add(3, `best time ${clock(best)}, target ${p.minutes} min`);
  });

  const fresh = QUIZ_TOPICS.filter((t) => !stats[t.id].answered && !stats[t.id].mockMissed);
  fresh.forEach((t) => items.push({ section: 'new', rank: 0, title: t.title, detail: 'Quiz topic not started', label: 'Start', action: () => openQuizSet(t.id) }));
  TOPICS.forEach((topic) => {
    const ids = ORDER.filter((id) => EXERCISES[id].topic === topic);
    if (ids.some((id) => saved.results[id] || saved.code[id] !== undefined || isSolved(id))) return;
    items.push({ section: 'new', rank: 1, title: topic, detail: `${ids.length} coding problems, none attempted`, label: 'Start', action: () => openProblem(ids[0]) });
  });
  return items;
}

const SECTIONS = [
  ['review', 'Review now'],
  ['topics', 'Weak quiz topics'],
  ['problems', 'Problems to redo'],
  ['new', 'Not started yet'],
];

export function renderFocus() {
  const items = weakSpots();
  const flagged = items.filter((i) => i.section !== 'new').length;
  $('focus-button-meta').textContent = flagged ? `${flagged} ${flagged === 1 ? 'thing' : 'things'} to work on` : 'Your weak spots, in one list';
  if (saved.view !== 'focus') return;
  $('focus-empty').hidden = flagged > 0;
  $('focus-list').replaceChildren(...SECTIONS.flatMap(([key, title]) => {
    const rows = items.filter((i) => i.section === key).sort((a, b) => a.rank - b.rank);
    if (!rows.length) return [];
    const section = document.createElement('section');
    section.className = `focus-section focus-${key}`;
    const heading = document.createElement('h3');
    heading.textContent = `${title} (${rows.length})`;
    const list = document.createElement('ul');
    list.append(...rows.map((item) => {
      const li = document.createElement('li');
      if (key === 'new') {
        // A compact chip, so a long list of untouched areas does not bury the rest.
        const chip = button('quiz-topic', '', item.action);
        chip.innerHTML = '<span></span><small></small>';
        chip.querySelector('span').textContent = item.title;
        chip.querySelector('small').textContent = item.detail.startsWith('Quiz') ? 'quiz' : 'problems';
        li.append(chip);
        return li;
      }
      const text = document.createElement('div');
      text.innerHTML = '<b></b><small></small>';
      text.querySelector('b').textContent = item.title;
      text.querySelector('small').textContent = item.detail;
      const action = button('text-button', item.label, item.action);
      action.setAttribute('aria-label', `${item.label}: ${item.title}`);
      li.append(text, action);
      return li;
    }));
    section.append(heading, list);
    return [section];
  }));
}

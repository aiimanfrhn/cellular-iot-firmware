/* ---------------------------------------------------------------------------
 * The quiz's data model. Each concept topic (guide.js, quiz.js) and each plan
 * day (plan-guide.js) is a set: a study guide plus its questions. Two more
 * sets have no guide: Mixed review (every concept question, shuffled) and Due
 * for review (the spaced-review list).
 * saved.quiz[id] = { correct (ever answered correctly), last, at }.
 * ------------------------------------------------------------------------- */
import { QUIZ, QUIZ_TOPICS } from '../quiz.js';
import { GUIDE } from '../guide.js';
import { DAY_GUIDES } from '../plan-guide.js';
import { PLAN } from '../plan.js';
import { saved } from './store.js';

export const daySetId = (d) => `day${d + 1}`;
const DAY_QUESTIONS = DAY_GUIDES.flatMap((guide, d) => guide.quiz.map((q) => ({ ...q, topic: daySetId(d) })));
export const QUESTIONS = Object.fromEntries([...QUIZ, ...DAY_QUESTIONS].map((q) => [q.id, q]));
export const GUIDES = { ...GUIDE, ...Object.fromEntries(DAY_GUIDES.map((guide, d) => [daySetId(d), guide])) };
export const MIXED = { id: 'mixed', title: 'Mixed review', summary: 'All topics, shuffled' };
export const REVIEW = { id: 'review', title: 'Due for review', summary: 'Questions you missed, brought back after 1, 3 and 7 days' };
export const TOPIC_SETS = [MIXED, ...QUIZ_TOPICS];   // the order "Next topic" walks through
export const QUIZ_SETS = [REVIEW, ...TOPIC_SETS];    // the concept quiz's topic tabs
const DAY_SETS = PLAN.map((day, d) => ({ id: daySetId(d), title: day.title, day: d }));
const SETS = Object.fromEntries([...QUIZ_SETS, ...DAY_SETS].map((set) => [set.id, set]));
const SET_IDS = { [MIXED.id]: QUIZ.map((q) => q.id) };   // question ids per set, in order
[...QUIZ, ...DAY_QUESTIONS].forEach((q) => (SET_IDS[q.topic] ||= []).push(q.id));

export const setFor = (id) => SETS[id];
export const isDaySet = (id) => SETS[id]?.day !== undefined;
export const quizCorrect = (id) => !!saved.quiz[id]?.correct;
export const topicTitle = (id) => (SETS[id] || { title: id }).title;

/* Spaced review. A question answered wrong, in a quiz or a mock test, is
   due again tomorrow. Answering it right once it is due moves it to the
   next gap (1, 3, then 7 days) and after the last one it leaves the list;
   a wrong answer starts it over. Gaps count calendar days, so a question
   missed in the evening is due the next morning. */
const REVIEW_DAYS = [1, 3, 7];
const dayStart = (offset = 0) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offset); return d.getTime(); };
export const dueIds = () => Object.keys(saved.review)
  .filter((id) => QUESTIONS[id] && saved.review[id].due <= Date.now())
  .sort((a, b) => saved.review[a].due - saved.review[b].due);
export function scheduleReview(id, right) {
  const r = saved.review[id];
  if (!right) saved.review[id] = { step: 0, due: dayStart(REVIEW_DAYS[0]) };
  else if (r && r.due <= Date.now()) {
    if (r.step + 1 < REVIEW_DAYS.length) saved.review[id] = { step: r.step + 1, due: dayStart(REVIEW_DAYS[r.step + 1]) };
    else delete saved.review[id];
  }
}

export const idsFor = (setId) => (setId === REVIEW.id ? dueIds() : SET_IDS[setId] || []);

/* ---------------------------------------------------------------------------
 * Problems and their state: drafts (including the separate mock-test drafts),
 * passes, and problems solved on another device.
 * ------------------------------------------------------------------------- */
import { CHECKER_VERSION, PROBLEMS } from '../problems.js';
import { saved } from './store.js';

export const EXERCISES = Object.fromEntries(PROBLEMS.map((p) => [p.id, p]));
export const ORDER = Object.keys(EXERCISES);
export const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];

/* During a mock test its problems use separate drafts in saved.mock.code,
   so the test starts from the starter and the learner's own drafts survive. */
export const inMock = (id) => !!(saved.mock && saved.mock.problems.includes(id));
export const codeFor = (id) => (inMock(id) ? saved.mock.code[id] : saved.code[id]) ?? EXERCISES[id].starter;
export const setDraft = (id, code) => { if (inMock(id)) saved.mock.code[id] = code; else saved.code[id] = code; };
export const isCurrentPass = (id) => {
  const r = saved.results[id];
  return !!(r && r.passed && r.version === CHECKER_VERSION && codeFor(id) === r.code);
};

/* Problems passed on another device, reported by supabase-trainer.js. */
let cloudPassed = new Set();
export const setCloudPassed = (ids) => { cloudPassed = new Set(ids.filter((id) => EXERCISES[id])); };
export const isCloudPassed = (id) => cloudPassed.has(id);
export const isSolved = (id) => isCurrentPass(id) || cloudPassed.has(id);

/* The model solution was opened for this problem (one past the last hint). */
export const solutionSeen = (id, hintCount) => (saved.hints[id] || 0) > hintCount;

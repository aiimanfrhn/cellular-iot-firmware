/* ---------------------------------------------------------------------------
 * Runs every model solution in hints.js through the real checker, in Node,
 * and fails if any solution does not pass all of its problem's checks or if
 * a problem has no hints. It also checks each starter: it must compile, and
 * it must not already pass, or the checks would not be testing anything.
 * Quiz questions with a `verify` program are compiled and run too, and must
 * print exactly what their answer says.
 * Interview practice questions are checked for shape: unique ids, a known
 * round, and the fields the page shows.
 * Run it after editing problems.js, hints.js, quiz.js or interview.js (CI runs it on every push):
 *
 *   pnpm verify                  checks hints.js
 *   node verify-solutions.mjs F  checks another module that exports HINTS
 * ------------------------------------------------------------------------- */
import { pathToFileURL } from 'node:url';
import { createCompiler } from '@live-codes/clang-wasm';
import { PROBLEMS } from './problems.js';
import { runChecks, runProgram } from './checks.js';
import { QUIZ } from './quiz.js';
import { INTERVIEW, INTERVIEW_ROUNDS } from './interview.js';
import { ANSWERS } from './answers.js';
import { verifyExamples } from './verify-examples.mjs';

const target = process.argv[2] ? pathToFileURL(process.argv[2]).href : new URL('./hints.js', import.meta.url).href;
const { HINTS } = await import(target);
const only = process.argv[2] ? PROBLEMS.filter((p) => HINTS[p.id]) : PROBLEMS;

const compiler = await createCompiler('c');
let failures = 0;
for (const problem of only) {
  const entry = HINTS[problem.id];
  const problems = [];
  const starter = await runChecks(compiler, problem.id, problem.filename, problem.starter);
  if (starter.phase === 'compile') problems.push(`the starter does not compile:\n${starter.output}`);
  else if (starter.passed) problems.push('the starter already passes every check');
  if (!entry) problems.push('no entry in HINTS');
  else {
    if (!Array.isArray(entry.hints) || entry.hints.length < 2) problems.push('needs at least two hints');
    if (typeof entry.explain !== 'string' || !entry.explain.trim()) problems.push('needs an explanation');
    const result = await runChecks(compiler, problem.id, problem.filename, entry.solution || '');
    if (!result.passed) {
      const bad = (result.checks || []).filter((c) => c.state !== 'pass').map((c) => `${c.label} (${c.state})`);
      problems.push(`${result.message}${bad.length ? ` ${bad.join('; ')}` : ''}${result.phase === 'compile' ? `\n${result.output}` : ''}`);
    }
    const program = await runProgram(compiler, problem.filename, entry.solution || '');
    if (program.state === 'error' || program.state === 'crash') problems.push(`its main() ${program.state === 'error' ? 'does not build' : 'crashes'}: ${program.output}`);
  }
  if (problems.length) { failures++; console.log(`FAIL ${problem.id}: ${problems.join(' | ')}`); }
  else console.log(`ok   ${problem.id}`);
}
const extra = Object.keys(HINTS).filter((id) => !PROBLEMS.some((p) => p.id === id));
if (extra.length) { failures++; console.log(`FAIL unknown problem ids in HINTS: ${extra.join(', ')}`); }

/* "What does this print?" quiz questions carry the program they show and its
   exact output; compile and run each one so the answer key cannot drift. */
let printed = 0;
if (!process.argv[2]) {
  for (const q of QUIZ.filter((q) => q.verify)) {
    const run = await runProgram(compiler, 'snippet.c', q.verify.program);
    if (run.state === 'ran' && run.output === q.verify.prints) { printed++; continue; }
    failures++;
    console.log(`FAIL quiz ${q.id}: ${run.state === 'ran' ? `printed ${JSON.stringify(run.output)}, expected ${JSON.stringify(q.verify.prints)}` : `${run.state}: ${run.output}`}`);
  }
  if (printed) console.log(`ok   ${printed} quiz answers confirmed by running their code`);
}
/* Interview practice questions: saved ratings and notes are keyed by id, so
   ids must be unique, and every field the page shows must be present. */
if (!process.argv[2]) {
  const rounds = new Set(INTERVIEW_ROUNDS.map((r) => r.id)), seen = new Set();
  for (const q of INTERVIEW) {
    const bad = [];
    if (!q.id || seen.has(q.id)) bad.push('missing or duplicate id');
    seen.add(q.id);
    if (!rounds.has(q.round)) bad.push(`unknown round ${q.round}`);
    for (const k of ['prompt', 'why']) if (typeof q[k] !== 'string' || !q[k].trim()) bad.push(`needs ${k}`);
    if (!Array.isArray(q.outline) || q.outline.length < 2) bad.push('needs at least two outline points');
    for (const k of ['avoid', 'followups']) if (!Array.isArray(q[k])) bad.push(`${k} must be a list`);
    if (!(q.seconds >= 30 && q.seconds <= 600)) bad.push('seconds must be 30 to 600');
    if (bad.length) { failures++; console.log(`FAIL interview ${q.id}: ${bad.join('; ')}`); }
  }
  for (const r of rounds) if (!INTERVIEW.some((q) => q.round === r)) { failures++; console.log(`FAIL interview round ${r} has no questions`); }
  if (!INTERVIEW.some((q) => q.id === 'intro') || !INTERVIEW.some((q) => q.id === 'log-questions')) { failures++; console.log('FAIL interview: practice runs need the intro and log-questions questions'); }
  console.log(`ok   ${INTERVIEW.length} interview questions in ${rounds.size} rounds`);
}

/* Worked examples under the study guides must build and print exactly what they say. */
if (!process.argv[2]) {
  const ex = await verifyExamples(compiler);
  failures += ex.failures;
  console.log(`ok   ${ex.passed} worked examples build and print what they say`);
}

/* Model answers: one per follow-up question, in the same order. */
if (!process.argv[2]) {
  const known = new Set(PROBLEMS.map((p) => p.id));
  let answered = 0;
  for (const p of PROBLEMS) {
    const list = ANSWERS[p.id];
    if (!Array.isArray(list) || list.length !== p.followups.length || list.some((a) => typeof a !== 'string' || !a.trim())) {
      failures++;
      console.log(`FAIL answers ${p.id}: needs ${p.followups.length} model answers, has ${Array.isArray(list) ? list.length : 0}`);
    } else answered += list.length;
  }
  const extraAnswers = Object.keys(ANSWERS).filter((id) => !known.has(id));
  if (extraAnswers.length) { failures++; console.log(`FAIL unknown problem ids in ANSWERS: ${extraAnswers.join(', ')}`); }
  console.log(`ok   ${answered} model answers to follow-up questions`);
}
console.log(failures ? `\n${failures} problem(s) failed.` : `\nAll ${only.length} starters compile and fail, and all ${only.length} solutions pass.`);
process.exit(failures ? 1 : 0);

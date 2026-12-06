/* ---------------------------------------------------------------------------
 * Compiles and runs every worked example in examples.js with the page's own
 * clang (wasm32, strict C11, warnings as errors) and fails if any example
 * does not build, crashes, or prints anything other than its `prints` text.
 * `pnpm verify` runs this check too; this script is the quick way to check
 * examples alone:
 *
 *   node verify-examples.mjs            every topic
 *   node verify-examples.mjs nand rtos  only these topics
 * ------------------------------------------------------------------------- */
import { createCompiler } from '@live-codes/clang-wasm';
import { runProgram } from './checks.js';
import { EXAMPLES } from './examples.js';
import { QUIZ_TOPICS } from './quiz.js';

export async function verifyExamples(compiler, topics = Object.keys(EXAMPLES), log = console.log) {
  let failures = 0, passed = 0;
  const known = new Set(QUIZ_TOPICS.map((t) => t.id)), seen = new Set();
  for (const topic of Object.keys(EXAMPLES)) {
    if (!known.has(topic)) { failures++; log(`FAIL examples: unknown topic ${topic}`); }
    for (const ex of EXAMPLES[topic]) {
      if (!ex.id || seen.has(ex.id)) { failures++; log(`FAIL example ${ex.id}: missing or duplicate id`); }
      seen.add(ex.id);
    }
  }
  for (const topic of topics) {
    for (const ex of EXAMPLES[topic] || []) {
      const bad = [];
      for (const k of ['title', 'explain', 'code', 'prints']) if (typeof ex[k] !== 'string' || !ex[k].length) bad.push(`needs ${k}`);
      if (!bad.length) {
        const run = await runProgram(compiler, 'example.c', ex.code, ex.stdin || '');
        if (run.state !== 'ran') bad.push(`${run.state}: ${run.output}`);
        else if (run.output !== ex.prints) bad.push(`printed ${JSON.stringify(run.output)}, expected ${JSON.stringify(ex.prints)}`);
        else if (run.exitCode !== 0) bad.push(`main() returned ${run.exitCode}, expected 0`);
      }
      if (bad.length) { failures++; log(`FAIL example ${topic}/${ex.id}: ${bad.join(' | ')}`); } else passed++;
    }
  }
  return { failures, passed };
}

if (import.meta.url === new URL(process.argv[1], 'file:').href || process.argv[1]?.endsWith('verify-examples.mjs')) {
  const topics = process.argv.slice(2);
  const compiler = await createCompiler('c');
  const { failures, passed } = await verifyExamples(compiler, topics.length ? topics : undefined);
  console.log(failures ? `\n${failures} example(s) failed, ${passed} passed.` : `\nAll ${passed} examples build and print what they say.`);
  process.exit(failures ? 1 : 0);
}

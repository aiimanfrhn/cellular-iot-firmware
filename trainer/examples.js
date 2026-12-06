/* ---------------------------------------------------------------------------
 * Worked examples for each study guide: short, complete C programs that show
 * one idea each, keyed by quiz topic id (quiz.js QUIZ_TOPICS). The page shows
 * them under the guide with an "Open in sandbox" button.
 *
 * Each example:
 *   id       stable, unique across all topics (kebab-case)
 *   title    what it shows, as a short phrase
 *   explain  trusted HTML: what to notice, in two to four sentences
 *   code     a complete program with main(); it is compiled as strict C11
 *            with warnings as errors, so it must build cleanly
 *   prints   the exact text it writes to stdout
 *   stdin    optional input fed to the program
 *
 * `pnpm verify` (and the quicker `node verify-examples.mjs`) compiles and
 * runs every example with the same clang as the page, a 32-bit wasm target
 * (int, long and pointers are 4 bytes), and fails if the output differs.
 * ------------------------------------------------------------------------- */
import c_compiler from './examples/c_compiler.js';
import pointers from './examples/pointers.js';
import dynamic_memory from './examples/dynamic_memory.js';
import interrupts from './examples/interrupts.js';
import rtos from './examples/rtos.js';
import memory from './examples/memory.js';
import buses from './examples/buses.js';
import reliability from './examples/reliability.js';
import read_code from './examples/read_code.js';
import networking from './examples/networking.js';
import nand from './examples/nand.js';
import storage_if from './examples/storage_if.js';

export const EXAMPLES = { c_compiler, pointers, dynamic_memory, interrupts, rtos, memory, buses, reliability, read_code, networking, nand, storage_if };

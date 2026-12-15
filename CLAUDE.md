# CLAUDE.md

Guide for AI coding agents working in this repository.

## What this is

Two independent halves in one repo:

1. **Embedded C Trainer** (`trainer/`): the main product. A Vite web app for embedded/firmware interview prep. Clang compiled to WebAssembly (`@live-codes/clang-wasm`) compiles and checks learner C in a Web Worker. Plain ES modules, no framework, no TypeScript.
2. **Cellular IoT firmware core** (`firmware/`, `tests/`, `tools/`): host-testable C11 (UART ring buffer, AT parser, modem state machine, telemetry frames). It has C unit tests and a Python modem simulator for integration tests.

Docs and plans live in `docs/`. The repo is **public**: no employer code, credentials, customer/carrier data or confidential module details (see README "Safety and confidentiality").

## Commands

### Firmware (repo root; needs gcc or clang, plus Python 3.9+ with the standard library only)

```sh
python tools/run_tests.py                  # build + C unit tests + integration tests
python tools/run_tests.py --sanitize on    # require ASan+UBSan (what CI runs)
python tools/run_tests.py --sanitize off   # plain build
CC=clang python tools/run_tests.py         # choose compiler ($CC may be several words)
python tools/build.py                      # build only: build/unit_tests, build/device
python -m unittest discover -s tools -v    # integration tests only
python tools/modem_sim.py --list           # simulator scenarios; --scenario <name>|all
```

Output goes to `build/`, which git ignores. On Windows the binaries get `.exe`.

### Trainer (`cd trainer`; pnpm via corepack, pinned `pnpm@11.25.0`; Node >= 22.12)

```sh
pnpm install            # CI uses: pnpm install --frozen-lockfile
pnpm dev                # vite on 127.0.0.1
pnpm build              # copies clang assets into public/clang, then vite build -> dist/ (+ dist/sw.js)
pnpm build:single       # node build-single.mjs -> dist-single/embedded-c-trainer.html
pnpm preview            # serve dist/
pnpm verify             # node verify-solutions.mjs: real-compiler content check (see below)
pnpm test:e2e           # Playwright browser tests against the production build (run pnpm build first)
node make-icons.mjs     # regenerate public/icons/
```

`dist/`, `dist-single/`, `public/clang/` and `node_modules/` are git-ignored build output. Do not edit them.

**Playwright:** `tests/*.spec.js` (main paths, the newer views, and axe-core WCAG 2.1 AA checks on every view in both themes) run against `vite preview` of `dist/`. Locally, `PW_CHANNEL=chrome pnpm test:e2e` uses an installed Chrome instead of downloading Chromium. CI installs Chromium and runs them after `pnpm verify`. The editor is CodeMirror, so tests fill `#code-editor` (the `.cm-content` element) and look for `.cm-*` classes.

## CI (`.github/workflows/`)

- `trainer.yml`: runs on every push to `main` and every PR, on Node 22 with corepack: `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm build:single`, `pnpm verify`.
- `firmware.yml`: runs only when `firmware/**`, `tests/**`, `tools/**` or the workflow file changes. It is a gcc + clang matrix on Python 3.12 running `python tools/run_tests.py --sanitize on`.

## Firmware layout and conventions

| Path | Contents |
|---|---|
| `firmware/include/*.h`, `firmware/src/*.c` | `hal.h` (2-function HAL: write bytes, set power), `ringbuf`, `at`, `modem`, `telemetry` |
| `firmware/host/main.c` | Host program driven over stdin/stdout (`rx <hex>`, `tick <ms>`, `stats`, `quit`); protocol documented at top |
| `tests/` | `test_harness.h` (`CHECK`, `CHECK_EQ`, `CHECK_STR`), one `run_*_tests` per file, called from `test_main.c` |
| `tools/build.py` | Compiler discovery, flags, sanitizer probing |
| `tools/modem_sim.py` | `SCENARIOS` dict (11 scenarios), each with its own expectations check |
| `tools/test_integration.py` | `unittest`: device protocol, telemetry decoder, one test per scenario |

- Flags: `-std=c11 -Wall -Wextra -Werror -pedantic -Wshadow -Wstrict-prototypes -Wmissing-prototypes -Wpointer-arith -O1 -g`, plus `-fsanitize=address,undefined -fno-sanitize-recover=all` when the probe shows they really work.
- No dynamic allocation and no `printf` in the core. All state lives in caller-owned structs.
- Time is passed in (`modem_poll(m, now_ms)`) and compared wrap-safely with `(uint32_t)(now - start) >= len`. Tests use a fake HAL and a virtual clock; nothing sleeps.
- Every retry or poll loop needs a test that proves it stops, and after how many attempts.
- AT commands must be public (V.250, 3GPP TS 27.007). Design rationale is in `firmware/README.md`.
- If you add a test file, add its `run_*_tests` call in `test_main.c`. `build.py` already globs `tests/*.c`.

## Trainer layout

| File | Role |
|---|---|
| `index.html`, `styles.css`, `app.js` | The page and all wired-up behaviour (`app.js` is about 2300 lines and imports the content modules directly). Layout: an IDE-style shell. Left nav grouped like an explorer (`.nav-group` labels, collapses to an icon rail), top bar with a breadcrumb (text comes from CSS rules on `body[data-view] .crumb-view::before`, so a new view needs one) and search (Ctrl+K), and a fixed bottom `.statusbar` (compiler status `#server-status`, `#sb-solved`, `#sb-streak`; `pointer-events: none`, so keep it non-interactive). Views are switched by `showView(view)`, which sets `body[data-view]`. The problem view puts the brief (`.ex-brief`) beside the editor (`.ex-code`) through a container query on `.exercise-panel`. Dashboard extras live under the "dashboard effects" banner in `app.js`: `countUp`, `renderHeat` (20-week heatmap), `celebrate` (glyph burst, only on a fresh passing run) and the pointer glow (`--mx`/`--my`); all motion respects `prefers-reduced-motion`. Code surfaces (editor, terminal hero, program output, code blocks) use the `--term-*` tokens and stay dark in both themes. `dashboard` is the home view (`renderDashboard`), `report` is the progress report (`renderReport`: charts drawn at the card's width, one shared tooltip from `data-tip`, a table view per chart, CSV export, print styles; chart colours are the `--viz-*`, `--ord-*`, `--heat-*` and `--st-*` tokens in `styles.css`); `problem` shows the problem list beside the editor. Colours are CSS tokens on `:root` with light and dark blocks |
| `problems.js` | `TOPICS`, `PROBLEMS`, `CHECKER_VERSION` |
| `hints.js` | `HINTS[problemId] = { hints: [3], solution, explain }` |
| `checks.js`, `compiler-worker.js` | Builds the harness and runs checks/programs; the worker hosts clang |
| `quiz.js` / `guide.js` | `QUIZ_TOPICS` + `QUIZ` / `GUIDE` keyed by quiz topic id |
| `plan.js` / `plan-guide.js` | 14-day network-platform plan / `DAY_GUIDES` (per-day guide + 5-question quiz) |
| `notes.js` | Learning guide: `NOTES` areas (`remember`, `understand`, links to `topics` and `days`) |
| `interview.js` | `INTERVIEW_ROUNDS` + `INTERVIEW` (spoken practice run, from the author's public resume) |
| `verify-solutions.mjs`, `build-single.mjs`, `vite.config.js` + `sw-template.js` | Verify, one-file build, offline service-worker plugin |
| `supabase-trainer.js`, `supabase-schema.sql`, `.env.example` | Automatic cloud backup, no sign-in (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`): polls the localStorage progress every 5 s and uploads it on change under a per-browser backup code, via the `trainer_backup_save` / `trainer_backup_load` security-definer RPCs. Run the schema file by hand in the Supabase SQL editor after changing it |
| `code-editor.js` | CodeMirror 6 editor with C highlighting; `createEditor(textarea, { onRun })` returns a textarea-like object (`value`, `focus`, `input` event, `goTo(line, col)`, `markLines(lines)`) |
| `answers.js` | `ANSWERS[problemId]`: one model answer per follow-up question, same order; shown behind a toggle, hidden in mock tests; `pnpm verify` checks the counts |
| `examples.js` + `examples/<topic>.js` | `EXAMPLES[quizTopicId]`: worked examples `{ id, title, explain, code, prints, stdin? }` shown under each study guide with "Open in sandbox". `code` must build under the checker flags on wasm32 (int/long/pointer 4 bytes) and never execute UB (UBSan traps); `prints` is exact stdout. Check quickly with `node verify-examples.mjs [topic…]`; `pnpm verify` runs it too |
| `behavioural.js` | `STAR` parts and `BEHAVIOURAL` questions for the STAR stories view (`saved.stories`) |

The checker compiles with `-std=c11 -Wall -Wextra -Werror -pedantic` and UBSan in trap mode (`checks.js`, `COMPILE_ARGS`). The learner's `main` is renamed with `#define main learner_demo_main`, and `#line` directives map diagnostics back to the learner's file.

## Adding content

**Problem** (`problems.js`): fields `id, topic (one of TOPICS), title, summary, difficulty ('Easy'|'Medium'|'Hard'), minutes, filename, description (plain text), requirements (HTML), followups [HTML], starter, prelude, checks [[label, C expr]], forbid? [[label, RegExp]]`. Check labels must not contain `"`. Use the `` C`...` `` tag for multi-line C. Then:
- Add `HINTS[id]` in `hints.js`: 3 graded hints (verify requires at least 2), a full `solution` file and `explain`.
- `pnpm verify` fails if the starter does not compile, if the starter already passes, if the solution fails any check, if the solution's `main` crashes, or if `HINTS` has an id that matches no problem.
- Bump `CHECKER_VERSION` if checks on existing problems get stricter.
- Optional: add the id to a day's `problems` in `plan.js`. Append `study` items at the end, because progress is stored by position.
- A new topic also needs a row in `TOPICS`. If it is role-specific, consider `MOCK_SKIP_TOPICS` in `app.js`.

**Quiz question** (`quiz.js`): `id` (unique and stable, because answers are saved by id), `topic` (a `QUIZ_TOPICS` id), `prompt`, `options` (4; keys 1-4 select one), `answer` (0-based index), `explain`. For "what does this print?" questions, add `verify: { program, prints }`; `pnpm verify` compiles and runs `program` and requires exact output. A new quiz topic needs a `QUIZ_TOPICS` entry, a `GUIDE[topicId]` entry (`intro`, `sections: [{title, body}]`, `tips`) and ideally a `notes.js` link. Role-specific topics go in `MOCK_SKIP_QUIZ`.

**Interview question** (`interview.js`): `id` (unique and stable), `round` (an `INTERVIEW_ROUNDS` id), `seconds` (30-600), `prompt`, `why`, `outline` (at least 2), `avoid` [], `followups` []. Ids `intro` and `log-questions` must exist. Keep to public-resume facts.

All content strings are trusted static HTML: escape `<`, `>` and `&` in code text.

**After any content change, update the hard-coded counts** in `README.md` (the trainer bullets: problems, topics, the easy/medium/hard split, guides, quiz questions, interview questions) and in `trainer/README.md` (the problem count and split, the per-topic table, the quiz count, the learning-guide area count, interview questions and rounds). The UI computes its counts at runtime. To get the real numbers, import the modules in Node, for example `node -e "import('./problems.js').then(m=>console.log(m.PROBLEMS.length))"` from `trainer/`.

## Gotchas

- All behaviour lives in `app.js` (one IIFE, sections marked by banner comments). Views: `dashboard`, `report`, `problem`, `quiz`, `day`, `plan`, `notes`, `cards` (flashcards from `NOTES[].remember`, `saved.cards`), `review`, `mistakes` (mistake notebook, `saved.mistakeNotes`), `mock`, `interview`, `stories`, `sandbox`, `welcome`. A new view needs a panel in `index.html`, an entry in `NAV_FOR_VIEW` and `PAGE_TITLES`, a line in `showView`, the start-up view list, and a breadcrumb rule (`body[data-view="…"] .crumb-view::before`) in `styles.css`.
- Loading: `answers.js` and `examples.js` are dynamic imports (`ANSWERS`/`EXAMPLES` start empty; `extrasReady` re-renders the follow-ups and the open guide when they arrive), and `@supabase/supabase-js` is imported only when backup is configured. `vite.config.js` `manualChunks` puts CodeMirror in `editor` and the other content modules in `content`. Keep new heavy, not-needed-at-start content lazy the same way.
- Editor typing updates `saved` at once but `persist()` and `renderProgress()` run 300 ms after typing stops (`afterTyping`), flushed on `pagehide`/hidden. Don't call `persist()` per keystroke.
- A new problem needs `ANSWERS[id]` in `answers.js` (one per follow-up) as well as `HINTS[id]`, or `pnpm verify` fails.
- Rebuild `dist-single` after content changes if you want the offline file current (CI only checks that it builds).
- localStorage key `embedded-c-trainer-week1-v1` holds all progress. Renaming ids for problems, quiz questions, interview questions or plan items orphans saved progress.
- The first compile downloads about 28 MB of clang assets; `pnpm verify` takes a while.
- Do not commit `.env*` (except `.env.example`) or a Supabase service-role key.

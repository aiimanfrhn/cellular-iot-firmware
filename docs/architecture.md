# Architecture Notes

How the Embedded C Trainer is built, and the design decisions behind it. A section at the end covers the [firmware project](#firmware-project).

## Embedded C Trainer

The trainer is a static site with no server of its own. Vite bundles plain JavaScript modules; there is no UI framework.

```mermaid
flowchart LR
  subgraph Browser
    page["index.html + app.js<br/>views, editor, progress"]
    worker["compiler-worker.js<br/>clang (WebAssembly)"]
    checks["checks.js<br/>builds and reads the test harness"]
    store[("localStorage")]
    content["problems.js · hints.js · quiz.js<br/>guide.js · plan.js · plan-guide.js · notes.js"]
  end
  cloud[("Supabase<br/>optional")]
  page -- "check / run" --> worker
  worker -- "loading · ready · result" --> page
  worker --> checks
  content --> page
  content --> checks
  page <--> store
  store -. "polled, uploaded on change" .- sync["supabase-trainer.js"]
  sync <--> cloud
```

### The page

`app.js` is a single module that owns all page state and behaviour. The workspace shows one view at a time: a problem, the training plan, the study guide and quiz, the learning guide, the mock interview test, the sandbox, or the welcome page. `showView` switches between them and remembers the last one.

The dashboard, the problem list and picker, the progress card, the search index, the quiz topics and the mock test are all generated from the content modules, so adding content never means editing the HTML.

### Compiling and checking

The compiler runs in a Web Worker, so a slow build or a runaway program never freezes the page.

- The page sends `{ type: 'check', exercise, filename, code }` for a problem, or `{ type: 'run', filename, code, input }` from the sandbox.
- The worker answers with `loading` (download and build progress), `ready`, and `result`.
- The page gives each job 30 seconds. If the worker has not answered by then, the page terminates it (the only way to stop an infinite loop) and starts a fresh one.

`checks.js` turns the learner's code into a test program:

1. The learner's code goes first, behind a `#line 1 "<problem>.c"` directive, so compiler errors point at the learner's own lines. Their `main`, if any, is renamed out of the way.
2. The problem's `prelude` follows, with includes and test helpers.
3. Then a generated `main` evaluates each check expression and prints one `PASS:` or `FAIL:` line per check.

The program is built as strict C11 (`-Wall -Wextra -Werror -pedantic`) with clang's undefined-behaviour sanitizer in trap mode, which needs no runtime library and so works in WebAssembly. A trap discards all of the program's output, so after a crash the checker re-runs each check on its own (the build is cached) to report which ones crashed. Source rules (`forbid`) are regular expressions tested against the code with comments removed.

After the checks, `runProgram` builds and runs the learner's own `main` separately and shows its output. The sandbox uses only `runProgram`, with optional stdin.

### Storage

Everything lives in the browser's `localStorage`:

- `embedded-c-trainer-week1-v1` holds the progress object. That key name predates the full problem set; it is unchanged so that older drafts still load.
  - `code`, `results`: drafts and the latest check result per problem
  - `plan`, `quiz`: ticked plan items and quiz answers
  - `hints`, `best`, `timer`: hints revealed, best timed solves and a running timed attempt
  - `mock`, `mockHistory`: a mock test in progress (with its own drafts) and the last 10 results
  - `sandbox`: the sandbox code
  - `view`, `active` and a few others: what was open
- `embedded-c-trainer-theme` holds the theme choice. An inline script in `index.html` reads it before the first paint, so a dark-mode page never flashes white.

**Export progress** writes this object, and the theme, to a JSON file. **Import from file** validates it, asks for confirmation, writes it back and reloads the page.

A result only counts as a pass while it matches the current code and `CHECKER_VERSION`, so editing solved code, or making a problem's checks stricter, asks the learner to run the checks again.

### Automatic cloud backup

`supabase-trainer.js` is a separate module that never talks to the page logic. Every few seconds, and when the tab is hidden, it reads the progress from `localStorage` and, if it changed, uploads it (in the Export progress format) under a random per-browser backup code. There is no sign-in: the database keeps only a hash of the code, and the browser reaches the table only through two security-definer functions. Restoring with a code from another device writes that backup to `localStorage` and reloads the page. Without Supabase settings the module stays idle and the rest of the site works unchanged.

### Builds and tooling

- `pnpm build` copies the compiler's WebAssembly assets into `public/clang/` and builds the static site into `dist/`, ready for Vercel or any static host.
- `pnpm build:single` inlines the app, styles and worker into one HTML file for offline study. Chrome refuses module workers from `blob:` URLs on `file://` pages, so the worker is bundled as a classic script. The ~28 MB compiler is too big to inline, so it loads from jsDelivr, pinned to the same version as `package.json`.
- `pnpm verify` uses the real checker in Node, through the compiler package's Node build. It fails if a starter does not compile or already passes its checks, if a model solution in `hints.js` stops passing, or if a quiz question's `verify` program does not print exactly what its answer says.
- GitHub Actions (`.github/workflows/trainer.yml`) runs `pnpm install --frozen-lockfile`, both builds and `pnpm verify` on every push to `main` and every pull request.

### Decisions

| Decision | Why | Trade-off |
|---|---|---|
| Compile in the browser with clang compiled to WebAssembly | No server to run or pay for, works offline after the first load, and the learner's code is never uploaded | A ~28 MB first download, and a slower build than native clang |
| Undefined-behaviour sanitizer in trap mode | Catches the bugs interviewers probe (shift by the full width, signed overflow, bad pointers) instead of letting them silently "work" | A trap loses the program's output, hence the per-check re-run |
| `#line` directives around the learner's code | Errors point at the learner's own line numbers, which the editor can mark and link to | The harness must keep the learner's code first |
| `localStorage` with export and import, plus automatic cloud backup | Works with no account; the backup needs no sign-in | Moving progress to another device needs the backup code; the latest save wins |
| Mock test problems use separate drafts | The test starts from the starter code without destroying the learner's own work | Two drafts can exist for the same problem while a test runs |
| Share links carry the code in the URL hash, compressed with `deflate-raw` | Nothing is uploaded or stored on a server | Very long programs make long links |
| Plain modules, no UI framework | A small, quick-loading page with nothing to upgrade | View switching is written by hand in `app.js` |

## Firmware project

The hardware-independent core is built and runs on a PC; board support, the sensor and the RTOS come later. [`firmware/README.md`](../firmware/README.md) has the full description: an architecture diagram, the state transition table and the design decisions.

- `ringbuf`: a lock-free single-producer, single-consumer byte ring buffer for UART receive (interrupt in, main loop out), with an overflow count.
- `at`: turns received bytes into lines (any CR/LF combination, overlong and garbage lines dropped) and classifies them: `OK`, `ERROR`, `+CME ERROR: <n>`, echo, information response or URC.
- `modem`: the connection state machine, from power-up through SIM check and network registration (`AT+CEREG?`) to ready, with a timeout and bounded attempts on every command, capped exponential backoff, a modem power cycle as the full reconnect, and a terminal `FAILED` state. It never blocks or reads a clock: the caller passes the time in, and hardware is reached only through a two-function HAL.
- `telemetry`: a 17-byte big-endian frame with CRC-16/CCITT-FALSE, and a validating decoder.
- `firmware/host/main.c` runs the core over stdin/stdout with a virtual clock; `tools/modem_sim.py` plays the modem against it in scenarios such as no SIM, registration denied, link loss and garbled responses. `tools/run_tests.py` builds with strict C11 flags and sanitizers and runs the C unit tests and the integration tests; GitHub Actions (`.github/workflows/firmware.yml`) runs it with gcc and clang.

| Date | Decision | Why | Trade-off |
|---|---|---|---|
| 2026-11 | Inject time and hardware (`modem_poll(m, now_ms)`, `modem_hal_t`) | The same code is tested on a PC with exact, fast, repeatable timing and later runs on SysTick and a real UART | The caller must poll every few milliseconds |
| 2026-11 | Virtual time between the simulator and the host build, instead of real time scaled down | No flaky timing on a loaded CI machine; minutes of retries run in milliseconds | Real-time effects (latency jitter, interrupt timing) need the board |
| 2026-11 | Only standard V.250 / TS 27.007 commands; data via `AT+CSODCP` for now | No vendor-specific or confidential details in the repository | HTTP or MQTT over a module's stack needs vendor commands, to be added behind `modem_send_data` |

Components still to come:

- MCU application and board support, including the UART interrupt and the modem power GPIO
- Sensor driver over I²C or SPI
- HTTP or MQTT transport
- RTOS tasks and a watchdog
- A serial transport for the Python tooling, to drive a real board

For each major decision, note the date, the options considered, the choice, the reason and the trade-offs. Keep the modem and network layers testable on the host, without a live cellular connection, wherever practical.

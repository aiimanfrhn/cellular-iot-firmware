# Embedded C Trainer

A practice site for embedded and firmware software interviews that runs in the browser. Clang, compiled to WebAssembly, builds and checks your C in a background worker, so no server or native toolchain is needed and your code is not uploaded. The first visit downloads about 28 MB of compiler assets; the browser caches them after that.

A first visit opens a welcome page that asks what you are preparing for (learning C, embedded or firmware interviews, network platform roles, storage firmware roles, or just trying C) and opens the matching part of the site. **Getting started** in the left navigation brings it back.

## The dashboard

After the first visit the trainer opens on the **Dashboard**:

- **Continue learning** is a terminal window showing the problem you last opened, its topic, how much of that topic you have solved and a peek at your code in that file, with one button to carry on.
- Three tiles show problems solved, quiz answers correct and your practice streak, each with a progress ring.
- **Commit history** is a 20-week heatmap of the days you practised; hover a square for that day's count.
- **Learning paths** has a card per problem topic with its difficulty range, problem count, total target time and progress. A card opens the first unsolved problem in that topic.
- **Up next** lists what is worth doing now: Smart review items due today, the next unfinished training-plan day, the next quiz topic and the mock test. **Weekly activity** charts how many things you practised on each of the last 7 days.
- The progress card (with **Export progress** and **Import from file**) and the cloud backup card sit underneath.

## Progress report

**Progress report** in the left navigation (or *Full progress report* under the weekly chart) is a page of charts built from this browser's record:

- Six headline numbers: problems solved, quiz accuracy (last answer right), days practised in the last 30, items mastered in Smart review, best mock score and strong interview answers.
- A **practice calendar** of up to a year, one square per day.
- **Problems solved over time**, a running total.
- **This week against last week**: things practised, days practised, problems solved and quiz questions answered over the last 7 days next to the 7 before, and your latest mock score next to the previous one.
- **Problems by topic** and **by difficulty**, plus where all problems stand: solved without hints, solved with hints, tried, not started.
- **Quiz by topic**: questions answered correctly in each study topic.
- **Smart review**: how many questions and problems are not started, learning, reviewing or mastered, and how many come back on each of the next 14 days.
- **Mock test scores** over your last tests, and **interview answers** by your own rating and by round.

Hover or tab to any bar, square or point for its exact value, and open *Show as a table* under a chart for the numbers. **Download CSV** saves one row per problem (status, solved date, hints opened, best time, review stage and next review). **Print or save as PDF** prints just the report.

The trainer looks like a code editor, dark by default when your system is (the theme button switches between system, light and dark). The left navigation opens every part of the site, grouped into workspace, practise, study, remember and rehearse. The top bar shows where you are as a path, and the status bar along the bottom shows the compiler status, problems solved and your streak. When a check run passes, the result panel pulses and a burst of code characters flies out of **Run checks** (skipped if your system asks for reduced motion). On a wide screen the problem's brief sits beside the editor, which stays in view while you scroll. The search box in the top bar (**Ctrl+K**, or **⌘K** on a Mac) finds problems, quiz topics, learning-guide areas, plan days and sections; use the arrow keys and Enter to open one. The bell shows a red dot when Smart review has items due. The button beside the logo collapses the navigation to a rail of icons (each shows its name on hover) and the trainer remembers the choice. On a phone the navigation becomes a scrolling row at the top.

Each study guide has numbered sections (two columns on a wide screen) with an **On this page** list and the **Worth saying in the interview** tips beside it, and ends with **Examples you can run**: four short, complete C programs per topic (48 in all), each showing one idea with syntax-highlighted code, what to notice, and its output behind *Show the output* so you can predict it first. **Open in sandbox and run** loads an example into the C sandbox and runs it, so you can change it and see what happens.

## Practise: coding problems

51 problems in ten topics, 14 easy, 30 medium and 7 hard:

| Topic | Problems |
|---|---|
| Bits and registers | Bit operations, count bits and powers of two, register bit fields, reverse bits and swap bytes, BCD for an RTC chip, highest set bit and next power of two, bitmap block allocator |
| Memory and pointers | Align an address, memmove with overlap, fixed-block memory pool, aligned malloc and free |
| Lists and strings | Reverse a linked list, find a loop and the middle, safe string copy, split a CLI command, integer to string, reverse the words |
| Data and protocols | Endian-safe byte access, ring buffer, CRC-16/CCITT, parse an unsigned integer |
| Math and signal processing | Saturating and Q15 arithmetic, moving average filter, lookup table interpolation |
| Networking | Subnet masks and prefixes, parse an IPv4 address, MAC addresses, Internet checksum, Ethernet and VLAN header, validate an IPv4 header, MAC learning table |
| Platform and hardware | Poll a register with a timeout, temperature sensor reading, software timers |
| State machines | Button debouncer, fan control with hysteresis |
| Storage and NAND | NAND page addressing, bad block table, Hamming SEC-DED for a byte, wear levelling, page-mapped FTL with garbage collection, SATA command FIS, PCIe config space, NVMe submission and completion queues |
| Find the bug | ADC peak macros, frame checksum as hex, modem counters report, tick timeouts, dual encoder fusion, UART receive FIFO, SCSI READ(10) handler |

Each problem has a difficulty, a target time and the follow-up questions interviewers commonly ask next. The **Find the bug** problems copy a common written-test format: the starter is realistic code that compiles cleanly but has two or three planted bugs (macro pitfalls, sign extension, promotion, off-by-one, wraparound), and the checks pass once every bug is fixed.

1. Open **Problems** and pick one from the list beside the editor (or the picker on a narrow screen), or open a learning path on the dashboard. Edit the C code and choose **Run checks** (Ctrl+Enter).
2. Fix compiler errors, failing checks or undefined-behaviour crashes. Lines with errors are marked in the editor's gutter, and each `file.c:line:col` in the output jumps to that spot.
3. If you are stuck, the **Stuck?** box reveals three hints one at a time, from a nudge to nearly the code, and then a model solution with an explanation that can be loaded into the editor.
4. Read the follow-up questions and answer them out loud, then open **Model answer** under each one to compare. **Download .c** keeps your solution.

The editor highlights C, matches brackets, keeps your indentation and has full undo (Ctrl+Z). Tab indents; press Escape first if you want Tab to move focus out of the editor.

**Start timed attempt** turns a problem into a mini interview: it counts down from the target time, hides the hints, and records your time when the checks pass. The best time shows next to the target.

## Study: guides, quizzes and the learning guide

- **Study guide and quiz** covers the spoken part of the interview in twelve topics: C and the compiler, pointers and arrays, memory management, interrupts and concurrency, RTOS, embedded memory, hardware and buses, reliability and boot, read the code, networking, NAND flash and FTL, and storage interfaces. Each topic opens on a study guide with notes, code examples and points worth saying in an interview, then multiple-choice questions with explanations (126 in all, plus a shuffled mixed review). **Read the code** asks "what does this print?" and "what is wrong with this code?" about short snippets; every printed answer is confirmed by compiling and running the snippet. Keys 1–4 choose an answer and Enter checks it.
- The **Learning guide** sums everything up in 13 areas, each split into *what to remember* (facts, numbers and syntax to know by heart) and *what to understand* (ideas to explain in your own words), with links to the matching guides, quizzes and plan days.
- The **storage firmware track** ([`docs/storage-firmware-plan.md`](../docs/storage-firmware-plan.md)) is a 3-week plan for SSD, flash-controller and other storage roles that ask for SATA, SAS, PCIe or NAND. It orders the *NAND flash and FTL* and *Storage interfaces* guides, the *Storage and NAND* problems and the matching interview questions, and adds hands-on work with real Linux tools. The welcome page's *storage firmware roles* path opens it at the NAND guide.
- The **14-day training plan** orders the problems for network platform software roles, such as C developers on switches, routers and access points. It adds study questions on networking, Linux, concurrency, debugging and behavioural interviews, and each day has its own study guide and 5-question quiz.

## Remember: flashcards and the mistake notebook

- **Flashcards** turn the 105 *What to remember* lines of the learning guide into quick cards: a line written as "label: fact" asks for the fact, otherwise its key term is blanked out. Say the answer, press Space to turn the card, then **1** (didn't know) or **2** (knew it). Known cards come back after 1, 3, 7, 16, 35 and 90 days; missed ones come back later in the session and tomorrow. Pick one learning-guide area or study across all of them.
- **Mistakes** collects every quiz question whose last answer was wrong, with the right answer and the explanation, and every problem whose checks still fail or that you solved with the model solution open. Write down why each one went wrong, mark it understood when it has sunk in (a new mistake brings it back), or practise all the wrong questions again in one go. The count shows in the left navigation.

## Remember: Smart review

**Smart review** (in the left navigation, with a count of items due) is spaced repetition for everything you have practised. Each quiz question you answer and each problem you solve is scheduled to come back just before you would forget it: a clean answer pushes it further out (1, 3, 7, 16, 35, then 90 days), while a wrong answer, a problem solved with hints or the solution, a timed solve over the target, or *I've forgotten this one* brings it back tomorrow. Answering an item early, before it is due, does not move it up.

- **Questions due** are reviewed in rounds of up to 15, most overdue first, in the normal quiz view. Mock test answers count as reviews too.
- **Problems due** are re-solved from the starter code with no hints. The attempt uses its own draft, so your saved solution is untouched; when the checks pass, the review is recorded and your solution comes back so you can compare the two. *Stop review* leaves without recording anything.
- **Weak spots** ranks topics from your own record: quiz topics by how many answered questions were right last time, problem topics by solved cleanly, solved with help or not solved yet. Each links to the study guide or a problem to practise.
- The page also shows today's count, a **practice streak** (also on the dashboard) and the last four weeks of activity.

Existing progress is scheduled automatically the first time Smart review runs. The schedule is saved with the rest of your progress, so **Export progress** includes it.

## Install and offline use

The deployed site can be installed as an app: **Install app** in the header (Chrome and Edge on desktop and Android), or **Share → Add to Home Screen** in Safari on iPhone and iPad. Installed or not, a service worker keeps the app *and* the ~28 MB compiler in the browser's cache after the first visit, so problems, checks, the sandbox and quizzes all work without a connection. The header says *works offline* once everything is cached. The automatic cloud backup still needs a connection; changes made offline are backed up when you reconnect.

The service worker (`dist/sw.js`) is generated at build time from `sw-template.js` by a small plugin in `vite.config.js`, using the exact file list of that build. The page itself loads network first, so a new deploy shows up on the next visit; the compiler is cached under its version number, so app deploys do not download it again. `pnpm dev` and the one-file build do not use it. Icons are generated by `node make-icons.mjs` into `public/icons/`.

## Rehearse: mock interview test

The **Mock interview test** rehearses a whole embedded interview round: 10 concept questions dealt across topics (networking and the storage topics left out, as they are role-specific), then two coding problems from the same general topics, one easier and one harder, under one clock of 30 to 50 minutes. There are no hints and no feedback until you submit. The test problems start from the starter code in their own drafts, so your saved work is untouched, and the test submits itself when time runs out, even if the page was closed. The scorecard weighs the questions 40% and the coding 60%, lists the missed questions with explanations, links the study guides for weak topics and the problems to retry, and keeps a history of the last 10 attempts.

## Rehearse: interview practice run

The **Interview practice run** covers the spoken part of the interview, built from my resume: 46 questions in six rounds.

| Round | What it covers |
|---|---|
| Opening and motivation | Tell me about yourself, why leave, why Singapore, why this company, strengths and a weakness |
| Leading the team | The Modem Section Lead role: priorities, a struggling engineer, leading change, leading former peers, cross-site work, being hands-on |
| Technical deep dives | The resume lines interviewers dig into: the hardest bug, A/B firmware updates, test design, bootloaders, CAN, BSW, a modem driver, IMS, integrating changes, EN 18031, ISR data sharing, Qualcomm tools, a walkthrough of the firmware project in this repository, and for storage roles: ramping up on SATA, SAS and NAND, one NVMe read end to end, and the FTL |
| Your career story | Why a general embedded role, why storage firmware, mechatronics to software, three companies in five years, five years from now |
| Behavioural (STAR) | Disagreement, mistake, deadline, customer issue, explaining to non-engineers, learning fast, disagreeing with a manager |
| Singapore and closing | Notice period, work pass, salary, relocation, and the questions to ask them |

- A **short run** (5 questions, about 10 minutes) or a **full run** (10 questions across every round, about 25 minutes) asks one question at a time and always opens with *tell me about yourself*. Questions you rated *needs work* or have not practised come first. **Practise my weak answers** runs only the ones marked *needs work*.
- Each question shows a target length and a clock. Answer **out loud**, then open the guide: what the interviewer is testing, the points to hit, what to avoid and the likely follow-ups. Rate the answer *Needs work*, *Okay* or *Strong*.
- **Record my answer** records from the microphone so you can hear yourself back. The audio stays in memory for that tab only; it is never saved or uploaded.
- **My answer notes** under each guide keep your own version of the answer. Text in [square brackets] in a guide marks the specifics only you can fill in, such as numbers and outcomes.
- The **question bank** lists every question by round with your latest rating, and the overview keeps the last 10 runs. Ratings, notes and history are saved with the rest of your progress, so **Export progress** includes them. Each rated answer counts toward the practice streak.

The questions live in `interview.js`. This repository is public, so keep them to what is on the public resume: no customer data, chipset part numbers, internal ticket ids or anything confidential about an employer. Write private specifics in the notes, which stay in your browser.

## Rehearse: STAR stories

**STAR stories** has the classic behavioural questions (hardest bug, a conflict, a mistake you made, why this company…), grouped by what they test. Each opens to what the interviewer is checking, tips and pitfalls, and four boxes for your own story in STAR form: Situation, Task, Action, Result. Tick *practised out loud* once you can tell it in about two minutes. Stories are saved in this browser and included in Export progress.

## Tools

- The **C sandbox** is a free editor for trying things out: write any C program, give it optional stdin, and choose **Run** to see its output and exit code. It uses the same strict flags as the problems. **Copy share link** puts the code and input into the part of a link after `#`, so nothing is uploaded; whoever opens it sees that code, and their own saved draft is only replaced once they edit it.
- The **theme** button in the top bar switches between the system setting, light and dark.
- **Export progress** in the progress card on the dashboard saves everything to one JSON file, and **Import from file** restores it here or on another computer. Drafts, results, plan ticks, quiz answers, hints, best times, mock test history, the Smart review schedule and sandbox code live in this browser's local storage, so clearing site data removes them.

## Run locally

Requirements: Node.js 22.12 or later. From this folder, run:

```sh
pnpm install
pnpm dev
```

Open the local URL shown by Vite. `pnpm build` creates a static production site in `dist/`, and `pnpm verify` checks the content (see [Adding a problem](#adding-a-problem)), including the shape of every interview question. `pnpm test:e2e` runs the Playwright browser tests against that build (run `pnpm build` first; `PW_CHANNEL=chrome pnpm test:e2e` uses your installed Chrome instead of downloading a browser). GitHub Actions runs both builds, `pnpm verify` and the browser tests on every push and pull request (`.github/workflows/trainer.yml`).

### One-file version for offline study

`pnpm build:single` writes the whole trainer into one file, `dist-single/embedded-c-trainer.html`. Open it straight from disk in Chrome, Edge or Firefox; no server is needed. The ~28 MB compiler runtime is too large to embed, so the file downloads it from jsDelivr the first time you run code, and the browser caches it. It has no cloud backup. Rebuild the file after changing any content file.

## How checking works

- Code is compiled as strict C11 with `-Wall -Wextra -Werror -pedantic` and clang's undefined-behaviour sanitizer in trap mode. Shifting by the full width, signed overflow, NULL or misaligned pointers, and out-of-bounds array indexes crash instead of silently "working".
- Every check runs and the page shows a pass/fail checklist. If the program crashes, the checker re-runs each check on its own to report which ones crashed.
- Some problems also have source rules, such as "does not call memcpy or memmove", which are checked on the code with comments removed.
- After the checks, the learner's own `main` (if any) is compiled and run on its own, and its output and exit code appear in the **Program output** panel.

## Project files

| File | What it holds |
|---|---|
| `index.html`, `styles.css`, `app.js` | The page, its styles, and all of its behaviour |
| `problems.js` | The coding problems: text, starter code, checks and source rules |
| `hints.js` | Hints, model solutions and explanations, one entry per problem |
| `checks.js`, `compiler-worker.js` | The checker and the worker that runs the compiler |
| `guide.js`, `quiz.js` | The topic study guides and their quiz questions |
| `plan.js`, `plan-guide.js` | The 14-day plan, and each day's guide and quiz |
| `interview.js` | The interview practice run questions and their answer guides |
| `notes.js` | The learning guide |
| `verify-solutions.mjs` | `pnpm verify`: checks every starter, model solution and printed quiz answer |
| `build-single.mjs` | `pnpm build:single`: the offline one-file build |
| `sw-template.js`, `vite.config.js` | The offline service worker and the build plugin that writes `dist/sw.js` |
| `public/manifest.webmanifest`, `public/icons/`, `make-icons.mjs` | The installable-app manifest, its icons, and the script that draws them |
| `supabase-trainer.js`, `supabase-schema.sql` | Automatic cloud backup to Supabase, no sign-in |
| `code-editor.js` | The CodeMirror code editor: C highlighting, bracket matching, auto-indent, undo, and the compiler's error marks |
| `answers.js` | Model answers to every problem's follow-up questions |
| `examples.js`, `examples/*.js`, `verify-examples.mjs` | Worked examples for each study guide, one file per topic; `node verify-examples.mjs [topic…]` compiles and runs them quickly |
| `behavioural.js` | Behavioural questions and the STAR frame for the STAR stories page |
| `tests/`, `playwright.config.js` | Browser tests (Playwright): the main paths, the newer pages, and automated accessibility checks on every page in both themes |

## Adding a problem

Problems live in `problems.js`. Each entry has the text shown on the page, a starter (which must compile), a C `prelude` with test helpers, `checks` as `[label, C expression]` pairs, and optional `forbid` rules. The problem list, picker, dashboard learning paths, progress card, search and mock test are generated from this list. A new topic gets a default icon on the dashboard; give it its own in `TOPIC_ART` in `app.js`. To include it in the training plan, add its id to a day in `plan.js`. Bump `CHECKER_VERSION` in `problems.js` whenever checks get stricter, so earlier passes have to be re-run.

Give the problem an entry in `hints.js` too: three graded hints, a model solution and a short explanation, and an entry in `answers.js` with one model answer per follow-up question. Then run `pnpm verify`. It uses the real checker in Node and fails if any starter does not compile or already passes, if any model solution no longer passes its checks, or if a follow-up question has no model answer. Run it after changing any problem's checks as well; CI runs it on every push. The problem counts, the difficulty split and the topic table in this README and the root README are written by hand, so update them too.

A "what does this print?" quiz question can carry `verify: { program, prints }`: the complete program it shows and its exact output. `pnpm verify` compiles and runs it, so the answer key cannot drift from what the code really does.

## Deploy to Vercel

Import the GitHub repository into Vercel and set **Root Directory** to `trainer`. Leave the framework preset as Vite, use `pnpm build` as the build command, and `dist` as the output directory. The build copies the compiler's WebAssembly assets into the static site. Git-connected Vercel projects can create a preview deployment for each pull request and deploy production when the configured production branch changes.

## Supabase cloud backup

There is no sign-in. The **Cloud backup** card under the progress card backs up everything the browser stores for the trainer (the same contents as **Export progress**) to Supabase a few seconds after each change, and again when the tab is hidden.

- Each browser makes a random **backup code** the first time (24 letters and digits, about 120 bits) and shows it in the card. To carry progress to another device, open the trainer there and enter the code under **Restore from another device**. That replaces the device's progress and from then on both devices back up to the same code. The most recent save wins; nothing is merged.
- The code is the only key: anyone who has it can load and overwrite that backup, so keep it private. Clearing site data loses the code too, so note it down or use **Export progress** as well.
- The database stores only a SHA-256 hash of the code. The table is closed to the browser; it can reach backups only through the `trainer_backup_save` and `trainer_backup_load` functions, so nobody can list or read other backups. The browser uses a publishable key; never put a service-role key in the site.

1. Run `supabase-schema.sql` in the Supabase project's SQL Editor. It is safe to run again. Supabase Auth and email settings are no longer needed.
2. In Vercel, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for Production, Preview, and Development, then redeploy.

Copy `.env.example` to `.env.local` for local development. Without these variables the card says *Not configured* and progress still saves in the browser.

The compiler runtime is provided by [`@live-codes/clang-wasm`](https://www.npmjs.com/package/@live-codes/clang-wasm).

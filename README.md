# Embedded C Interview Prep

[![Trainer](https://github.com/aiimanfrhn/cellular-iot-firmware/actions/workflows/trainer.yml/badge.svg)](https://github.com/aiimanfrhn/cellular-iot-firmware/actions/workflows/trainer.yml)
[![Firmware](https://github.com/aiimanfrhn/cellular-iot-firmware/actions/workflows/firmware.yml/badge.svg)](https://github.com/aiimanfrhn/cellular-iot-firmware/actions/workflows/firmware.yml)

Preparation for embedded and firmware software engineering interviews, aimed at roles in Singapore's automotive, semiconductor, consumer-electronics and industrial companies. The centre of the repository is the **Embedded C Trainer**: a practice site that runs in the browser, where a real C compiler checks your answers to classic embedded interview problems.

The project started as a 12-week cellular IoT firmware portfolio plan. Interview preparation became the main goal, with a six-week [interview prep plan](docs/interview-prep-plan.md); the hands-on firmware plan is kept for later (see [Hands-on firmware project](#hands-on-firmware-project)).

## Embedded C Trainer

The trainer lives in [`trainer/`](trainer/). Everything runs in the browser: clang compiled to WebAssembly builds and runs your code, so there is nothing to install and your code is not uploaded.

- **51 coding problems** in ten topics: bits and registers, memory and pointers, lists and strings, data and protocols, math and signal processing, networking, platform and hardware, state machines, storage and NAND, and find the bug, where the starter code has planted bugs to fix (14 easy, 30 medium, 7 hard). Each problem has a target time, the follow-up questions interviewers ask next, three graded hints, a model solution and a model answer to each follow-up question.
- **Strict checking**: C11 with warnings as errors and undefined-behaviour traps, so a shift by 32 or a signed overflow fails instead of silently working. Compiler errors are marked on the line in the editor.
- **Mock interview test**: 10 concept questions and 2 coding problems under one clock, with no hints until you submit, then a scorecard, the questions to review and what to study next.
- **Interview practice run**: 46 spoken questions built from my resume, in six rounds (opening, leadership, technical deep dives, career story, behavioural and Singapore logistics). A run asks one question at a time with a target length; you answer out loud, can record yourself, then check the guide (what they are testing, points to hit, pitfalls, likely follow-ups), rate the answer and keep your own notes. Weak answers come back in the next run.
- **Study material**: twelve study guides with 126 quiz questions on C, pointers, memory, interrupts, RTOS, embedded memory, buses, reliability, reading code ("what does this print?"), networking, NAND flash and the FTL, and storage interfaces (SATA, SAS, PCIe, NVMe), plus a one-page learning guide of what to remember and understand.
- **Smart review**: spaced repetition that brings back missed quiz questions and solved problems just before you would forget them (re-solved from the starter, without touching your saved solution), plus weak topics ranked from your own record and a practice streak.
- **Worked examples**: 48 short, complete C programs under the study guides (four per topic), each with what to notice and its exact output, checked by the real compiler, and one click to run and change them in the sandbox.
- **Flashcards, a mistake notebook and STAR stories**: 105 recall cards from the learning guide on their own spaced schedule; every wrong quiz answer and failing problem in one list with a note on why it went wrong; and 14 behavioural questions with boxes for your own Situation, Task, Action and Result.
- **Installable and offline**: install it as an app on a phone or computer; after the first visit the app and the compiler are cached, so practice works without a connection.
- **Timed attempts** on single problems, a **C sandbox** with shareable links, a **14-day plan** for network platform roles, a **3-week storage firmware track** ([plan](docs/storage-firmware-plan.md)), light and dark themes, and progress export and import.

Run it locally (Node.js 22.12 or later):

```sh
cd trainer
pnpm install
pnpm dev
```

Every push is checked by GitHub Actions: both builds, plus `pnpm verify`, which compiles every starter and model solution and runs every "what does this print?" answer.

[`trainer/README.md`](trainer/README.md) covers every feature, the offline one-file build, how checking works, how to add a problem, and deployment.

### A suggested way to use it

The [interview prep plan](docs/interview-prep-plan.md) lays this out week by week, with a job-search track alongside. In short:

1. Start with the welcome page, or the study guide for any topic that feels rusty.
2. Work through the problems by topic. Solve each one under its target time, using hints only when stuck, then answer its follow-up questions out loud.
3. Take the mock interview test every week or two. Study the topics it flags and retry the problems you missed.
4. Do an interview practice run each week for the spoken part, and write your own version of each answer in its notes.
5. Before an interview, read the learning guide end to end, take one more mock test and do a full practice run.

## Repository layout

| Path | What it holds |
|---|---|
| [`trainer/`](trainer/) | The Embedded C Trainer web app |
| [`docs/interview-prep-plan.md`](docs/interview-prep-plan.md) | The six-week interview prep plan |
| [`docs/storage-firmware-plan.md`](docs/storage-firmware-plan.md) | A 3-week track for storage firmware roles: NAND, FTL, SATA, SAS, PCIe and NVMe |
| [`docs/learning-log.md`](docs/learning-log.md) | A weekly log of progress, scores and weak spots |
| [`docs/architecture.md`](docs/architecture.md) | How the trainer is built, and notes for the firmware project |
| [`docs/firmware-project-plan.md`](docs/firmware-project-plan.md) | The follow-on hands-on firmware project plan |
| [`firmware/`](firmware/) | The cellular IoT firmware core: UART ring buffer, AT parser, modem state machine, telemetry frames, and a host program |
| [`tests/`](tests/) | C unit tests for the firmware core |
| [`tools/`](tools/) | Python modem simulator, integration tests and the test runner |
| [`CLAUDE.md`](CLAUDE.md) | Commands, file map and content conventions for AI coding agents |

## Hands-on firmware project

The goal is device firmware that reads a sensor, controls a cellular modem over UART, recovers from failures and sends telemetry. It covers MCU peripherals, an AT-command driver and state machine, an RTOS, a watchdog and Python test tooling, week by week in the [firmware project plan](docs/firmware-project-plan.md).

The hardware-independent core is built and tested on a PC, ready to move onto a board:

- **UART receive ring buffer**, safe with one interrupt writing and the main loop reading, with an overflow count.
- **AT response parser**: bytes to lines with any CR/LF mix, final result codes, `+CME ERROR: n`, unsolicited result codes, and field parsing. Garbage and overlong lines are dropped and counted.
- **Modem state machine**: probe, configure, SIM check, network registration (3GPP TS 27.007), ready, with per-command timeouts, bounded retries, capped exponential backoff and full reconnect after the link drops.
- **Telemetry frames** with CRC-16/CCITT-FALSE, and a validating decoder.
- Time is passed in and the hardware sits behind a two-function HAL, so the same code runs on the host now and an MCU later. There is no dynamic allocation.

`python tools/run_tests.py` builds it with strict C11 and the sanitizers. It runs the C unit tests, then integration tests in which a Python modem simulator drives the host program through 11 scenarios: normal start-up, no SIM, locked SIM, slow registration, denied then recovered, link drop, link lost, garbled replies, unresponsive modem, buffer flood and telemetry. CI runs it with gcc and clang on every change. Start with [`firmware/README.md`](firmware/README.md) for the design and the trade-offs worth discussing in an interview. Board bring-up, a real sensor and the RTOS port are next.

## Safety and confidentiality

This is a personal learning project. Do not add employer source code, customer or carrier certification data, credentials, proprietary AT-command extensions or confidential module details. Use public documentation only. Never commit secrets: use local environment variables or an untracked configuration file such as `trainer/.env.local`.

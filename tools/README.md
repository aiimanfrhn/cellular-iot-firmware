# Tools

Python tooling for the firmware core: the build script, a test runner, an AT modem simulator and the integration tests that use it. Python 3.9 or later, standard library only. Keep credentials and private test data out of the repository.

| File | What it does |
|---|---|
| `run_tests.py` | Builds everything, runs the C unit tests, then the integration tests. Exits non-zero on any failure |
| `build.py` | Finds the compiler, picks the flags, checks which sanitizers really work, builds `build/unit_tests` and `build/device` |
| `modem_sim.py` | Plays a cellular modem against the host build of the firmware, with scenarios |
| `test_integration.py` | `unittest` tests: the device protocol, the telemetry decoder, and one test per scenario |

## Running

```sh
python tools/run_tests.py                 # everything
python tools/run_tests.py --sanitize on   # insist on ASan + UBSan (CI does this)
python tools/run_tests.py --sanitize off  # plain build
CC=clang python tools/run_tests.py        # another compiler
CC="python -m ziglang cc" python tools/run_tests.py
python -m unittest discover -s tools -v   # integration tests only (builds the device if needed)
```

`build.py` takes the compiler from `$CC` (several words allowed), or uses the first of `cc`, `gcc` and `clang` on `PATH`. With `--sanitize auto` (the default) it compiles and runs a small program with a deliberate bug for each sanitizer and uses only those that catch it, because some compilers accept the flag and do nothing: zig cc on Windows, for example, accepts `-fsanitize=address` but only UBSan is active.

## The modem simulator

```sh
python tools/modem_sim.py --list
python tools/modem_sim.py --scenario denied_then_recovered
python tools/modem_sim.py --scenario all --quiet
```

The simulator starts `build/device` (the firmware core compiled for the PC, see [`firmware/host/main.c`](../firmware/host/main.c)) and talks to it over pipes. Every command the firmware writes to its "UART" comes out on stdout; the simulator decides how a modem in the chosen scenario would answer and writes the answer back as bytes, after a latency it chooses. It also sends `+CEREG: <stat>` URCs when its simulated network changes, once the firmware has enabled them with `AT+CEREG=1`.

Time is virtual. The device's clock only moves when the simulator sends `tick`, so a scenario covering two minutes of timeouts and backoff runs in a few milliseconds of real time, and every run is the same. The `garbled` scenario uses a seeded random generator; `--seed` picks another sequence.

Part of a transcript:

```
    3080 ms  device --> AT+CPIN?
    3100 ms  modem  <-- \r\n+CPIN: READY\r\n\r\nOK\r\n
    3100 ms  state      SIM_CHECK -> REGISTERING (none)
    3100 ms  device --> AT+CEREG?
    3120 ms  modem  <-- \r\n+CEREG: 1,3\r\n\r\nOK\r\n
    3120 ms  power      off
    3120 ms  state      REGISTERING -> BACKOFF (reg-denied)
```

### Scenarios

| Scenario | The modem does | Expected outcome |
|---|---|---|
| `happy` | Answers everything; registers 1.5 s after power-on | `READY` in about 3.1 s, commands in the exact order, no retries |
| `no_sim` | `+CME ERROR: 10` to every `AT+CPIN?` | `FAILED` (sim-error) after exactly 3 x (1 + 5) attempts, backoffs growing up to the cap |
| `sim_locked` | `+CPIN: SIM PIN` | `FAILED` (sim-locked) after one query, no power cycle |
| `slow_registration` | Searching for 25 s | `READY` after repeated polls `reg_poll_ms` apart, no recovery |
| `denied_then_recovered` | Registration denied until a power cycle | One backoff (reg-denied), then `READY` |
| `link_drop` | Loses the cell for 4 s while `READY` | `REGISTERING` (link-lost), back to `READY` on the URC, no power cycle |
| `link_lost` | Drops off the network until power-cycled | `REGISTERING`, then a full reconnect after `reg_timeout_ms`, then `READY` |
| `garbled` | Binary junk, banner text, 300-character lines, corrupted `OK`, unknown and malformed URCs, responses split into 1–7 byte pieces, 12% of responses lost | `READY` within the retry and recovery budget; run with five seeds |
| `unresponsive` | Never answers | `FAILED` (no-response) after exactly 18 `AT` probes and nothing else; modem left off |
| `flood` | Sends 1000 junk bytes with no line ending before one answer | Receive buffer overflow counted, junk dropped as an overlong line, `READY` after one retry |
| `telemetry` | Normal; the device sends a frame every 5 s | Six frames, each decoded in Python with an independent CRC; sequence numbers 0, 1, 2, ... |

Each scenario's expectations live next to it in `modem_sim.py`, so the command-line tool and the tests check the same things. Bounds are worked out from the `config` line the device prints at start, not copied into the tests.

### The device protocol

`build/device` reads one command per line on stdin: `rx <hex>` (bytes from the modem, pushed through the ring buffer as the receive interrupt would), `tick <ms>`, `stats` and `quit`. It answers each with `sync <ms>` after any events: `tx`, `state`, `power`, `telemetry`. The full description is at the top of `firmware/host/main.c`.

## Later: real hardware

The scenario logic (`Modem` and its subclasses) does not depend on the pipe transport. With a board, a serial transport using pyserial and real time can drive the same scenarios against a USB-serial adapter standing in for the modem, or record a real modem's responses for replay. That is plan week 9's on-target half and is not built yet.

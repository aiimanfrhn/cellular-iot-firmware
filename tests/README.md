# Tests

Host-side C unit tests for the firmware core in [`firmware/`](../firmware/README.md). They run on a PC with no modem and no board, in a fraction of a second.

## Running

```sh
python tools/run_tests.py
```

This builds `build/unit_tests` from `firmware/src/*.c` and `tests/*.c` with strict flags (`-std=c11 -Wall -Wextra -Werror -pedantic`, plus AddressSanitizer and UndefinedBehaviorSanitizer where the compiler supports them), runs it, and then runs the integration tests in [`tools/`](../tools/README.md). Set `CC` to choose the compiler, for example `CC=clang` or `CC="python -m ziglang cc"`.

The binary prints one line per test and a summary, and exits non-zero if any check failed:

```
ok   test_line_split_across_chunks
...
46 tests, 412 checks: 0 tests failed, 0 checks failed
```

## The harness

`test_harness.h` is about 60 lines with no dependencies: `CHECK(cond)`, `CHECK_EQ(a, b)` and `CHECK_STR(a, b)` record a failure with its file and line and carry on, so one run shows every broken check. Each test file has one `run_*_tests` function, called from `test_main.c`.

The modem tests use a fake HAL: it records every byte the driver writes and every power change, and owns the millisecond clock. A test advances the clock, feeds response bytes and checks which commands and states result. Nothing sleeps, so a 120-second registration timeout takes microseconds.

## What is covered

| File | Covers |
|---|---|
| `test_ringbuf.c` | Size validation; FIFO order; all slots usable; overflow drops the newest byte and is counted; 1000 wrap-arounds of the storage; the free-running counters wrapping past 2^32 |
| `test_at.c` | CR LF, LF, CR and LF CR endings and blank lines; a response split at every possible byte boundary; a 128-character line kept and a longer one dropped with resynchronisation; control and non-ASCII bytes; `OK`, `ERROR`, `NO CARRIER`, `+CME ERROR: <n>` and verbose `+CME ERROR` text; near misses such as `OKAY`; parameter parsing with quoted commas, empty fields and int32 overflow; `+CEREG`/`+CREG` read responses and URCs, out-of-range values |
| `test_telemetry.c` | CRC-16/CCITT-FALSE check value (`"123456789"` = `0x29B1`) and incremental use; byte-exact big-endian layout; round trip including extreme values; bad length, magic and version; every single-bit error detected; out-of-range humidity |
| `test_modem.c` | Happy path and exact command order; echo before `ATE0`; byte-by-byte responses; roaming; probe timeouts, retry count and delay; late replies ignored; backoff doubling, cap, overflow safety and reset after success; an unresponsive modem gives up after exactly (1 + 3 recoveries) x 3 probes at a known time; `ERROR` on configuration; no SIM (`+CME ERROR: 10`); locked SIM not retried; `OK` without `+CPIN:`; searching then registered; registration URC between polls; a URC that looks like the read response; denied then recovered after a power cycle; registration timeout; malformed `+CEREG`; link loss by URC with soft recovery; link loss that needs a full reconnect; health checks that find silent de-registration or a dead modem; stale responses after a state change; noise, overlong and garbage lines; the 32-bit clock wrapping during bring-up; `AT+CSODCP` formatting, limits, and failures that are not retried |

Every scenario that can loop (retries, polling, recovery) has a test that checks it stops, and after how many attempts.

## Not covered here

- Timing on real hardware, interrupt latency and true concurrency between the receive interrupt and the main loop. The ring buffer's design is reviewed rather than stress-tested; that needs the board.
- Behaviour of real modems, which differ in boot time, URC timing and error codes. The simulator in `tools/` covers the documented behaviour only.

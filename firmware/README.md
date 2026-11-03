# Firmware

The hardware-independent core of a cellular IoT device: UART receive buffering, AT response parsing, a modem connection state machine with bounded retries and recovery, and a telemetry frame with a CRC. It is plain C11 with no dynamic allocation, and it builds and runs on a PC today. Board bring-up, the sensor driver and the RTOS port come later (see the [firmware project plan](../docs/firmware-project-plan.md)); they plug in behind the same interfaces.

- Unit tests: [`tests/`](../tests/README.md)
- Modem simulator, integration tests and the test runner: [`tools/`](../tools/README.md)

## Layout

| Path | What it holds |
|---|---|
| `include/hal.h` | The two things the core needs from hardware: write bytes to the modem, switch the modem's power |
| `include/ringbuf.h`, `src/ringbuf.c` | Lock-free single-producer, single-consumer byte ring buffer for UART receive |
| `include/at.h`, `src/at.c` | Line assembler (bytes to lines) and AT response parser (lines to meaning) |
| `include/modem.h`, `src/modem.c` | Modem connection state machine |
| `include/telemetry.h`, `src/telemetry.c` | CRC-16/CCITT-FALSE and a 17-byte telemetry frame encoder and decoder |
| `host/main.c` | The core running on a PC, driven over stdin/stdout by the modem simulator |

## Architecture

```
            interrupt context          |            main loop / modem task
                                       |
 UART RX --> ringbuf_put() --> [ ring buffer 256 B ] --> ringbuf_read()
                                       |                      |
                                       |                      v
                                       |               modem_rx(bytes, now)
                                       |                      |
                                       |          at_line_feed(): bytes -> lines
                                       |          at_classify():  OK / ERROR /
                                       |                          +CME ERROR / +X: ...
                                       |                      |
 SysTick --> millisecond counter ------+----> modem_poll(now) |
                                       |          state machine, timers, retries
                                       |                      |
 UART TX <-- hal.write() <-------------+----------- AT commands
 PWRKEY  <-- hal.set_power() <---------+----------- power cycle on recovery
                                       |
                                       |   application: telemetry_encode() + CRC
                                       |                --> modem_send_data()
```

On a PC, `host/main.c` plays every box on the left: bytes from the simulator go into the ring buffer as the interrupt would put them there, commands are printed instead of transmitted, and the millisecond counter is a virtual clock.

## Modules

**Ring buffer.** Head and tail are free-running 32-bit counters, so `head - tail` is always the fill level, all slots are usable and the full and empty cases never look alike. The size must be a power of two, so wrapping is a mask. Only the interrupt writes `head` and only the main loop writes `tail`; both are single aligned words, so no lock or interrupt masking is needed on a single-core Cortex-M. When the buffer is full the new byte is dropped and an overflow counter goes up, which tells you the next line is damaged.

**Line assembler.** A line ends at CR or LF, so `\r\n`, `\n`, `\r` and `\n\r` all work and the empty lines in between are skipped. A line longer than 128 characters is discarded up to its terminator and counted once; a line with control or non-ASCII bytes is discarded and counted. Neither can overrun the buffer, and the assembler is back in step at the next line ending. Chunk boundaries do not matter: a response can arrive one byte at a time.

**Response parser.** Classifies a line as `OK`, a failure result (`ERROR`, `NO CARRIER` and the other V.250 codes), `+CME ERROR: <n>` (with the number extracted, or -1 for verbose text), a command echo, a `+NAME: ...` line, or anything else. `at_param_int` reads the n-th comma-separated parameter and steps over quoted strings that contain commas. `at_parse_reg` reads `<stat>` from `+CEREG`/`+CREG`, either from a read response (`+CEREG: <n>,<stat>,...`) or from a URC (`+CEREG: <stat>,...`).

**Modem state machine.** See below.

**Telemetry.** A fixed 17-byte frame: magic byte, version, sequence number, uptime, temperature, humidity, supply voltage, flags, and a CRC-16/CCITT-FALSE over the rest. Fields are written byte by byte in big-endian order, never by copying a struct, so padding and CPU endianness do not leak onto the wire. Values are integers in fixed-point units (0.01 °C, 0.01 %RH, mV). The decoder checks length, magic, version and CRC before it trusts any field, then range-checks humidity.

## Modem state machine

Commands used, all public (ITU-T V.250 and 3GPP TS 27.007): `AT`, `ATE0`, `AT+CMEE=1`, `AT+CEREG=1`, `AT+CPIN?`, `AT+CEREG?`, and `AT+CSODCP` for data.

| State | On entry | Leaves when | Goes to |
|---|---|---|---|
| `POWER_UP` | Modem power on | `boot_ms` (3 s) has passed | `PROBING` |
| `PROBING` | Send `AT` | `OK` | `CONFIGURING` |
| | | No `OK` after 3 attempts | `BACKOFF` (no-response) |
| `CONFIGURING` | Send `ATE0`, `AT+CMEE=1`, `AT+CEREG=1` in turn | All three `OK` | `SIM_CHECK` |
| | | A command fails 3 times | `BACKOFF` (no-response or command-error) |
| `SIM_CHECK` | Send `AT+CPIN?` | `+CPIN: READY` | `REGISTERING` |
| | | `+CPIN: SIM PIN` or any other lock | `FAILED` (sim-locked), no retry |
| | | `+CME ERROR` (e.g. 10, SIM not inserted) 3 times | `BACKOFF` (sim-error) |
| `REGISTERING` | Poll `AT+CEREG?` every 2 s | stat 1 (home) or 5 (roaming), from a poll or a URC | `READY` |
| | | stat 3 (denied) | `BACKOFF` (reg-denied) |
| | | Still 0, 2 or 4 after `reg_timeout_ms` (120 s) | `BACKOFF` (reg-timeout) |
| `READY` | Reset the backoff; health-check `AT+CEREG?` every 30 s | URC or health check shows not registered | `REGISTERING` (link-lost) |
| | | Health check unanswered 3 times | `BACKOFF` (no-response) |
| `BACKOFF` | Modem power off; wait `min(2 s x 2^(n-1), 60 s)` for the n-th recovery in a row | Wait over | `POWER_UP` |
| any of the above | | A failure that would lead to `BACKOFF` after `max_recoveries` (5) recoveries in a row | `FAILED` |
| `FAILED` | Modem power off | Never: needs a watchdog reset or an operator | |

Every command has a 1 s timeout and up to 3 attempts, 500 ms apart. Every failure path ends in either a capped backoff or `FAILED`, so there is no unbounded wait and no unbounded retry loop. All of these numbers are fields of `modem_config_t`.

Loss of service is handled in two steps. A de-registration URC (or a failed health check) drops the device back to `REGISTERING`, which costs nothing if the network comes back within the registration timeout. If it does not, the device power-cycles the modem and starts again from the beginning: the "full reconnect".

## Design decisions

These are the trade-offs worth talking through in an interview.

| Decision | Why | Trade-off |
|---|---|---|
| Time is passed in (`modem_poll(m, now_ms)`), never read from a clock | Tests control time exactly, including a 2-minute timeout in microseconds and the 32-bit wrap-around; the same code runs on SysTick or a virtual clock | The caller must poll often enough (every few ms) for timeouts to be accurate |
| Elapsed-time comparisons, `(uint32_t)(now - start) >= len` | Correct across the 49.7-day wrap of a 32-bit ms counter; a test starts the clock just before the wrap | Intervals must stay below 2^31 ms |
| Commands are sent only from `modem_poll`, one at a time | One place decides what goes on the wire; no interleaved commands; a response always belongs to the single command in flight | A URC that changes state must wait for the current command to finish before the next one goes out |
| Responses arriving after the state has changed are discarded | A late `OK` from the previous state cannot push the new state forward | A slow but valid answer is occasionally wasted and the command asked again |
| `+CEREG:` during `AT+CEREG?` is told apart by its shape | The read response always has `<n>,<stat>`; a URC has `<stat>` first and quoted fields after it. A URC that slips in before the response is treated as a URC, not as the answer | Relies on the modem using numeric URC mode 1 or 2, which the firmware configures itself |
| A locked SIM goes straight to `FAILED` | The firmware holds no PIN, and every wrong guess brings the SIM closer to PUK lock | Needs a person to fix it, which is the honest outcome |
| Data (`AT+CSODCP`) is sent once, never retried | If the `OK` is lost the network may still have the data; re-sending could duplicate it. The frame's sequence number lets the server spot gaps (at-most-once delivery) | A lost frame is lost; a retry policy belongs to an application layer with acknowledgements |
| Exponential backoff with a cap, reset on success | Keeps a struggling device from hammering the network and draining the battery, without waiting hours after one bad cycle | No random jitter yet: a fleet that loses the network together will retry together. Adding jitter needs an injected random source |
| Recovery power-cycles the modem through the HAL | The most reliable way out of a wedged modem firmware or protocol stack | Costs a full re-attach (seconds, and some network signalling) |
| No `printf` in the core; strings built by small helpers | Keeps an MCU image small and avoids `printf`'s stack use | A few lines of extra code |
| Fixed-size frame with integer fields, encoded by hand | Portable across compilers and CPUs, exact round trip, no floating point | Changing the format needs a version bump; the decoder already checks `version` |
| `volatile` indices in the ring buffer rather than C11 atomics | Matches how most Cortex-M code is written and is correct on a single in-order core | On Cortex-M7 or multi-core parts a memory barrier is needed (marked in `ringbuf.c`); C11 `<stdatomic.h>` would make that explicit |

Memory: everything lives in caller-owned structs. On a 32-bit target `modem_t` is about 670 bytes (most of it the 154-byte command buffer, the 129-byte line buffer, a copy of the information line and the 64-byte data buffer), plus 256 bytes of receive buffer. Nothing is allocated at run time.

## Build and run on a PC

You need a C compiler (gcc or clang; `python -m ziglang cc` also works) and Python 3.

```sh
python tools/run_tests.py                  # build, unit tests, integration tests
python tools/modem_sim.py --scenario happy # watch the AT conversation
python tools/modem_sim.py --list           # all scenarios
```

`tools/run_tests.py` builds into `build/` (ignored by git) with `-std=c11 -Wall -Wextra -Werror -pedantic` and more, adding AddressSanitizer and UndefinedBehaviorSanitizer when the compiler supports them. GitHub Actions (`.github/workflows/firmware.yml`) runs the same script with gcc and clang, sanitizers required.

To drive the device by hand, build it and type its stdin protocol (documented at the top of `host/main.c`):

```sh
python tools/build.py
build/device
tick 3000            # boot delay passes; the device sends "tx 3000 AT"
rx 0D0A4F4B0D0A      # the modem answers "\r\nOK\r\n" (hex)
quit
```

The portable sources (`src/*.c`) also compile cleanly for a Cortex-M4 (`-target thumb-linux-musleabi -mcpu=cortex_m4` with zig cc), which is a compile check only until there is a board.

## Not done yet

- Board support: the real UART driver and interrupt, SysTick, the modem power GPIO (plan weeks 1–3).
- The sensor driver; the host program uses a fake sensor with deterministic values (week 5).
- RTOS tasks and queues, and a watchdog (weeks 6–7). The state machine is already non-blocking, so it can run as one task.
- A real transport. `AT+CSODCP` is standard but needs an NB-IoT network with control-plane CIoT optimisation. HTTP or MQTT over a module's built-in stack uses vendor-specific commands and will be added behind the same `modem_send_data` interface (week 8).
- Random jitter in the backoff, and URC handling for PDP context events (`+CGEV`), which are currently counted and ignored.

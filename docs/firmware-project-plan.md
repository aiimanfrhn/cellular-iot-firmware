# Firmware Project Plan

The follow-on to the [interview prep plan](interview-prep-plan.md): build a small cellular IoT device that reads a sensor, controls a modem over UART, recovers from failures and sends telemetry over HTTP or MQTT. A working project gives you something concrete to walk an interviewer through, and it turns the patterns practised in the trainer into real firmware.

It assumes 8–12 hours a week and one running result per week. The code goes in `firmware/`, host-side tests in `tests/` and Python tooling in `tools/`. Record decisions in the [architecture notes](architecture.md#firmware-project) and progress in the [learning log](learning-log.md).

The C refresh and the job preparation from the original 12-week version are now covered by the trainer and the interview prep plan, so this plan starts at the board.

**Status:** the hardware-independent parts of weeks 3, 4, 7, 8 and 9 are built and tested on a PC: the ring buffer, AT response parsing, the modem state machine, the telemetry frame with its CRC, and a Python modem simulator with integration tests (see [`firmware/README.md`](../firmware/README.md)). Items marked *host-side* run against a simulated modem; they still need checking on a real board and modem.

## Phase 1: Board and peripherals

### Week 1: Toolchain and board
- [ ] Choose an ARM Cortex-M development board and a cellular modem module with public AT-command documentation
- [ ] Install the compiler, build tools and debugger
- [ ] Build, flash and single-step a minimal program
- [ ] Write down the exact setup and build steps in `firmware/README.md`

### Week 2: GPIO, timers and interrupts
- [ ] Read a button and drive an LED; debounce the button (trainer: *button debouncer*)
- [ ] Run a periodic timer interrupt and a software timer layer on top of it (trainer: *software timers*)
- [ ] Record a debugging note: what went wrong and how you found it

### Week 3: UART
- [ ] Interrupt-driven UART receive into a ring buffer (trainer: *ring buffer*). *Host-side: the lock-free ring buffer is done and tested; the interrupt handler needs the board.*
- [ ] Diagnostic logging over a second UART or the debug probe
- [x] Send AT commands and collect complete response lines, with a timeout so a command cannot block forever (trainer: *poll a register with a timeout*). *Host-side; on-target pending.*

## Phase 2: Modem, sensor and RTOS

### Week 4: Modem state machine
- [x] Represent modem states explicitly: power-up, SIM check, registration, attached, error. *Host-side; on-target pending.*
- [x] Handle registration checks, retries and reconnects, with bounded retry counts and delays. *Host-side; on-target pending.*
- [x] Unit-test the response parser and state machine on the host, without a modem, in `tests/`

### Week 5: Sensor
- [ ] Read a sensor over I²C or SPI; validate readings and report sensor errors
- [ ] Filter and calibrate the readings (trainer: *moving average filter*, *lookup table interpolation*)
- [ ] Keep the driver independent of the network code

### Week 6: RTOS
- [ ] Port the application to FreeRTOS or Zephyr
- [ ] Split sensor sampling, modem control and reporting into tasks connected by queues
- [ ] Write down the task priorities and synchronisation choices, and why

### Week 7: Reliability
- [ ] Add a watchdog and decide what each task must do to keep it fed
- [ ] Test modem loss, malformed responses and sensor failure; avoid unbounded waits and retries. *Host-side: modem loss, malformed and garbled responses and an unresponsive modem are tested, and every wait and retry is bounded; sensor failure waits for the sensor driver.*
- [ ] List the known failure modes and how the device recovers from each. *Modem failure modes are in the state table in `firmware/README.md`; sensor and watchdog cases still to add.*

## Phase 3: Telemetry, testing and portfolio

### Week 8: Telemetry
- [ ] Choose HTTP or MQTT and send sample readings through the modem
- [x] Add a CRC or checksum where the link needs one (trainer: *CRC-16/CCITT*). *Host-side: CRC-16/CCITT-FALSE on a fixed binary telemetry frame.*
- [ ] Keep credentials out of source control and save sanitised example logs

### Week 9: Automated tests
- [ ] Python serial tooling in `tools/` that drives the device and checks its responses. *Host-side: `tools/modem_sim.py` drives the PC build over pipes; a serial transport needs the board.*
- [x] Tests for malformed responses, timeouts and reconnects, with reproducible setup. *Host-side, with virtual time; on-target pending.*
- [ ] Record the results and the gaps that remain

### Week 10: Portfolio polish
- [ ] An architecture diagram, wiring and pin notes, and build and demo instructions
- [ ] A short demo video or sanitised logs
- [ ] An honest list of limitations and next steps
- [ ] A five-minute walkthrough you can give in an interview

## Ground rules

Use public documentation and a test SIM or account only. Do not add employer source code, customer or carrier certification data, credentials, proprietary AT-command extensions or confidential module details.

"""AT modem simulator that drives the host build of the firmware.

The firmware's host program (firmware/host/main.c, built as build/device)
talks to this script over pipes. The script plays the cellular modem: it
reads every AT command the firmware sends, decides how a modem in a given
scenario would answer, and feeds the answer back, byte for byte, at a chosen
virtual time. Time only moves when the simulator says so ("tick"), so a
scenario that covers two minutes of retries runs in well under a second and
gives the same result every time.

Only public V.250 / 3GPP TS 27.007 commands are modelled.

    python tools/modem_sim.py --list
    python tools/modem_sim.py --scenario happy
    python tools/modem_sim.py --scenario all --quiet

Standard library only.
"""

from __future__ import annotations

import argparse
import os
import random
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DEVICE = ROOT / "build" / ("device.exe" if os.name == "nt" else "device")

# ---------------------------------------------------------------------------
# Telemetry frame (an independent Python implementation, to cross-check C)
# ---------------------------------------------------------------------------

FRAME_LEN = 17


def crc16_ccitt_false(data: bytes) -> int:
    crc = 0xFFFF
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) if crc & 0x8000 else (crc << 1)
            crc &= 0xFFFF
    return crc


def decode_frame(frame: bytes) -> dict:
    """Decode a telemetry frame; raise ValueError if it is invalid."""
    if len(frame) != FRAME_LEN:
        raise ValueError(f"length {len(frame)}, expected {FRAME_LEN}")
    if frame[0] != 0xA5:
        raise ValueError("bad magic")
    if frame[1] != 1:
        raise ValueError("bad version")
    if crc16_ccitt_false(frame[:15]) != int.from_bytes(frame[15:17], "big"):
        raise ValueError("bad CRC")
    return {
        "seq": int.from_bytes(frame[2:4], "big"),
        "uptime_s": int.from_bytes(frame[4:8], "big"),
        "temp_c": int.from_bytes(frame[8:10], "big", signed=True) / 100,
        "humidity_pct": int.from_bytes(frame[10:12], "big") / 100,
        "supply_mv": int.from_bytes(frame[12:14], "big"),
        "flags": frame[14],
    }


# ---------------------------------------------------------------------------
# The device process
# ---------------------------------------------------------------------------


class DeviceError(RuntimeError):
    pass


@dataclass
class Event:
    kind: str  # tx, state, power, telemetry
    time: int
    args: list


def _kv(words: list[str]) -> dict:
    out = {}
    for word in words:
        key, _, value = word.partition("=")
        out[key] = int(value) if re.fullmatch(r"-?\d+", value) else value
    return out


def _unescape(text: str) -> str:
    return re.sub(r"\\x([0-9A-Fa-f]{2})", lambda m: chr(int(m.group(1), 16)), text)


class Device:
    """The host firmware build, driven over its stdin/stdout protocol."""

    def __init__(self, exe: Path, args: tuple = ()):
        if not Path(exe).exists():
            raise DeviceError(f"device program not found: {exe} (run tools/build.py)")
        self.proc = subprocess.Popen(
            [str(exe), *args],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        self.now = 0
        self.config: dict = {}
        self.stats: dict = {}
        self.pending_events = self._read_until_sync()

    def _read_until_sync(self) -> list[Event]:
        events = []
        while True:
            line = self.proc.stdout.readline()
            if not line:
                raise DeviceError(f"device exited unexpectedly (code {self.proc.poll()})")
            words = line.rstrip("\n").split(" ")
            kind = words[0]
            if kind == "sync":
                self.now = int(words[1])
                return events
            if kind == "config":
                self.config = _kv(words[1:])
            elif kind == "stats":
                self.stats = _kv(words[1:])
            elif kind == "tx":
                events.append(Event("tx", int(words[1]), [_unescape(" ".join(words[2:]))]))
            elif kind in ("state", "power", "telemetry"):
                events.append(Event(kind, int(words[1]), words[2:]))
            elif kind == "error":
                raise DeviceError("device rejected a command: " + line.strip())
            else:
                raise DeviceError("unexpected output from device: " + line.strip())

    def _command(self, line: str) -> list[Event]:
        self.proc.stdin.write(line + "\n")
        self.proc.stdin.flush()
        return self._read_until_sync()

    def rx(self, data: bytes) -> list[Event]:
        return self._command("rx " + data.hex()) if data else []

    def tick(self, ms: int) -> list[Event]:
        return self._command(f"tick {ms}")

    def read_stats(self) -> dict:
        self._command("stats")
        return self.stats

    def close(self) -> dict:
        """Ask the device to quit; return its final counters."""
        try:
            self.proc.stdin.write("quit\n")
            self.proc.stdin.flush()
            for line in self.proc.stdout:
                if line.startswith("stats "):
                    self.stats = _kv(line.split()[1:])
            self.proc.wait(timeout=10)
        finally:
            if self.proc.poll() is None:
                self.proc.kill()
            self.proc.stdin.close()
            self.proc.stdout.close()
        return self.stats


# ---------------------------------------------------------------------------
# The simulated modem
# ---------------------------------------------------------------------------

OK = "\r\nOK\r\n"
ERROR = "\r\nERROR\r\n"


class Modem:
    """A well-behaved modem. Scenarios subclass it and override the hooks.

    Network model: after power-on the modem searches for `reg_delay_ms`,
    then registers on its home network (stat 1). With AT+CEREG=1 it also
    reports every change of stat as a "+CEREG: <stat>" URC.
    """

    latency_ms = 20  # command to response
    reg_delay_ms = 1500

    def __init__(self, seed: int = 1):
        self.rng = random.Random(seed)
        self.powered = False
        self.power_cycles = 0
        self.power_on_at = 0
        self.echo = True
        self.urcs_enabled = False
        self.reported_stat: Optional[int] = None
        self.frames: list[dict] = []
        self.bad_frames: list[str] = []

    # ---- hooks for scenarios ----

    def cpin(self, t: int) -> str:
        return "\r\n+CPIN: READY\r\n" + OK

    def reg_stat(self, t: int) -> int:
        return 1 if t - self.power_on_at >= self.reg_delay_ms else 2

    def deliver(self, response: str, t: int) -> list[tuple[int, bytes]]:
        """Turn a response into (delay_ms, bytes) chunks. Override to
        delay, split, corrupt or drop it."""
        return [(self.latency_ms, response.encode("latin-1"))]

    # ---- behaviour ----

    def on_power(self, on: bool, t: int) -> None:
        self.powered = on
        if on:
            self.power_cycles += 1
            self.power_on_at = t
            self.echo = True  # a fresh boot has factory defaults
            self.urcs_enabled = False
            self.reported_stat = None

    def respond(self, cmd: str, t: int) -> Optional[str]:
        if cmd == "AT":
            return OK
        if cmd == "ATE0":
            self.echo = False
            return OK
        if cmd == "AT+CMEE=1":
            return OK
        if cmd == "AT+CEREG=1":
            self.urcs_enabled = True
            self.reported_stat = self.reg_stat(t)
            return OK
        if cmd == "AT+CPIN?":
            return self.cpin(t)
        if cmd == "AT+CEREG?":
            return f"\r\n+CEREG: {1 if self.urcs_enabled else 0},{self.reg_stat(t)}\r\n" + OK
        match = re.fullmatch(r'AT\+CSODCP=(\d+),(\d+),"([0-9A-F]*)"', cmd)
        if match:
            payload = bytes.fromhex(match.group(3))
            if len(payload) != int(match.group(2)):
                self.bad_frames.append("length field does not match payload")
                return ERROR
            try:
                self.frames.append(decode_frame(payload))
            except ValueError as exc:
                self.bad_frames.append(str(exc))
                return ERROR
            return OK
        return ERROR

    def on_command(self, cmd: str, t: int) -> list[tuple[int, bytes]]:
        if not self.powered:
            return []
        response = self.respond(cmd, t)
        if response is None:
            return []
        if self.echo:
            response = cmd + "\r" + response
        return self.deliver(response, t)

    def on_tick(self, t: int) -> bytes:
        """Unsolicited output at time t (registration URCs)."""
        if not (self.powered and self.urcs_enabled):
            return b""
        stat = self.reg_stat(t)
        if stat != self.reported_stat:
            self.reported_stat = stat
            return f"\r\n+CEREG: {stat}\r\n".encode()
        return b""


# ---------------------------------------------------------------------------
# Running a scenario
# ---------------------------------------------------------------------------


@dataclass
class Result:
    config: dict = field(default_factory=dict)
    stats: dict = field(default_factory=dict)
    states: list = field(default_factory=list)  # (t, from, to, reason)
    commands: list = field(default_factory=list)  # (t, text)
    power: list = field(default_factory=list)  # (t, "on"/"off")
    telemetry: list = field(default_factory=list)  # (t, what, seq)
    log: list = field(default_factory=list)  # (t, who, text) transcript
    end_time: int = 0
    modem: Optional[Modem] = None

    @property
    def state(self) -> str:
        return self.states[-1][2] if self.states else "POWER_UP"

    def count(self, cmd: str) -> int:
        return sum(1 for _, text in self.commands if text == cmd)

    def entered(self, state: str) -> list:
        return [s for s in self.states if s[2] == state]


def run(device: Device, modem: Modem, until: Callable[[Result], bool], max_ms: int,
        step_ms: int = 20) -> Result:
    """Advance virtual time, answering commands, until `until(result)` is
    true or max_ms has passed. Returns what happened."""
    result = Result(config=device.config, modem=modem)
    pending: list[tuple[int, int, bytes]] = []  # (due, order, bytes)
    order = 0

    def handle(events: list[Event]) -> None:
        nonlocal order
        for ev in events:
            if ev.kind == "tx":
                cmd = ev.args[0]
                result.commands.append((ev.time, cmd))
                result.log.append((ev.time, "device", cmd))
                for delay, data in modem.on_command(cmd, ev.time):
                    pending.append((ev.time + delay, order, data))
                    order += 1
            elif ev.kind == "power":
                on = ev.args[0] == "on"
                result.power.append((ev.time, ev.args[0]))
                result.log.append((ev.time, "power", ev.args[0]))
                if not on:
                    pending.clear()  # a switched-off modem says nothing more
                modem.on_power(on, ev.time)
            elif ev.kind == "state":
                result.states.append((ev.time, ev.args[0], ev.args[1], ev.args[2]))
                result.log.append((ev.time, "state", f"{ev.args[0]} -> {ev.args[1]} ({ev.args[2]})"))
            elif ev.kind == "telemetry":
                seq = int(ev.args[1].split("=")[1])
                result.telemetry.append((ev.time, ev.args[0], seq))
                result.log.append((ev.time, "app", f"telemetry {ev.args[0]} seq={seq}"))

    handle(device.pending_events)
    while device.now < max_ms and not until(result):
        pending.sort()
        while pending and pending[0][0] <= device.now:
            _, _, data = pending.pop(0)
            result.log.append((device.now, "modem", data.decode("latin-1")))
            handle(device.rx(data))
        urc = modem.on_tick(device.now)
        if urc:
            result.log.append((device.now, "modem", urc.decode("latin-1")))
            handle(device.rx(urc))
        if until(result):
            break
        step = step_ms
        if pending:
            step = max(1, min(step, min(p[0] for p in pending) - device.now))
        handle(device.tick(step))
    result.end_time = device.now
    result.stats = device.close()
    return result


# ---------------------------------------------------------------------------
# Scenarios
# ---------------------------------------------------------------------------


class NoSim(Modem):
    def cpin(self, t):
        return "\r\n+CME ERROR: 10\r\n"  # SIM not inserted


class SimLocked(Modem):
    def cpin(self, t):
        return "\r\n+CPIN: SIM PIN\r\n" + OK


class SlowRegistration(Modem):
    reg_delay_ms = 25000


class DeniedThenRecovered(Modem):
    def reg_stat(self, t):
        if self.power_cycles == 1:
            return 3 if t - self.power_on_at >= 1000 else 2  # denied after 1 s
        return super().reg_stat(t)


class LinkDrop(Modem):
    """Registered, then the cell disappears for 4 s and comes back."""
    drop_after_ms = 8000
    drop_for_ms = 4000

    def reg_stat(self, t):
        since = t - self.power_on_at
        if self.power_cycles == 1 and self.drop_after_ms <= since < self.drop_after_ms + self.drop_for_ms:
            return 2
        return super().reg_stat(t)


class LinkLost(Modem):
    """Registered, then the modem drops off the network and only a power
    cycle brings it back (a stuck protocol stack)."""

    def reg_stat(self, t):
        if self.power_cycles == 1 and t - self.power_on_at >= 8000:
            return 0
        return super().reg_stat(t)


class Garbled(Modem):
    """Noise lines, corrupted bytes, overlong junk, responses split into
    tiny pieces, and some responses lost altogether."""

    NOISE = [
        "\r\n\x00\xff\xfe\r\n",                 # binary junk
        "\r\nRDY\r\n",                          # boot banner text
        "\r\n" + "Z" * 300 + "\r\n",            # overlong line
        "\r\n+CGEV: ME PDN ACT 1\r\n",          # a URC we do not act on
        "\r\n+CEREG: \"oops\r\n",               # malformed registration URC
    ]

    def deliver(self, response, t):
        roll = self.rng.random()
        if roll < 0.12:
            return []  # lost
        if roll < 0.22:
            response = response.replace("OK", "O\x9bK")  # corrupted in flight
        if self.rng.random() < 0.5:
            response = self.rng.choice(self.NOISE) + response
        data = response.encode("latin-1")
        chunks, delay, i = [], self.latency_ms, 0
        while i < len(data):
            n = self.rng.randint(1, 7)
            chunks.append((delay, data[i:i + n]))
            i += n
            delay += 1
        return chunks


class Unresponsive(Modem):
    def respond(self, cmd, t):
        return None


class Flood(Modem):
    """The first AT+CPIN? answer arrives behind 1000 bytes of junk with no
    line ending: more than the 256-byte receive buffer can hold."""
    flooded = False

    def deliver(self, response, t):
        if "+CPIN:" in response and not self.flooded:
            self.flooded = True
            return [(self.latency_ms, b"\x55" * 1000 + response.encode())]
        return super().deliver(response, t)


@dataclass
class Scenario:
    name: str
    description: str
    modem: type
    until: Callable[[Result], bool]
    max_ms: int
    check: Callable[[Result], list]
    device_args: tuple = ()


def _ready(r: Result) -> bool:
    return r.state == "READY"


def _stopped(r: Result) -> bool:
    return r.state in ("READY", "FAILED")


def _attempt_budget(r: Result) -> int:
    """Most times one command may be sent before the device gives up:
    attempts per command x (first cycle + max_recoveries recoveries)."""
    return r.config["cmd_attempts"] * (1 + r.config["max_recoveries"])


def _expect(cond: bool, message: str, problems: list) -> None:
    if not cond:
        problems.append(message)


def check_happy(r):
    p = []
    _expect(r.state == "READY", f"ended in {r.state}, expected READY", p)
    order = [c for _, c in r.commands[:6]]
    _expect(order == ["AT", "ATE0", "AT+CMEE=1", "AT+CEREG=1", "AT+CPIN?", "AT+CEREG?"],
            f"unexpected command order {order}", p)
    _expect(r.end_time < 10000, f"took {r.end_time} ms to register", p)
    _expect(r.stats.get("retries") == 0, "retries on a clean link", p)
    return p


def check_no_sim(r):
    p = []
    _expect(r.state == "FAILED", f"ended in {r.state}, expected FAILED", p)
    _expect(r.states[-1][3] == "sim-error", f"reason {r.states[-1][3]}", p)
    _expect(r.count("AT+CPIN?") == _attempt_budget(r),
            f"AT+CPIN? sent {r.count('AT+CPIN?')} times, expected {_attempt_budget(r)}", p)
    _expect(r.stats.get("last_cme") == 10, "last +CME ERROR code not 10", p)
    return p


def check_sim_locked(r):
    p = []
    _expect(r.state == "FAILED" and r.states[-1][3] == "sim-locked", "did not stop on a locked SIM", p)
    _expect(r.count("AT+CPIN?") == 1, "retried AT+CPIN? on a locked SIM", p)
    _expect(r.stats.get("recoveries") == 0, "power-cycled for a locked SIM", p)
    return p


def check_slow_registration(r):
    p = []
    _expect(r.state == "READY", f"ended in {r.state}", p)
    _expect(r.count("AT+CEREG?") >= 5, "expected repeated registration polls", p)
    _expect(r.stats.get("recoveries") == 0, "recovered although registration was only slow", p)
    return p


def check_denied(r):
    p = []
    _expect(r.state == "READY", f"ended in {r.state}", p)
    _expect(any(s[3] == "reg-denied" for s in r.entered("BACKOFF")), "no recovery for reg-denied", p)
    _expect(r.stats.get("recoveries") == 1, f"recoveries={r.stats.get('recoveries')}, expected 1", p)
    _expect(r.modem.power_cycles == 2, "expected exactly one power cycle", p)
    return p


def check_link_drop(r):
    p = []
    _expect(len(r.entered("READY")) == 2, "did not return to READY after the drop", p)
    _expect(any(s[3] == "link-lost" for s in r.entered("REGISTERING")), "loss not detected", p)
    _expect(r.modem.power_cycles == 1, "power-cycled for a short drop", p)
    return p


def check_link_lost(r):
    p = []
    _expect(len(r.entered("READY")) == 2, "did not reconnect", p)
    _expect(any(s[3] == "reg-timeout" for s in r.entered("BACKOFF")), "no full reconnect", p)
    _expect(r.modem.power_cycles == 2, "expected one power cycle", p)
    return p


def check_garbled(r):
    p = []
    _expect(r.state == "READY", f"ended in {r.state}", p)
    _expect(r.stats.get("invalid", 0) + r.stats.get("overlong", 0) > 0, "no bad lines seen", p)
    _expect(r.stats.get("recoveries", 99) <= r.config["max_recoveries"], "too many recoveries", p)
    _expect(all(r.count(c) <= _attempt_budget(r) for c in ("AT", "ATE0", "AT+CPIN?")),
            "a command exceeded its attempt budget", p)
    return p


def check_unresponsive(r):
    p = []
    _expect(r.state == "FAILED" and r.states[-1][3] == "no-response", f"ended in {r.state}", p)
    _expect(r.count("AT") == _attempt_budget(r), f"AT sent {r.count('AT')} times", p)
    _expect(len(r.commands) == r.count("AT"), "sent something other than AT", p)
    _expect(r.stats.get("recoveries") == r.config["max_recoveries"], "wrong number of recoveries", p)
    return p


def check_flood(r):
    p = []
    _expect(r.state == "READY", f"ended in {r.state}", p)
    _expect(r.stats.get("rx_overflows", 0) >= 1000 - r.config["rx_buffer"], "overflow not counted", p)
    _expect(r.stats.get("overlong", 0) >= 1, "junk not discarded as an overlong line", p)
    return p


def check_telemetry(r):
    p = []
    frames = r.modem.frames
    _expect(len(frames) >= 5, f"only {len(frames)} frames received", p)
    _expect(not r.modem.bad_frames, f"bad frames: {r.modem.bad_frames}", p)
    _expect([f["seq"] for f in frames] == list(range(len(frames))), "sequence numbers not 0,1,2,...", p)
    _expect(all(f["humidity_pct"] <= 100 for f in frames), "humidity out of range", p)
    return p


def _sent(n):
    return lambda r: sum(1 for t in r.telemetry if t[1] == "sent") >= n


SCENARIOS = {
    s.name: s
    for s in [
        Scenario("happy", "clean modem, registers after 1.5 s", Modem, _ready, 30000, check_happy),
        Scenario("no_sim", "AT+CPIN? -> +CME ERROR: 10 every time", NoSim, _stopped, 600000, check_no_sim),
        Scenario("sim_locked", "SIM asks for a PIN", SimLocked, _stopped, 60000, check_sim_locked),
        Scenario("slow_registration", "searching for 25 s before registering", SlowRegistration,
                 _ready, 120000, check_slow_registration),
        Scenario("denied_then_recovered", "registration denied until a power cycle",
                 DeniedThenRecovered, _ready, 120000, check_denied),
        Scenario("link_drop", "cell lost for 4 s while READY, then back", LinkDrop,
                 lambda r: len(r.entered("READY")) >= 2, 60000, check_link_drop),
        Scenario("link_lost", "drops off the network until power-cycled", LinkLost,
                 lambda r: len(r.entered("READY")) >= 2, 400000, check_link_lost),
        Scenario("garbled", "noise, corruption, split and lost responses", Garbled, _stopped,
                 600000, check_garbled),
        Scenario("unresponsive", "modem never answers", Unresponsive, _stopped, 600000,
                 check_unresponsive),
        Scenario("flood", "1000 junk bytes overflow the receive buffer", Flood, _ready, 60000,
                 check_flood),
        Scenario("telemetry", "READY, then a telemetry frame every 5 s", Modem, _sent(6), 120000,
                 check_telemetry, ("--telemetry-ms", "5000")),
    ]
}


def run_scenario(name: str, device_exe: Path = DEFAULT_DEVICE, seed: int = 1) -> tuple[Result, list]:
    """Run one scenario; return the result and a list of failed expectations."""
    sc = SCENARIOS[name]
    device = Device(device_exe, sc.device_args)
    result = run(device, sc.modem(seed), sc.until, sc.max_ms)
    return result, sc.check(result)


def print_transcript(result: Result) -> None:
    for t, who, text in result.log:
        shown = text.encode("unicode_escape").decode("ascii")
        arrow = {"device": "-->", "modem": "<--"}.get(who, "   ")
        print(f"{t:>8} ms  {who:<6} {arrow} {shown}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Drive the host firmware with a simulated modem.")
    parser.add_argument("--device", type=Path, default=DEFAULT_DEVICE)
    parser.add_argument("--scenario", default="happy", help="scenario name, or 'all'")
    parser.add_argument("--seed", type=int, default=1, help="random seed for 'garbled'")
    parser.add_argument("--list", action="store_true", help="list scenarios and exit")
    parser.add_argument("--quiet", action="store_true", help="summary only, no transcript")
    args = parser.parse_args()

    if args.list:
        for sc in SCENARIOS.values():
            print(f"{sc.name:<22} {sc.description}")
        return 0
    names = list(SCENARIOS) if args.scenario == "all" else [args.scenario]
    failed = 0
    for name in names:
        if name not in SCENARIOS:
            print(f"unknown scenario {name!r}; try --list", file=sys.stderr)
            return 2
        result, problems = run_scenario(name, args.device, args.seed)
        if not args.quiet:
            print(f"== {name}: {SCENARIOS[name].description}")
            print_transcript(result)
        verdict = "PASS" if not problems else "FAIL: " + "; ".join(problems)
        print(f"{name:<22} {result.state:<8} {result.end_time:>7} ms virtual  {verdict}")
        failed += bool(problems)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

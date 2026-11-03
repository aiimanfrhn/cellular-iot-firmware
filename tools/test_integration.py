"""Integration tests: the host firmware build against the simulated modem.

Each test launches build/device (or $DEVICE_BIN) as a child process, plays a
modem scenario from modem_sim.py against it over pipes, and checks the
states it reaches, the commands it sends and the bounds on its retries.
If the device has not been built yet it is built first with tools/build.py.

    python -m unittest discover -s tools -v
"""

from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import build  # noqa: E402
import modem_sim  # noqa: E402
from modem_sim import Device, run_scenario  # noqa: E402

DEVICE = Path(os.environ.get("DEVICE_BIN", modem_sim.DEFAULT_DEVICE))


def setUpModule() -> None:
    global DEVICE
    if not DEVICE.exists():
        DEVICE = build.build_all()["device"]


class TelemetryCodecTests(unittest.TestCase):
    """The Python decoder the simulator uses must agree with the C encoder."""

    def test_crc_check_value(self):
        self.assertEqual(modem_sim.crc16_ccitt_false(b"123456789"), 0x29B1)

    def test_decode_rejects_corruption(self):
        frame = bytearray.fromhex("A5011234" "00ABCDEF" "FB2E" "162E" "0E10" "04")
        frame += modem_sim.crc16_ccitt_false(bytes(frame)).to_bytes(2, "big")
        decoded = modem_sim.decode_frame(bytes(frame))
        self.assertEqual(decoded["seq"], 0x1234)
        self.assertAlmostEqual(decoded["temp_c"], -12.34)
        frame[5] ^= 0x01
        with self.assertRaises(ValueError):
            modem_sim.decode_frame(bytes(frame))


class DeviceProtocolTests(unittest.TestCase):
    """The host program's stdin/stdout protocol itself."""

    def test_reports_config_and_starts_powering_up(self):
        dev = Device(DEVICE)
        try:
            self.assertEqual(dev.config["cmd_attempts"], 3)
            self.assertEqual([e.kind for e in dev.pending_events], ["power", "state"])
            events = dev.tick(dev.config["boot_ms"])
            self.assertIn("AT", [e.args[0] for e in events if e.kind == "tx"])
        finally:
            dev.close()

    def test_rejects_unknown_command(self):
        dev = Device(DEVICE)
        try:
            with self.assertRaises(modem_sim.DeviceError):
                dev._command("bogus")
        finally:
            dev.close()

    def test_exits_cleanly_on_eof(self):
        proc = subprocess.run([str(DEVICE)], input="tick 10\n", capture_output=True, text=True,
                              timeout=30)
        self.assertEqual(proc.returncode, 0)
        self.assertIn("stats state=POWER_UP", proc.stdout)


class ScenarioTests(unittest.TestCase):
    """One test per scenario. modem_sim.SCENARIOS holds the expectations
    (shared with the command-line tool); the tests add a few specifics."""

    def run_ok(self, name: str, seed: int = 1) -> modem_sim.Result:
        result, problems = run_scenario(name, DEVICE, seed)
        if problems:
            transcript = "\n".join(f"{t:>8} {who:<6} {text!r}" for t, who, text in result.log[-40:])
            self.fail(f"{name}: " + "; ".join(problems) + "\nlast transcript lines:\n" + transcript)
        return result

    def test_happy_path(self):
        r = self.run_ok("happy")
        self.assertEqual(r.stats["timeouts"], 0)
        boot = r.config["boot_ms"]
        self.assertEqual(r.commands[0], (boot, "AT"))

    def test_no_sim_gives_up_within_budget(self):
        r = self.run_ok("no_sim")
        self.assertEqual(r.stats["recoveries"], r.config["max_recoveries"])
        # each recovery waited longer than the last, up to the cap
        backoffs = [b for b in self._backoff_lengths(r)]
        self.assertEqual(backoffs, sorted(backoffs))
        self.assertLessEqual(max(backoffs), r.config["backoff_max_ms"])

    def test_sim_locked_stops_immediately(self):
        self.run_ok("sim_locked")

    def test_slow_registration(self):
        r = self.run_ok("slow_registration")
        polls = [t for t, c in r.commands if c == "AT+CEREG?"]
        gaps = {b - a for a, b in zip(polls, polls[1:])}
        # polls are reg_poll_ms apart plus the response latency
        self.assertTrue(all(g >= r.config["reg_poll_ms"] for g in gaps), gaps)

    def test_registration_denied_then_recovered(self):
        self.run_ok("denied_then_recovered")

    def test_link_drop_recovers_without_power_cycle(self):
        self.run_ok("link_drop")

    def test_link_lost_forces_full_reconnect(self):
        r = self.run_ok("link_lost")
        lost = [s for s in r.states if s[3] == "link-lost"][0][0]
        timeout = [s for s in r.states if s[3] == "reg-timeout"][0][0]
        self.assertGreaterEqual(timeout - lost, r.config["reg_timeout_ms"])
        self.assertLessEqual(timeout - lost, r.config["reg_timeout_ms"] + r.config["reg_poll_ms"] + 100)

    def test_garbled_responses(self):
        for seed in (1, 2, 3, 4, 5):
            with self.subTest(seed=seed):
                self.run_ok("garbled", seed)

    def test_unresponsive_modem_bounded(self):
        r = self.run_ok("unresponsive")
        self.assertEqual(r.stats["timeouts"], modem_sim._attempt_budget(r))
        self.assertEqual(r.power[-1][1], "off")  # left switched off

    def test_rx_overflow(self):
        self.run_ok("flood")

    def test_telemetry_frames(self):
        r = self.run_ok("telemetry")
        self.assertEqual(r.stats["data_failed"], 0)
        uptimes = [f["uptime_s"] for f in r.modem.frames]
        self.assertEqual(uptimes, sorted(uptimes))

    @staticmethod
    def _backoff_lengths(r: modem_sim.Result) -> list:
        out = []
        for i, (t, _frm, to, _why) in enumerate(r.states):
            if to == "BACKOFF" and i + 1 < len(r.states):
                out.append(r.states[i + 1][0] - t)
        return out


if __name__ == "__main__":
    unittest.main()

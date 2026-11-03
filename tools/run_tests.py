"""Build and test the firmware core: C unit tests, then integration tests.

    python tools/run_tests.py                 # sanitizers if the compiler has them
    python tools/run_tests.py --sanitize on   # fail if it does not (CI)
    CC="python -m ziglang cc" python tools/run_tests.py

Exits non-zero if the build or any test fails. Standard library only.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import build  # noqa: E402

TOOLS = Path(__file__).resolve().parent


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--sanitize", choices=("auto", "on", "off"), default="auto",
                        help="AddressSanitizer + UBSan: auto-detect (default), require, or skip")
    args = parser.parse_args()
    sys.stdout.reconfigure(line_buffering=True)  # keep order with child output

    print("== build")
    try:
        info = build.build_all(args.sanitize)
    except build.BuildError as exc:
        print(exc)
        return 1
    print("compiler:  ", " ".join(info["cc"]))
    print("flags:     ", " ".join(info["flags"]))
    used = info["sanitizers"]
    print("sanitizers:", ", ".join(used) if used else "none")
    if args.sanitize == "auto" and len(used) < 2:
        print("note:      not every sanitizer works with this compiler; CI runs with all of them")

    print("\n== C unit tests")
    unit = subprocess.run([str(info["unit_tests"])])
    if unit.returncode != 0:
        print("C unit tests FAILED")
        return 1

    print("\n== integration tests (simulated modem)")
    env = dict(os.environ, DEVICE_BIN=str(info["device"]))
    integ = subprocess.run(
        [sys.executable, "-m", "unittest", "discover", "-s", str(TOOLS), "-p", "test_*.py", "-v"],
        env=env,
    )
    if integ.returncode != 0:
        print("integration tests FAILED")
        return 1

    print("\nall tests passed (sanitizers: " + (", ".join(used) or "none") + ")")
    return 0


if __name__ == "__main__":
    sys.exit(main())

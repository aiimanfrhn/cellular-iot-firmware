"""Build the firmware core for the host: the unit tests and the device program.

Used by run_tests.py and by the integration tests. Standard library only.

The compiler comes from $CC, which may be several words, for example
CC="python -m ziglang cc". Without $CC the first of cc, gcc and clang found
on PATH is used.

    python tools/build.py              # build both into build/
    python tools/build.py --sanitize on
"""

from __future__ import annotations

import argparse
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUILD_DIR = ROOT / "build"
FIRMWARE = ROOT / "firmware"
TESTS = ROOT / "tests"
EXE = ".exe" if os.name == "nt" else ""

WARNINGS = [
    "-std=c11",
    "-Wall",
    "-Wextra",
    "-Werror",
    "-pedantic",
    "-Wshadow",
    "-Wstrict-prototypes",
    "-Wmissing-prototypes",
    "-Wpointer-arith",
]

# Each sanitizer is probed with a program that must run cleanly when the bug
# is absent and must fail when it is present. A compiler that accepts the
# flag but quietly does nothing (zig cc on Windows accepts
# -fsanitize=address, for instance) is therefore detected as missing.
CLEAN = "int main(void) { return 0; }\n"
PROBES = {
    "address": (
        "int main(int argc, char **argv) {\n"
        "    int a[4] = {0, 1, 2, 3};\n"
        "    int *volatile p = a;\n"
        "    volatile int x = p[argc + 3]; /* stack out of bounds */\n"
        "    (void)argv; (void)x;\n"
        "    return 0;\n"
        "}\n"
    ),
    "undefined": (
        "#include <limits.h>\n"
        "int main(int argc, char **argv) {\n"
        "    volatile int x = INT_MAX;\n"
        "    int y = x + argc; /* signed overflow */\n"
        "    (void)argv;\n"
        "    return y == 0;\n"
        "}\n"
    ),
}
SANITIZER_EXTRA = ["-fno-sanitize-recover=all", "-fno-omit-frame-pointer"]


class BuildError(RuntimeError):
    pass


def find_compiler() -> list[str]:
    cc = os.environ.get("CC", "").strip()
    if cc:
        # posix=False keeps Windows backslashes; strip any quotes it leaves.
        return [part.strip('"') for part in shlex.split(cc, posix=(os.name != "nt"))]
    for name in ("cc", "gcc", "clang"):
        if shutil.which(name):
            return [name]
    raise BuildError("no C compiler found: install gcc or clang, or set CC")


def _compile(cc: list[str], flags: list[str], sources: list[Path], output: Path) -> None:
    cmd = cc + flags + ["-I", str(FIRMWARE / "include")] + [str(s) for s in sources] + ["-o", str(output)]
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise BuildError("compile failed:\n  " + " ".join(cmd) + "\n" + result.stdout + result.stderr)


def _probe_exit(cc: list[str], flags: list[str], source: str, tmp: Path, name: str):
    """Compile and run a probe; return its exit code, or None if it could
    not be built or run."""
    src = tmp / (name + ".c")
    exe = tmp / (name + EXE)
    src.write_text(source)
    try:
        _compile(cc, ["-std=c11"] + flags, [src], exe)
        return subprocess.run([str(exe)], capture_output=True, timeout=30).returncode
    except (BuildError, OSError, subprocess.TimeoutExpired):
        return None


def working_sanitizers(cc: list[str]) -> list[str]:
    """Names of the sanitizers that really work with this compiler."""
    found = []
    with tempfile.TemporaryDirectory() as tmp_name:
        tmp = Path(tmp_name)
        for name, bug in PROBES.items():
            flags = [f"-fsanitize={name}"] + SANITIZER_EXTRA
            clean = _probe_exit(cc, flags, CLEAN, tmp, name + "_clean")
            caught = _probe_exit(cc, flags, bug, tmp, name + "_bug")
            if clean == 0 and caught not in (None, 0):
                found.append(name)
    return found


def choose_flags(cc: list[str], sanitize: str) -> tuple[list[str], list[str]]:
    """Return (flags, sanitizers used). sanitize is 'auto', 'on' or 'off'.
    'on' insists on both AddressSanitizer and UndefinedBehaviorSanitizer."""
    flags = WARNINGS + ["-O1", "-g"]
    if sanitize == "off":
        return flags, []
    found = working_sanitizers(cc)
    if sanitize == "on" and sorted(found) != sorted(PROBES):
        missing = ", ".join(sorted(set(PROBES) - set(found)))
        raise BuildError(f"--sanitize on, but this compiler cannot use: {missing}")
    if found:
        flags = flags + ["-fsanitize=" + ",".join(found)] + SANITIZER_EXTRA
    return flags, found


def firmware_sources() -> list[Path]:
    return sorted((FIRMWARE / "src").glob("*.c"))


def build_all(sanitize: str = "auto", out_dir: Path = BUILD_DIR) -> dict:
    """Build unit_tests and device. Returns paths and the flags used."""
    cc = find_compiler()
    flags, sanitizers = choose_flags(cc, sanitize)
    out_dir.mkdir(parents=True, exist_ok=True)
    unit = out_dir / ("unit_tests" + EXE)
    device = out_dir / ("device" + EXE)
    _compile(cc, flags, firmware_sources() + sorted(TESTS.glob("*.c")), unit)
    _compile(cc, flags, firmware_sources() + [FIRMWARE / "host" / "main.c"], device)
    return {"cc": cc, "flags": flags, "sanitizers": sanitizers, "unit_tests": unit, "device": device}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--sanitize", choices=("auto", "on", "off"), default="auto")
    args = parser.parse_args()
    try:
        info = build_all(args.sanitize)
    except BuildError as exc:
        print(exc, file=sys.stderr)
        return 1
    print("compiler:  ", " ".join(info["cc"]))
    print("flags:     ", " ".join(info["flags"]))
    print("sanitizers:", ", ".join(info["sanitizers"]) or "none")
    print("built:     ", info["unit_tests"], info["device"])
    return 0


if __name__ == "__main__":
    sys.exit(main())

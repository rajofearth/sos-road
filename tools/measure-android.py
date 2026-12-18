"""Collect release startup or sheet rendering metrics on the attached Android device.
Startup stops only SOS Road. Sheet mode uses swipes by default or taps the supplied header with --tap.
Run on the map with the sheet collapsed. Pass handle positions in physical pixels.
"""
import argparse
import json
import re
import statistics as stats
import subprocess
import time
from pathlib import Path

APP = "com.sosroad.app"


def shell(*args):
    return subprocess.check_output(["adb", "shell", *args], text=True, timeout=40).strip()


def verify_app():
    for _ in range(4):
        if re.search(r"mCurrentFocus=.*com.sosroad.app/", shell("dumpsys window")):
            return
        time.sleep(1)
    raise SystemExit("SOS Road is not focused")


def startup(runs):
    times = []
    for _ in range(runs):
        result = shell("am", "start", "-S", "-W", "-n", APP + "/.MainActivity")
        if "Status: ok" not in result or "LaunchState: COLD" not in result:
            raise SystemExit(result)
        times.append(int(re.search(r"TotalTime: (\d+)", result).group(1)))
        print(times, flush=True)
        time.sleep(4)
        verify_app()
    return {"cold_start_ms": times, "median_ms": stats.median(times)}


def sheet(x, low, high, runs, tap):
    verify_app()
    shell("dumpsys", "gfxinfo", APP, "reset")
    for _ in range(runs):
        for a, b in [(low, high), (high, low)]:
            verify_app()
            if tap:
                shell("input", "tap", str(x), str(a))
            else:
                shell("input", "swipe", str(x), str(a), str(x), str(b), "480")
            time.sleep(0.80)
    gfx = shell("dumpsys", "gfxinfo", APP)
    fields = ["Total frames rendered", "Janky frames", "50th percentile", "90th percentile",
              "95th percentile", "99th percentile", "Number Frame deadline missed"]
    return {key: re.search(key + r": ([^\n]+)", gfx).group(1) for key in fields}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["startup", "sheet"])
    parser.add_argument("--runs", type=int, default=7)
    parser.add_argument("--handle", nargs=3, type=int, metavar=("X", "LOW", "HIGH"))
    parser.add_argument("--tap", action="store_true")
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.mode == "sheet" and not args.handle:
        parser.error("sheet requires --handle X LOW HIGH")
    result = {"model": shell("getprop ro.product.model"), "android": shell("getprop ro.build.version.release"),
              "runs": args.runs, "mode": args.mode, "handle": args.handle, "tap": args.tap}
    result.update(startup(args.runs) if args.mode == "startup" else sheet(*args.handle, args.runs, args.tap))
    text = json.dumps(result, indent=2)
    print(text)
    if args.out:
        args.out.write_text(text + "\n", encoding="utf-8")

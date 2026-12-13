"""Capture the installed Linux Sandbox with real X11 input and GTK pixels."""
import ctypes as c
import importlib.util
import json
import os
import subprocess
import sys
import math
import time
from pathlib import Path
import wave
from array import array

sys.dont_write_bytecode = True

spec = importlib.util.spec_from_file_location("w1", Path(__file__).with_name("w1-linux-pointer-smoke.py"))
w1 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w1)


def capture(pid, evidence):
    assert w1.bind(w1.atspi, "atspi_init", w1.Int)() == 0
    root = w1.bind(w1.atspi, "atspi_get_desktop", w1.Ptr, w1.Int)(0)
    ref = w1.bind(c.CDLL("libgobject-2.0.so.0"), "g_object_ref", w1.Ptr, w1.Ptr)
    source = os.environ.get("W2_AUDIO_MONITOR")
    clear = w1.bind(w1.atspi, "atspi_accessible_clear_cache", None, w1.Ptr)
    x11 = w1.X11()
    x11.focus(True)

    def get_app():
        return next((ref(app) for app in w1.children(root) if w1.pid_of(app, None) == pid), None)

    application = w1.wait_for(get_app, label="packaged Sandbox AT-SPI application")

    def texts():
        clear(application)
        return list(filter(None, w1.names(application)))

    def text(expected):
        return w1.wait_for(lambda: next((value for value in texts() if expected in value), None), label=expected, timeout=10)

    controls = {
        "Shock Ring": (1178, 242), "Re-arm range": (1178, 347), "Arc Bolt": (1178, 207),
        "Run": (825, 178), "Increase Restore point": (1240, 270),
        "Release phase authority": (1000, 304), "Unlock device": (1040, 28),
        "Frontier signal": (245, 310), "Weapon": (593, 284), "Impact": (723, 284),
        "Play scout": (965, 334), "Stop music": (443, 415), "Pan tone": (242, 673),
        "Suspend output": (1210, 28), "Resume output": (1210, 28)
    }

    def click(label):
        x11.click(*controls[label])

    def record_pan(side, x):
        x11.click(x, 637)
        text("Stereo pan set to -" if side == "left" else "Stereo pan set to +")
        time.sleep(0.5)
        with (evidence / f"linux-pan-{side}.raw").open("wb") as raw:
            recording = subprocess.Popen([
                "parec", "--raw", "--format=s16le", "--rate=48000", "--channels=2",
                "--latency-msec=30", "--device", source
            ], stdout=raw)
            try:
                time.sleep(1.0)
            finally:
                recording.terminate()
                recording.wait(timeout=3)
        pcm = (evidence / f"linux-pan-{side}.raw").read_bytes()
        assert len(pcm) >= 4800 * 4, f"No monitor frames for {side}: {len(pcm)} bytes"
        pcm = pcm[:len(pcm) // 4 * 4]
        with wave.open(str(evidence / f"linux-pan-{side}.wav"), "wb") as out:
            out.setparams((2, 2, 48000, 0, "NONE", "not compressed"))
            out.writeframes(pcm)
        values = array("h", pcm)
        stereo_rms = [math.sqrt(sum(sample * sample for sample in values[channel::2]) / (len(values) // 2)) / 32768 for channel in range(2)]
        dominant = 0 if side == "left" else 1
        assert stereo_rms[dominant] > 0.02 and stereo_rms[dominant] > 2 * stereo_rms[1 - dominant], stereo_rms
        print(f"{side} {len(values) // 2} frames, stereo RMS {stereo_rms}", flush=True)

    def scene(title):
        order = ["Tiny Camp", "Combat Range", "Audio Lab", "Animator Lab", "Character Controller Lab"]
        x11.click(64, 70 + order.index(title) * 54)

    results = {}

    def sample(name):
        results[name] = texts()
        x11.screenshot(evidence / f"linux-{name}.png")
        (evidence / "linux-interaction.json").write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n")

    text("Tiny Camp 2D Stage")
    sample("camp")
    scene("Combat Range")
    text("Range live")
    click("Shock Ring")
    text("Shock Ring locked 3 hostile targets")
    sample("combat-area")
    click("Re-arm range")
    click("Arc Bolt")
    text("Arc bolt launched")
    text("close target took a confirmed payload")
    sample("combat-projectile")
    scene("Animator Lab")
    text("Channel live")
    click("Run")
    text("RUN · state")
    sample("animator-run")
    click("Increase Restore point")
    text("CALIBRATE · gameplay-phase")
    sample("animator-phase")
    click("Release phase authority")
    text("CLEAR · state")
    scene("Audio Lab")
    text("14/14 assets")
    click("Unlock device")
    outcome = w1.wait_for(lambda: next((value for value in texts() if value == "Device unlocked" or "Audio unlock was rejected" in value), None), label="audio device result")
    sample("audio-device")
    if outcome == "Device unlocked":
        click("Frontier signal")
        text("fade-in scheduled")
        click("Weapon")
        click("Impact")
        click("Play scout")
        time.sleep(0.3)
        sample("audio-playing")
        click("Suspend output")
        text("Output suspended")
        click("Resume output")
        text("Output running")
        click("Stop music")
        text("No program loaded · stopped")
        text("No active speaker · Queue 0")
        time.sleep(0.5)
        click("Pan tone")
        text("Stereo pan tone started")
        if source:
            record_pan("left", 243)
            record_pan("right", 673)
        sample("audio-pan")
    print(outcome, flush=True)
    scene("Character Controller Lab")
    w1.wait_for(lambda: "GROUNDED" in texts(), label="resumed Character Controller Lab", timeout=12)
    sample("character")
    scene("Audio Lab")
    w1.wait_for(lambda: "Host started" in texts(), label="reentered Audio Lab", timeout=12)
    text("14/14 assets")
    sample("audio-reenter")
    scene("Tiny Camp")
    text("Tiny Camp 2D Stage")
    text("boot 7 · dispose 6 · live 1")
    text("slots 2")
    sample("camp-return")


if __name__ == "__main__":
    executable = Path(sys.argv[1]).resolve()
    evidence = Path(sys.argv[2]).resolve()
    evidence.mkdir(parents=True, exist_ok=True)
    with (evidence / "linux-runner.log").open("w") as log, subprocess.Popen([str(executable)], cwd=executable.parent, stdout=log, stderr=log) as process:
        try:
            capture(process.pid, evidence)
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    process.kill()

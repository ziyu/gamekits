"""Exercise the packaged GTK Sandbox through X11 and record its pixels and text."""
import ctypes as c
import importlib.util
import json
import os
import subprocess
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("w1", Path(__file__).with_name("w1-linux-pointer-smoke.py"))
w1 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w1)


def smoke(pid, evidence, projectile_only, w4):
    assert w1.bind(w1.atspi, "atspi_init", w1.Int)() == 0
    w1.bind(w1.atspi, "atspi_set_timeout", None, w1.Int, w1.Int)(1500, 3000)
    root = w1.bind(w1.atspi, "atspi_get_desktop", w1.Ptr, w1.Int)(0)
    ref = w1.bind(c.CDLL("libgobject-2.0.so.0"), "g_object_ref", w1.Ptr, w1.Ptr)
    clear = w1.bind(w1.atspi, "atspi_accessible_clear_cache", None, w1.Ptr)
    component = w1.bind(w1.atspi, "atspi_accessible_get_component_iface", w1.Ptr, w1.Ptr)
    extents = w1.bind(w1.atspi, "atspi_component_get_extents", c.POINTER(w1.Int), w1.Ptr, w1.Int, w1.Ptr)
    role = w1.bind(w1.atspi, "atspi_accessible_get_role_name", w1.Ptr, w1.Ptr, w1.Ptr)
    x11 = w1.X11()
    x11.focus(True)
    app = w1.wait_for(lambda: next((ref(child) for child in w1.children(root) if w1.pid_of(child, None) == pid), None), label="GTK Sandbox accessibility tree")
    results = {}

    def texts():
        clear(app)
        return list(filter(None, w1.names(app)))

    def text(fragment):
        return w1.wait_for(lambda: next((value for value in texts() if fragment in value), None), label=fragment, timeout=15)

    def bounds(label, role_contains=None):
        clear(app)
        for node in w1.named_nodes(app, label):
            name = role(node, None)
            try:
                if role_contains and (not name or role_contains not in c.string_at(name)):
                    continue
            finally:
                w1.free(name)
            interface = component(node)
            if not interface:
                continue
            try:
                rectangle = extents(interface, 1, None)
                if rectangle:
                    try:
                        if rectangle[2] > 0 and rectangle[3] > 0:
                            return tuple(rectangle[i] for i in range(4))
                    finally:
                        w1.free(rectangle)
            finally:
                w1.unref(interface)
        return None

    def click(label):
        def visible_bounds():
            rectangle = bounds(label, b"button")
            if rectangle is None:
                return None
            x, y, width, height = rectangle
            center_y = y + height // 2
            if center_y < 2 or center_y > 790:
                x11.click(x + width // 2, 460, 4 if center_y < 2 else 5)
                return None
            return rectangle

        x, y, width, height = w1.wait_for(visible_bounds, label=f"button bounds: {label}")
        x11.click(x + width // 2, y + height // 2)

    def map_click(label, tx, ty):
        x, y, width, height = w1.wait_for(lambda: bounds(label), label=f"canvas bounds: {label}")
        x11.click(x + round(width * tx), y + round(height * ty))

    def select(index, heading):
        x11.click(64, 70 + index * 54)
        text(heading)

    def sample(name):
        results[name] = texts()
        x11.screenshot(evidence / f"linux-{name}.png")
        (evidence / "interaction.json").write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n")
        print(name, flush=True)

    text("Tiny Camp 2D Stage")
    if not projectile_only:
        select(5, "林间一日")
        text("林地正在苏醒")
        sample("ai-live")
        click("暂停")
        click("单步")
        text("250ms")
        map_click("小动物生存地图", 0.31, 0.31)
        click("撒些食物")
        text("浆果和种子")
        click("下一场雨")
        text("春雨补满")
        map_click("小动物生存地图", 0.18, 0.205)
        text("西侧倒木")
        click("敲响警铃")
        click("留下叶印")
        click("单步")
        click("回到叶印")
        text("回到了叶印时刻")
        click("导出近 10 秒行为日志")
        text("exports/ai-lab-")
        sample("ai-leaf")
        select(6, "Ashen Ford")
        click("Send Unit")
        sample("nav-ashen-graph")
        click("Traversal Grid")
        click("Send Unit")
        sample("nav-ashen-grid")
        click("Blackglass Basin")
        click("Terrain Graph")
        click("Send Unit")
        sample("nav-blackglass-graph")
        click("Traversal Grid")
        click("Rally Party")
        sample("nav-blackglass-grid")
        click("Recast NavMesh")
        text("generated polygons")
        click("Rally Party")
        sample("nav-blackglass-recast")
    select(7, "Projectile Combat Field")
    text("3 LOCAL PEERS")
    sample("projectile-ready")
    if w4:
        map_click("Combat range. Click a hostile unit to select it.", 0.45, 0.35)
        text("Keyboard active")
        x11.key("2")
        text("Keyboard active · Helios Caster")
        x11.key("space")
        sample("projectile-after-shortcuts")
        text("CONFIRMED")
        click("Export projectile events")
        name = text("exports/projectile-events-").split("/")[-1]
        data_home = Path(os.environ["XDG_DATA_HOME"])
        path = w1.wait_for(
            lambda: next(data_home.rglob(name), None), label="projectile JSON export"
        )
        payload = json.loads(path.read_text())
        assert payload["shots"] and all(shot["weaponId"] == "plasma-caster" for shot in payload["shots"]), payload
        assert all(shot["authority"]["finished"] for shot in payload["shots"]), payload
        assert [record["correlationId"] for record in payload["records"]] == [shot["correlationId"] for shot in payload["shots"]], payload
        assert all(record.get("authority") for record in payload["records"]), payload
        (evidence / "projectile-events.json").write_bytes(path.read_bytes())
        sample("projectile-key-export")

        x11.key("F12")
        text("GameKits DevTools")
        x11.move(922, 600)
        x11.button(True)
        x11.move(820, 600)
        x11.button(False)
        sample("devtools-resized")
        x11.move(822, 600)
        x11.button(True)
        x11.move(922, 600)
        x11.button(False)
        for panel in ("Host Services", "Runtime Flow", "Multiplayer", "Content", "Presentation", "Performance", "Save"):
            tab = w1.wait_for(lambda: bounds(panel), label=panel)
            x11.click(tab[0] + tab[2] // 2, tab[1] + tab[3] // 2)
            text("Filter sources and activity")
            sample(f"devtools-{panel.lower().replace(' ', '-')}")
        x11.click(1170, 71)  # Multiplayer tab at the default right dock width
        text("Projectile Field Authority")
        click("Projectile Field Authority (multiplayer)")
        text("Copy JSON")
        click("Copy JSON")
        text("Copy requested")
        sample("devtools-multiplayer-copy")
        click("Back to panel")
        text("Filter sources and activity")
        field = w1.wait_for(lambda: bounds("Filter sources and activity", b"text"), label="DevTools filter input")
        x11.click(field[0] + field[2] // 2, field[1] + field[3] // 2)
        for letter in "zzzz":
            x11.key(letter)
        text("No matching sources")
        x11.key("1")
        x11.key("space")
        sample("devtools-filtered")
        click("Close GameKits DevTools")
        w1.wait_for(lambda: not any("Close GameKits DevTools" in value for value in texts()), label="DevTools window closed")
        click("Export projectile events")
        names = w1.wait_for(
            lambda: next((value for value in texts() if "exports/projectile-events-" in value and not value.endswith(name)), None),
            label="new export after focus check"
        )
        export_name = names.split("/")[-1]
        separate = w1.wait_for(lambda: next(data_home.rglob(export_name), None), label="focus export")
        before_shots = [(shot["correlationId"], shot["weaponId"]) for shot in payload["shots"]]
        after_shots = [(shot["correlationId"], shot["weaponId"]) for shot in json.loads(separate.read_text())["shots"]]
        assert after_shots == before_shots, "DevTools typing triggered gameplay"
        sample("projectile-focus")
        click("RESET ENCOUNTER / GENERATION")
    click("FIRE WEAPON")
    text("CONFIRMED")
    sample("projectile-confirm")
    click("5 · Rook Physics Round")
    click("FIRE WEAPON")
    text("ISLAND ")
    sample("projectile-rigid")
    if projectile_only:
        return
    select(1, "Combat Proving Ground")
    sample("combat")
    select(2, "14/14 assets")
    sample("audio")
    select(3, "Channel live")
    sample("animator")
    select(4, "GROUNDED")
    sample("character")
    select(0, "Tiny Camp 2D Stage")
    text("live 1")
    text("slots 2")
    sample("camp-return")
    time.sleep(0.1)


if __name__ == "__main__":
    executable = Path(sys.argv[1]).resolve()
    evidence = Path(sys.argv[2]).resolve()
    evidence.mkdir(parents=True, exist_ok=True)
    with (evidence / "runner.log").open("w") as log, subprocess.Popen([str(executable)], cwd=executable.parent, stdout=log, stderr=log) as process:
        try:
            smoke(process.pid, evidence, "--projectile-only" in sys.argv[3:], "--w4" in sys.argv[3:])
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=5)

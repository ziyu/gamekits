"""Exercise the packaged GTK Sandbox through X11 and record its pixels and text."""
import ctypes as c
import importlib.util
import json
import subprocess
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("w1", Path(__file__).with_name("w1-linux-pointer-smoke.py"))
w1 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w1)


def smoke(pid, evidence, projectile_only):
    assert w1.bind(w1.atspi, "atspi_init", w1.Int)() == 0
    root = w1.bind(w1.atspi, "atspi_get_desktop", w1.Ptr, w1.Int)(0)
    ref = w1.bind(c.CDLL("libgobject-2.0.so.0"), "g_object_ref", w1.Ptr, w1.Ptr)
    clear = w1.bind(w1.atspi, "atspi_accessible_clear_cache", None, w1.Ptr)
    component = w1.bind(w1.atspi, "atspi_accessible_get_component_iface", w1.Ptr, w1.Ptr)
    extents = w1.bind(w1.atspi, "atspi_component_get_extents", c.POINTER(w1.Int), w1.Ptr, w1.Int, w1.Ptr)
    scroll_to = w1.bind(w1.atspi, "atspi_component_scroll_to", w1.Int, w1.Ptr, w1.Int, w1.Ptr)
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

    def bounds(label, button=False):
        clear(app)
        for node in w1.named_nodes(app, label):
            name = role(node, None)
            try:
                if button and name and b"button" not in c.string_at(name):
                    continue
            finally:
                w1.free(name)
            interface = component(node)
            if not interface:
                continue
            try:
                if button:
                    scroll_to(interface, 6, None)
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
            rectangle = bounds(label, True)
            if rectangle is None:
                return None
            x, y, width, height = rectangle
            if y < 75 or y + height > 772:
                x11.click(x + width // 2, 460, 4 if y < 75 else 5)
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
            smoke(process.pid, evidence, "--projectile-only" in sys.argv[3:])
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=5)

"""Exercise the packaged Sandbox via X11 XTest and read its visible AT-SPI status.

Run inside an isolated Xvfb display with GTK_A11Y=atspi and a D-Bus session.
Usage: python3 apps/sandbox/test/w1-linux-pointer-smoke.py <executable> [evidence directory]
"""

import ctypes as c
import re
import struct
import subprocess
import sys
import time
import zlib
from pathlib import Path


def bind(library, name, result, *arguments):
    function = getattr(library, name)
    function.argtypes = arguments
    function.restype = result
    return function


Ptr, Int, UInt, Window = c.c_void_p, c.c_int, c.c_uint, c.c_ulong
xlib, xtest = c.CDLL("libX11.so.6"), c.CDLL("libXtst.so.6")
atspi = c.CDLL("libatspi.so.0")
free = bind(c.CDLL("libglib-2.0.so.0"), "g_free", None, Ptr)
unref = bind(c.CDLL("libgobject-2.0.so.0"), "g_object_unref", None, Ptr)
name_of = bind(atspi, "atspi_accessible_get_name", Ptr, Ptr, Ptr)
child_count = bind(atspi, "atspi_accessible_get_child_count", Int, Ptr, Ptr)
child_at = bind(atspi, "atspi_accessible_get_child_at_index", Ptr, Ptr, Int, Ptr)
component = bind(atspi, "atspi_accessible_get_component_iface", Ptr, Ptr)
extents = bind(atspi, "atspi_component_get_extents", c.POINTER(Int), Ptr, Int, Ptr)
role = bind(atspi, "atspi_accessible_get_role_name", Ptr, Ptr, Ptr)
control_clear = bind(atspi, "atspi_accessible_clear_cache", None, Ptr)
pid_of = bind(atspi, "atspi_accessible_get_process_id", UInt, Ptr, Ptr)


class XImage(c.Structure):
    _fields_ = [
        ("width", Int), ("height", Int), ("xoffset", Int), ("format", Int), ("data", Ptr),
        ("byte_order", Int), ("bitmap_unit", Int), ("bitmap_bit_order", Int),
        ("bitmap_pad", Int), ("depth", Int), ("stride", Int), ("bits_per_pixel", Int)
    ]

class X11:
    def __init__(self):
        self.display = bind(xlib, "XOpenDisplay", Ptr, c.c_char_p)(None)
        assert self.display, "DISPLAY is unavailable"
        self.root = bind(xlib, "XDefaultRootWindow", Window, Ptr)(self.display)
        self.window = wait_for(self.find_window, timeout=20)
        create = bind(xlib, "XCreateSimpleWindow", Window, Ptr, Window, Int, Int, UInt,
                      UInt, UInt, Window, Window)
        self.other_window = create(self.display, self.root, 1320, 20, 32, 32, 0, 0, 0)
        bind(xlib, "XMapWindow", Int, Ptr, Window)(self.display, self.other_window)
        self.sync()

    def find_window(self):
        parent, root, count = Window(), Window(), UInt()
        windows = c.POINTER(Window)()
        query = bind(xlib, "XQueryTree", Int, Ptr, Window, c.POINTER(Window), c.POINTER(Window),
                     c.POINTER(c.POINTER(Window)), c.POINTER(UInt))
        assert query(self.display, self.root, c.byref(root), c.byref(parent),
                     c.byref(windows), c.byref(count))
        fetch = bind(xlib, "XFetchName", Int, Ptr, Window, c.POINTER(Ptr))
        xfree = bind(xlib, "XFree", Int, Ptr)
        try:
            for index in range(count.value):
                window = windows[index]
                title = Ptr()
                if fetch(self.display, window, c.byref(title)):
                    try:
                        if c.string_at(title) == b"GameKits Sandbox" and self.size(window) == (1280, 800):
                            return window
                    finally:
                        xfree(title)
        finally:
            xfree(windows)
        return None

    def size(self, window):
        root, x, y = Window(), Int(), Int()
        width, height, border, depth = UInt(), UInt(), UInt(), UInt()
        geometry = bind(xlib, "XGetGeometry", Int, Ptr, Window, c.POINTER(Window),
                        c.POINTER(Int), c.POINTER(Int), *[c.POINTER(UInt)] * 4)
        assert geometry(self.display, window, c.byref(root), c.byref(x), c.byref(y),
                        c.byref(width), c.byref(height), c.byref(border), c.byref(depth))
        return width.value, height.value

    def screenshot(self, path):
        width, height = self.size(self.window)
        image = bind(xlib, "XGetImage", c.POINTER(XImage), Ptr, Window, Int, Int,
                     UInt, UInt, Window, Int)(self.display, self.window, 0, 0,
                                               width, height, c.c_ulong(-1).value, 2)
        assert image, "Could not read the Xvfb window"
        try:
            bitmap = image.contents
            assert (bitmap.byte_order, bitmap.bits_per_pixel) == (0, 32), "Use a 24-bit Xvfb screen"
            pixels = c.string_at(bitmap.data, bitmap.stride * height)
            rows = bytearray()
            for y in range(height):
                line = pixels[y * bitmap.stride:y * bitmap.stride + width * 4]
                rgb = bytearray(width * 3)
                rgb[0::3], rgb[1::3], rgb[2::3] = line[2::4], line[1::4], line[0::4]
                rows.extend(b"\0" + rgb)
        finally:
            bind(xlib, "XDestroyImage", Int, c.POINTER(XImage))(image)

        def chunk(kind, data):
            return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

        header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
        path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
                         + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))

    def move(self, x, y):
        x_root, y_root, child = Int(), Int(), Window()
        translate = bind(xlib, "XTranslateCoordinates", Int, Ptr, Window, Window, Int, Int,
                         c.POINTER(Int), c.POINTER(Int), c.POINTER(Window))
        assert translate(self.display, self.window, self.root, x, y,
                         c.byref(x_root), c.byref(y_root), c.byref(child))
        bind(xtest, "XTestFakeMotionEvent", Int, Ptr, Int, Int, Int, Window)(
            self.display, -1, x_root, y_root, 0
        )
        self.sync()

    def button(self, down, number=1):
        bind(xtest, "XTestFakeButtonEvent", Int, Ptr, UInt, Int, Window)(
            self.display, number, down, 0
        )
        self.sync()

    def click(self, x, y, number=1):
        self.move(x, y)
        self.button(True, number)
        self.button(False, number)

    def focus(self, enabled):
        bind(xlib, "XSetInputFocus", Int, Ptr, Window, Int, Window)(
            self.display, self.window if enabled else self.other_window, 2, 0
        )
        self.sync()
        focused, revert = Window(), Int()
        get_focus = bind(xlib, "XGetInputFocus", Int, Ptr, c.POINTER(Window), c.POINTER(Int))
        get_focus(self.display, c.byref(focused), c.byref(revert))
        assert focused.value == (self.window if enabled else self.other_window)

    def resize(self, width, height):
        bind(xlib, "XResizeWindow", Int, Ptr, Window, UInt, UInt)(
            self.display, self.window, width, height
        )
        self.sync()
        assert self.size(self.window) == (width, height)

    def key(self, letter, modifiers=()):
        symbol = bind(xlib, "XStringToKeysym", Window, c.c_char_p)(letter.encode())
        keycode = bind(xlib, "XKeysymToKeycode", c.c_ubyte, Ptr, Window)
        code = keycode(self.display, symbol)
        send = bind(xtest, "XTestFakeKeyEvent", Int, Ptr, UInt, Int, Window)
        modifier_codes = [keycode(self.display, bind(xlib, "XStringToKeysym", Window, c.c_char_p)(key.encode())) for key in modifiers]
        for modifier in modifier_codes:
            send(self.display, modifier, True, 0)
        send(self.display, code, True, 0)
        send(self.display, code, False, 0)
        for modifier in reversed(modifier_codes):
            send(self.display, modifier, False, 0)
        self.sync()

    def sync(self):
        bind(xlib, "XSync", Int, Ptr, Int)(self.display, False)


def check_sessions(log, expected_starts=None):
    events = log.read_text()
    transitions = re.findall(r"gamekits\.session (started|disposed) (\S+)", events)
    active = None
    starts = 0
    for phase, host in transitions:
        if phase == "started":
            assert active is None, transitions
            active = host
            starts += 1
        else:
            assert active == host, transitions
            active = None
    assert active == "sandbox.tiny-camp", transitions
    if expected_starts is not None:
        assert starts == expected_starts, transitions
    slots = set()
    for action, slot, live in re.findall(r"gamekits\.wgpu (open|close) id=(\d+) live=(\d+)", events):
        if action == "open":
            assert slot not in slots, events
            slots.add(slot)
        else:
            slots.remove(slot)
        assert len(slots) == int(live), events
    assert len(slots) == 2, events


def wait_for(read, predicate=bool, label="Sandbox window", timeout=8):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        current = read()
        if predicate(current):
            return current
        time.sleep(0.04)
    raise AssertionError(f"Timed out waiting for {label}; last observed {current!r}")


def children(node):
    for index in range(child_count(node, None)):
        if child := child_at(node, index, None):
            try:
                yield child
            finally:
                unref(child)


def node_name(node):
    raw = name_of(node, None)
    if not raw:
        return ""
    try:
        return c.string_at(raw).decode()
    finally:
        free(raw)


def names(node):
    yield node_name(node)
    for child in children(node):
        yield from names(child)


def named_nodes(node, label):
    if node_name(node) == label:
        yield node
    for child in children(node):
        yield from named_nodes(child, label)


def control_bounds(app, label, role_contains=None):
    control_clear(app)
    for node in named_nodes(app, label):
        if role_contains:
            name = role(node, None)
            try:
                if not name or role_contains not in c.string_at(name):
                    continue
            finally:
                free(name)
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
                    free(rectangle)
        finally:
            unref(interface)
    return None


def click_control(x11, app, label, role_contains=None):
    x, y, width, height = wait_for(lambda: control_bounds(app, label, role_contains), label=label)
    x11.click(x + width // 2, y + height // 2)


def smoke(pid, evidence):
    assert bind(atspi, "atspi_init", Int)() == 0
    root = bind(atspi, "atspi_get_desktop", Ptr, Int)(0)
    ref = bind(c.CDLL("libgobject-2.0.so.0"), "g_object_ref", Ptr, Ptr)
    clear = bind(atspi, "atspi_accessible_clear_cache", None, Ptr)

    def find_application():
        for application in children(root):
            if pid_of(application, None) == pid:
                return ref(application)
        return None

    application = wait_for(find_application, label="Sandbox AT-SPI application")
    metric_nodes = {}
    get_parent = bind(atspi, "atspi_accessible_get_parent", Ptr, Ptr, Ptr)
    get_index = bind(atspi, "atspi_accessible_get_index_in_parent", Int, Ptr, Ptr)

    def metric(label):
        value = metric_nodes.get(label)
        if not value:
            for node in named_nodes(application, label):
                parent = get_parent(node, None)
                try:
                    value = child_at(parent, get_index(node, None) + 1, None)
                finally:
                    unref(parent)
                if value:
                    metric_nodes[label] = value
                    break
        if value:
            clear(value)
            return float(node_name(value)[:-1])
        return None

    def show(label):
        wait_for(lambda: any(text == label for text in names(application)), label=label)

    def camp_stage_width():
        component = bind(atspi, "atspi_accessible_get_component_iface", Ptr, Ptr)
        size = bind(atspi, "atspi_component_get_size", c.POINTER(Int), Ptr, Ptr)
        for stage in named_nodes(application, "Tiny Camp 2D Stage"):
            interface = component(stage)
            bounds = size(interface, None)
            try:
                return bounds[0]
            finally:
                free(bounds)
                unref(interface)
        return 0

    def camp_running():
        return any(re.fullmatch(r"Tick [1-9]\d*", text) for text in names(application))

    def yaw():
        return metric("Yaw")

    def distance():
        return metric("Dist")

    def camp_camera():
        return next((text for text in names(application) if re.match(r"Camera -?\d+,", text)), None)

    def stable(read, expected, label):
        end = time.monotonic() + 0.4
        while True:
            current = read()
            assert current == expected, f"{label}: {expected!r} became {current!r}"
            if time.monotonic() >= end:
                return
            time.sleep(0.04)

    x11 = X11()

    def screenshot(name):
        if evidence:
            x11.screenshot(evidence / f"{name}.png")

    x11.focus(True)
    wait_for(camp_running, label="running Tiny Camp")
    full_stage = wait_for(camp_stage_width, lambda width: width > 700, "full-width Tiny Camp stage")
    x11.resize(1100, 720)
    wait_for(camp_stage_width, lambda width: width == full_stage - 180, "resized Tiny Camp stage")
    screenshot("camp-resized")
    x11.click(333, 258)  # Forest center below the selection card at 1100×720
    show("Selected: entity-1")
    screenshot("camp-pick-resized")
    print("Tiny Camp: world click selected Forest (entity-1)", flush=True)

    x11.resize(1280, 800)
    click_control(x11, application, "Character Controller Lab")
    before = wait_for(yaw, lambda value: value is not None, "starting yaw")
    screenshot("character-before-drag")
    x11.move(520, 420)
    x11.button(True)
    x11.move(568, 420)
    right = wait_for(yaw, lambda value: value < before - 0.12, "yaw on first rightward segment")
    x11.move(616, 420)
    held = wait_for(yaw, lambda value: value < right - 0.12, "yaw on sustained rightward drag")
    screenshot("character-drag-held")
    x11.move(560, 420)
    left = wait_for(yaw, lambda value: value > held + 0.12, "yaw on reversing left while held")
    print(f"Held yaw: {before:.2f} -> {right:.2f} -> {held:.2f} -> {left:.2f}", flush=True)
    x11.button(False)
    x11.move(600, 420)
    stable(yaw, left, "motion after release")

    x11.move(226, 420)
    x11.button(True)
    x11.move(145, 420)
    outside = wait_for(yaw, lambda value: value > left + 0.2, "captured drag outside viewport")
    x11.button(False)
    x11.move(520, 420)
    stable(yaw, outside, "motion after releasing outside viewport")
    print(f"Captured outside: {left:.2f} -> {outside:.2f}, release stopped yaw", flush=True)

    x11.button(True)
    x11.move(568, 420)
    at_blur = wait_for(yaw, lambda value: value < outside - 0.12, "yaw before losing focus")
    x11.focus(False)
    stable(yaw, at_blur, "window deactivation")
    x11.move(618, 420)
    stable(yaw, at_blur, "motion while window is unfocused")
    x11.focus(True)
    x11.move(650, 420)
    stable(yaw, at_blur, "motion after focus returns with stale button still held")
    x11.button(False)
    print(f"Window blur stopped yaw at {at_blur:.2f} before release", flush=True)

    screenshot("character-focus-returned")
    zoom = distance()
    for _ in range(4):
        x11.click(460, 370, number=4)
    zoomed = wait_for(distance, lambda value: value < zoom - 0.2, "wheel zoom")
    print(f"Wheel distance: {zoom:.2f} -> {zoomed:.2f}", flush=True)

    click_control(x11, application, "Tiny Camp")
    show("Tiny Camp 2D Stage")
    click_control(x11, application, "Host", b"tab")
    show("Local Save")
    wait_for(camp_running, label="resumed Tiny Camp")
    click_control(x11, application, "营地中文备注 (Chinese Input)", b"text")
    frozen_camera = wait_for(camp_camera, label="camera before text input")
    for key in "wasd":
        x11.key(key)
    stable(camp_camera, frozen_camera, "keyboard input in note field")
    click_control(x11, application, "记录备注到简报")
    click_control(x11, application, "Briefing")
    show("营地备注: wasd")
    print(f"Note received wasd while gameplay stayed at {frozen_camera}", flush=True)

    screenshot("camp-focused-note")


if __name__ == "__main__":
    executable = Path(sys.argv[1]).resolve()
    evidence = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if evidence:
        evidence.mkdir(parents=True, exist_ok=True)
    with subprocess.Popen([str(executable)], cwd=executable.parent) as process:
        try:
            smoke(process.pid, evidence)
        finally:
            if process.poll() is None:
                process.terminate()

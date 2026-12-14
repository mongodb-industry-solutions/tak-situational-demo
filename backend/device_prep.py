"""Mission-start setup of a simulated device.

Each Genymotion instance serves an HTTP API next to its display. This module
uses it to put a freshly booted device into the state a mission expects:
landscape, cleared of the previous mission, with ATAK open and locked in front.

See docs/adr/0002-simulated-device-setup.md for why each step exists.
"""

import logging
import os
import re
import time

log = logging.getLogger("device-prep")

ATAK_PACKAGE = "com.atakmap.app.civ"
ATAK_ACTIVITY = f"{ATAK_PACKAGE}/com.atakmap.app.ATAKActivityCiv"

# The image's default login. The password is the device token.
_USER = os.environ.get("GENYMOTION_PAAS_USER", "genymotion")

_BOOT_TIMEOUT_S = 240
_ATAK_TIMEOUT_S = 90
# How long a running ATAK is given to receive what the mesh holds.
_SYNC_WAIT_S = 12
# The API drops the odd connection, most often just after boot.
_ATTEMPTS = 4
_RETRY_S = 2

# What ATAK keeps from one run to the next, outside the Ditto store: chat
# history, map items, breadcrumb trails and received attachments.
_ATAK_DIR = "/sdcard/atak"
_ATAK_STATE = (
    f"{_ATAK_DIR}/Databases/ChatDb2.sqlite*",
    f"{_ATAK_DIR}/Databases/statesaver2.sqlite*",
    f"{_ATAK_DIR}/Databases/crumbs2.sqlite*",
    f"{_ATAK_DIR}/attachments/*",
)


# ATAK asks this when its last run was cut short while plugins were loading.
# Left unanswered, the Ditto plugin never loads and the device does not sync.
_PLUGIN_PROMPT = 'text="Load Plugins"'
# Present once ATAK's main screen is up.
_MAIN_SCREEN = "id/atak_app_nav"
_UI_DUMP = "/sdcard/Download/.ui.xml"
# ATAK's own controls on the left edge of the map.
_CENTER_BUTTON = "id/tak_nav_center"
_ZOOM_ROCKER = "id/tak_nav_zoom"
# Enough zoom-outs to reach the whole-globe limit from any scale, then the
# zoom-ins that bring a few hundred metres around the device into view.
_ZOOM_OUT_TAPS = 16
_ZOOM_IN_TAPS = 12
# Left on the device once it has received a mission's closing archive. Holds
# when that mission ended, in epoch milliseconds.
_SYNCED_MARKER = f"{_ATAK_DIR}/.mission_synced"

# The devices' basemap: a dark one, to sit beside the command center's map. It
# has to be a source that serves without an API key, since anything written to
# the device ends up in its image. ATAK reads this folder when it starts.
_MAP_SOURCE_NAME = "Dark Canvas"
_MAP_SOURCE_FILE = f"{_ATAK_DIR}/imagery/mobile/mapsources/dark-canvas.xml"
_MAP_SOURCE_XML = """<?xml version="1.0" encoding="UTF-8"?>
<customMapSource>
    <name>Dark Canvas</name>
    <minZoom>0</minZoom>
    <maxZoom>16</maxZoom>
    <tileType>jpg</tileType>
    <url>https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{$z}/{$y}/{$x}</url>
    <tileUpdate>false</tileUpdate>
    <backgroundColor>#000000</backgroundColor>
</customMapSource>
"""
# ATAK's tools menu, the labels in it, and the two switches of its Alert tool.
_MENU_BUTTON = "tak_nav_menu_button"
_MENU_ITEM = "tak_nav_item_text"
_EMERGENCY_SWITCH = "emergencySwitch"
# How long a cancelled emergency is given to reach the mesh.
_CANCEL_WAIT_S = 4

# Holds the name of the map source last selected on the device.
_MAP_SOURCE_MARKER = f"{_ATAK_DIR}/.map_source"
# How far down ATAK's list of map sources to look.
_MAP_LIST_SWIPES = 6
_BOUNDS = re.compile(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"')


class PrepError(RuntimeError):
    pass


def _client(device: dict):
    import httpx

    return httpx.Client(
        base_url=f"https://{device['host']}/api/v1",
        auth=(_USER, device["token"]),
        # The image serves a self-signed certificate.
        verify=False,
        timeout=30,
        # One connection per call: the device's server does not frame every
        # reply cleanly, and a reused connection then reads garbage.
        limits=httpx.Limits(max_keepalive_connections=0),
        headers={"Connection": "close"},
    )


def _call(client, method: str, path: str, **kwargs):
    """A call that must succeed. Retries a dropped connection; every step here
    is safe to repeat."""
    import httpx

    for attempt in range(_ATTEMPTS):
        try:
            resp = client.request(method, path, **kwargs)
            resp.raise_for_status()
            return resp
        except httpx.TransportError:
            if attempt == _ATTEMPTS - 1:
                raise
            time.sleep(_RETRY_S)


def _send(client, method: str, path: str, **kwargs) -> bool:
    """A call whose reply does not matter, and which the device may cut short."""
    import httpx

    try:
        client.request(method, path, **kwargs)
        return True
    except httpx.HTTPError:
        return False


def _shell(client, *commands: str, timeout: int = 20) -> str:
    return _call(
        client,
        "POST",
        "/android/shell",
        json={"commands": list(commands), "timeout_in_seconds": timeout},
        headers={"accept": "text/plain"},
        timeout=timeout + 10,
    ).text


def _try_shell(client, *commands: str, timeout: int = 20) -> str | None:
    """A single shell call that may land while the device is down or rebooting."""
    import httpx

    try:
        resp = client.post(
            "/android/shell",
            json={"commands": list(commands), "timeout_in_seconds": timeout},
            headers={"accept": "text/plain"},
            timeout=timeout + 10,
        )
        resp.raise_for_status()
        return resp.text
    except httpx.HTTPError:
        return None


def _boot_id(client) -> str | None:
    out = _try_shell(client, "cat /proc/sys/kernel/random/boot_id")
    return out.strip() if out else None


def _wait_booted(client, previous_boot: str | None = None) -> None:
    """Block until Android has finished booting.

    The API answers before the system is ready to start an activity. After a
    reboot, `previous_boot` makes this wait for the new boot rather than
    accepting the old one that is still shutting down.
    """
    deadline = time.monotonic() + _BOOT_TIMEOUT_S
    while time.monotonic() < deadline:
        out = _try_shell(
            client,
            "cat /proc/sys/kernel/random/boot_id",
            "getprop sys.boot_completed",
        )
        lines = out.split() if out else []
        if len(lines) == 2 and lines[1] == "1" and lines[0] != previous_boot:
            return
        time.sleep(3)
    raise PrepError("device did not finish booting")


def _ensure_landscape(client) -> bool:
    """Make the display wider than it is tall. Returns True if it rebooted.

    The setting is stored on the device, so this reboots once per instance and
    is a no-op on every later mission.
    """
    current = _call(client, "GET", "/android/resolution").json()
    width, height = current.get("width"), current.get("height")
    if not width or not height or width >= height:
        return False
    boot = _boot_id(client)
    _call(
        client,
        "POST",
        "/android/resolution",
        json={"width": height, "height": width, "dpi": current.get("dpi")},
    )
    # The device goes down before it answers.
    _send(client, "POST", "/android/reboot")
    log.info("display set to %sx%s, rebooting", height, width)
    _wait_booted(client, previous_boot=boot)
    return True


def _ensure_gesture_nav(client) -> None:
    """Shrink the navigation bar, which stays reserved as a blank band while
    the device is locked to one app. Stored on the device, so it runs once."""
    if _shell(client, "settings get secure navigation_mode").strip() == "2":
        return
    _shell(
        client,
        "cmd overlay enable-exclusive --category "
        "com.android.internal.systemui.navbar.gestural",
    )


def _set_position(client, lat: float, lng: float) -> None:
    """Put the device at a position, standing still.

    Done before ATAK opens, so its first report is already from here. A device
    otherwise wakes up wherever its GPS was last left.
    """
    _call(
        client,
        "POST",
        "/sensors/gps",
        json={
            "latitude": lat,
            "longitude": lng,
            "altitude": 0,
            "accuracy": 5,
            "bearing": 0,
            "speed": 0,
        },
    )


def _release(client) -> None:
    """Unlock and stop ATAK so its files can be replaced."""
    _send(client, "DELETE", "/configuration/kiosk")
    _shell(client, f"am force-stop {ATAK_PACKAGE}")


def _clear_atak(client) -> None:
    _shell(client, "rm -rf " + " ".join(_ATAK_STATE))


def _foreground(client) -> str:
    out = _try_shell(
        client, "dumpsys activity activities | grep -m1 topResumedActivity"
    )
    return out or ""


def _open_atak(client) -> None:
    """Start ATAK, wait until it is in front, and lock the device to it."""
    start = f"am start -n {ATAK_ACTIVITY}"
    _shell(client, "wm dismiss-keyguard", "svc power stayon true", start)
    deadline = time.monotonic() + _ATAK_TIMEOUT_S
    while time.monotonic() < deadline:
        if ATAK_PACKAGE in _foreground(client):
            _send(client, "POST", "/configuration/kiosk")
            locked = _call(client, "GET", "/configuration/kiosk").json()
            if locked.get("activated"):
                if locked.get("package_name") == ATAK_PACKAGE:
                    return
                # Something else was in front for a moment and got locked
                # instead. Releasing the lock sends the device home.
                _send(client, "DELETE", "/configuration/kiosk")
        else:
            _try_shell(client, start)
        time.sleep(2)
    raise PrepError("ATAK did not come to the foreground")


def _screen(client) -> str:
    """The parts of the current screen this module acts on."""
    out = _try_shell(
        client,
        f"timeout 10 uiautomator dump {_UI_DUMP} >/dev/null 2>&1; "
        f"grep -o -E '{_PLUGIN_PROMPT}[^>]*|{_MAIN_SCREEN}|"
        f"({_CENTER_BUTTON}|{_ZOOM_ROCKER})\"[^>]*' {_UI_DUMP}; "
        f"rm -f {_UI_DUMP}",
    )
    return out or ""


def _settle(client) -> None:
    """Wait for ATAK's main screen, answering the plugin prompt if it appears.

    The prompt shows at about the moment the main screen would, so the screen
    has to be seen twice running before it counts as settled.
    """
    deadline = time.monotonic() + _ATAK_TIMEOUT_S
    seen = False
    while time.monotonic() < deadline:
        screen = _screen(client)
        button = _control(screen, _PLUGIN_PROMPT)
        if button:
            left, top, right, bottom = button
            _shell(client, f"input tap {(left + right) // 2} {(top + bottom) // 2}")
            seen = False
        elif _MAIN_SCREEN in screen:
            if seen:
                return
            seen = True
        else:
            seen = False
        time.sleep(2)
    raise PrepError("ATAK did not finish starting")


def _nodes(client) -> list[dict]:
    """Every element on screen that has a position, as text, id, class, state
    and centre point."""
    out = _try_shell(
        client,
        f"timeout 10 uiautomator dump {_UI_DUMP} >/dev/null 2>&1; "
        f"tr '>' '\\n' < {_UI_DUMP} | grep 'bounds=' | head -400; rm -f {_UI_DUMP}",
    )
    nodes = []
    for line in (out or "").splitlines():
        bounds = _BOUNDS.search(line)
        if not bounds:
            continue

        def attr(name: str, line: str = line) -> str:
            found = re.search(rf'{name}="([^"]*)"', line)
            return found.group(1) if found else ""

        left, top, right, bottom = map(int, bounds.groups())
        nodes.append(
            {
                "text": attr("text"),
                "id": attr("resource-id").rsplit("/", 1)[-1],
                "class": attr("class").rsplit(".", 1)[-1],
                "checked": attr("checked") == "true",
                "x": (left + right) // 2,
                "y": (top + bottom) // 2,
                "top": top,
            }
        )
    return nodes


def _tap(client, node: dict) -> None:
    _shell(client, f"input tap {node['x']} {node['y']}; sleep 2")


def _close(client, showing) -> None:
    """Press Back until `showing(nodes)` is false.

    Checked before each press, because Back on the bare map asks whether to quit.
    """
    for _ in range(3):
        if not showing(_nodes(client)):
            return
        _shell(client, "input keyevent KEYCODE_BACK; sleep 2")


def _clear_emergency(client) -> bool:
    """Switch off an emergency beacon left on. Returns whether one was.

    ATAK keeps an emergency on across restarts until it is cancelled on the
    device, so one raised in a mission would still be showing in the next.
    Cancelling it here also tells the mesh. Like the map source, this drives
    ATAK's own screens and gives up if they are not as expected.
    """
    menu = next((n for n in _nodes(client) if n["id"] == _MENU_BUTTON), None)
    if not menu:
        return False
    _tap(client, menu)
    item = next(
        (n for n in _nodes(client) if n["id"] == _MENU_ITEM and n["text"] == "Alert"),
        None,
    )
    if not item:
        _close(client, lambda nodes: any(n["id"] == _MENU_ITEM for n in nodes))
        return False
    # The label sits under its icon, and the icon is what opens the tool.
    _shell(client, f"input tap {item['x']} {item['y'] - 35}; sleep 2")

    def switches(nodes):
        return [n for n in nodes if n["id"].startswith(_EMERGENCY_SWITCH)]

    cleared = False
    try:
        for switch in switches(_nodes(client)):
            if switch["checked"]:
                _tap(client, switch)
                cleared = True
    finally:
        _close(client, lambda nodes: bool(switches(nodes)))
    if cleared:
        time.sleep(_CANCEL_WAIT_S)
    return cleared


def _install_map_source(client) -> None:
    """Put the dark basemap's definition where ATAK looks for map sources.

    Must run while ATAK is stopped: it reads the folder only when it starts.
    """
    import base64

    encoded = base64.b64encode(_MAP_SOURCE_XML.encode()).decode()
    _shell(
        client,
        f"mkdir -p $(dirname {_MAP_SOURCE_FILE}); "
        f"echo {encoded} | base64 -d > {_MAP_SOURCE_FILE}",
    )


def _select_map_source(client) -> bool:
    """Choose the dark basemap in ATAK's map manager. Returns whether it did.

    ATAK remembers the choice, so this runs once per device. It drives ATAK's
    own screens, so every step checks that it is where it expects to be and
    gives up otherwise. The device works either way.
    """
    # The map manager is the fourth toolbar button from the right. The toolbar
    # buttons are the only unnamed image buttons along the top edge.
    toolbar = sorted(
        (
            n
            for n in _nodes(client)
            if n["class"] == "ImageButton" and not n["id"] and n["top"] < 90
        ),
        key=lambda n: n["x"],
    )
    if len(toolbar) < 4:
        return False
    manager = toolbar[-4]
    _tap(client, manager)
    try:
        nodes = _nodes(client)
        # A one-time hint covers the list the first time it opens.
        hint = next((n for n in nodes if n["id"] == "button1"), None)
        if hint:
            _tap(client, hint)
            nodes = _nodes(client)
        tab = next((n for n in nodes if n["text"] == "MOBILE"), None)
        if not tab:
            return False
        _tap(client, tab)
        for _ in range(_MAP_LIST_SWIPES):
            nodes = _nodes(client)
            row = next((n for n in nodes if n["text"] == _MAP_SOURCE_NAME), None)
            if row:
                _tap(client, row)
                # "Online" fetches tiles; "Local" shows only what is cached.
                online = next(
                    (n for n in nodes if n["id"] == "offlineModeSwitch"), None
                )
                if online and not online["checked"]:
                    _tap(client, online)
                return True
            _shell(
                client,
                f"input swipe {tab['x']} 450 {tab['x']} 220 400; sleep 1",
            )
        return False
    finally:
        # Back closes the manager. Checked first, because Back on the bare map
        # asks whether to quit.
        for _ in range(2):
            if not any(n["text"] == "MOBILE" for n in _nodes(client)):
                break
            _shell(client, "input keyevent KEYCODE_BACK; sleep 2")


def _control(screen: str, control: str) -> tuple[int, int, int, int] | None:
    """The bounds of one of ATAK's map controls, from a `_screen` reading."""
    for line in screen.splitlines():
        if line.startswith(control):
            bounds = _BOUNDS.search(line)
            if bounds:
                return tuple(map(int, bounds.groups()))
    return None


def _frame_view(client) -> None:
    """Lock the map to the device's own position, zoomed in on it.

    ATAK starts unlocked and at whatever scale it last drifted to, so both are
    set every time. Cosmetic: a failure here leaves a usable device.
    """
    screen = _screen(client)
    center = _control(screen, _CENTER_BUTTON)
    zoom = _control(screen, _ZOOM_ROCKER)
    if not center or not zoom:
        log.warning("ATAK's map controls were not found; view left as it is")
        return
    left, top, right, bottom = center
    taps = [f"input tap {(left + right) // 2} {(top + bottom) // 2}"]
    # The rocker zooms in on its upper half and out on its lower half.
    left, top, right, bottom = zoom
    x, quarter = (left + right) // 2, (bottom - top) // 4
    taps += [f"input tap {x} {bottom - quarter}"] * _ZOOM_OUT_TAPS
    taps += [f"input tap {x} {top + quarter}"] * _ZOOM_IN_TAPS
    _shell(client, "; sleep 0.1; ".join(taps), timeout=40)


def _sync(client) -> None:
    """Run ATAK long enough to receive what the mesh holds, before clearing it.

    The plugin shows a chat message the first time it receives it, even one
    already retired. So a device that missed the last archive must take it in
    now, while the result can still be cleared.
    """
    _open_atak(client)
    _settle(client)
    # A device that missed the last ending also missed its clean-up.
    _clear_emergency(client)
    time.sleep(_SYNC_WAIT_S)


def park(device: dict, ended_ms: int) -> bool:
    """Leave a device ready to be powered off at the end of a mission.

    With ATAK in front — only a running plugin sends or receives anything — it
    switches off any emergency left on and records that the device was running
    when the mission's archive went out. Then it unlocks and closes ATAK. The
    lock survives a reboot, so a device left locked starts ATAK by itself on its
    next boot and reports from wherever its GPS was left, before the next
    mission has placed it.

    Returns whether an emergency was cancelled, which leaves a new document on
    the mesh for the caller to retire.
    """
    with _client(device) as client:
        cancelled = False
        if ATAK_PACKAGE in _foreground(client):
            cancelled = _clear_emergency(client)
            _try_shell(client, f"echo {int(ended_ms)} > {_SYNCED_MARKER}")
        _release(client)
        return cancelled


def prepare(
    device: dict,
    resync: bool = False,
    last_ended_ms: int | None = None,
    position: dict | None = None,
) -> bool:
    """Bring a booted device to mission-ready. Blocking; run it off the loop.

    `last_ended_ms` is when the most recent simulated mission ended. A device
    that cannot show it saw an archive at least that recent syncs before it is
    cleared.
    `resync` forces the same, for when the mesh held live events that were
    retired while the device was off. `position` (`lat`, `lng`) is where the
    device starts the mission. Returns whether the sync-first path ran.
    """
    with _client(device) as client:
        _wait_booted(client)
        # First, before anything can start ATAK.
        if position:
            _set_position(client, position["lat"], position["lng"])
        _ensure_landscape(client)
        seen = _shell(
            client,
            f"cat {_SYNCED_MARKER} 2>/dev/null; echo; "
            f"cat {_MAP_SOURCE_MARKER} 2>/dev/null",
        ).split("\n")
        synced, map_source = seen[0].strip(), seen[-1].strip()
        seen_ms = int(synced) if synced.isdigit() else 0
        synced_first = resync or (last_ended_ms is not None and seen_ms < last_ended_ms)
        if synced_first:
            _sync(client)
        _release(client)
        _ensure_gesture_nav(client)
        _clear_atak(client)
        _shell(client, f"rm -f {_SYNCED_MARKER}")
        _install_map_source(client)
        _open_atak(client)
        _settle(client)
        if map_source != _MAP_SOURCE_NAME:
            if _select_map_source(client):
                _shell(client, f"echo '{_MAP_SOURCE_NAME}' > {_MAP_SOURCE_MARKER}")
            else:
                log.warning("the dark map could not be selected; map left as it is")
        _frame_view(client)
        return synced_first

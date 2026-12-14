# 0002. Simulated device setup and mission reset

- Status: Accepted
- Date: 2026-12-10

## Context

A simulated mission shows two Genymotion devices beside the dashboard. A
presenter needs each one to come up already inside ATAK, in landscape, with no
way to leave the app, and with nothing left over from the previous mission.

None of that was true. The devices booted in portrait to the Android lock
screen, ATAK had to be opened by hand, and they still showed every chat message
and marker from earlier missions.

The images are locked `user` builds, so `adb` is not available. They do serve an
HTTP API next to the display (`https://<host>/api/v1`), with the image's default
login and the device token as the password. It can run shell commands, change
the display size, reboot, and lock the device to one app. The image ships a
device owner (`com.genymotion.tasklocker`), so that lock is Android's lock-task
mode and not a setting an app could undo.

Two facts about ATAK and the Ditto plugin shaped the reset:

- ATAK encrypts its own databases, and keeps them under `/sdcard/atak`, which
  the API's shell can write to. The plugin's Ditto store is in app-private
  storage, which needs root.
- A device shows what the mesh still holds. The plugin removes a marker when its
  document is tombstoned (`_r: true`). For chat it does not remove anything, and
  it shows a recent message the first time it receives it, tombstoned or not.
  Once a message is in the device's local store it is not shown again.
- ATAK starts with the map unlocked and at a scale that drifts between runs. It
  keeps the chosen online map source, but only once one has been chosen.
- A device's GPS stays wherever it was last set, across power cycles. The
  dashboard used to move a device only after its screen had connected, so every
  mission opened with the devices reporting from their previous position.
- ATAK keeps an emergency ("In Contact" and the like) switched on across
  restarts until it is cancelled on the device.
- The plugin publishes a chat message or a position as soon as it exists, but a
  marker only when it is sent to the plugin's "Ditto" contact — unless the
  plugin's Auto Sync is on, which it is not by default. "Broadcast" does not
  reach the plugin at all.

## Decision

**Device setup runs in the backend, once per device per mission.** The first
state poll that finds a device reachable during a simulated mission claims its
setup on the mission document and runs `device_prep.prepare`. The device is
reported `PREPARING` until that ends, so the screen stays covered. The steps:

1. Wait for Android to finish booting, then set the device's GPS to its start
   position for the mission (`POST /sensors/gps`). The mission records the
   positions in `device_starts`; the dashboard works them out from the command
   center's location when the mission is created.
2. If the display is taller than wide, swap its dimensions and reboot. The
   setting is stored on the device, so this happens once per instance.
3. If the device cannot show it received the last mission's archive, run ATAK
   for a few seconds first so it takes in what the mesh holds. See below.
4. Unlock and stop ATAK, then delete its chat history, map items, breadcrumbs
   and attachments, and write the dark map source's definition where ATAK
   looks for map sources.
5. Switch to gesture navigation, which halves the blank band the hidden
   navigation bar leaves. Also stored on the device.
6. Start ATAK and lock the device to it.
7. Wait for ATAK's main screen. If ATAK asks whether to load plugins, which it
   does after being stopped mid-start, answer yes. Unanswered, the Ditto plugin
   does not load and the device does not sync.
8. If the device has not done so before, choose the dark map in ATAK's map
   manager. ATAK remembers the choice, and a marker file on the device records
   that it was made, so this runs once per device.
9. Lock the map to the device's own position and zoom to about a kilometre:
   one tap on ATAK's centre control, a full zoom-out, then a fixed number of
   zoom-ins.

**The dark map is Esri's Dark Gray Canvas.** The command center's own dark
basemap (CARTO) watermarks every tile served without an API key, and a key
written to a device ends up in its image. Esri's canvas serves without one.

**A device proves it saw the archive.** When it is parked, a device whose ATAK
is running gets a marker file holding the time the mission ended. A device whose
marker is at least as recent as the last simulated mission's end is cleared
straight away. Any other — it was off, its setup had failed, or it was launched
from an older image — syncs first (step 3) and has any emergency switched off,
so that anything the plugin is going to show arrives while it can still be
cleared. The marker is a time, not a mission id, so deleting a mission does not
send every device down that slower path. The
same path is forced for every device when starting a mission had to retire
events that were still live, which means they were written while the devices
were off.

A setup that fails releases the device anyway.

**A device is parked when its mission ends.** After the grace period below and
before power-off, the backend switches off any emergency left on, leaves the
marker described below, and unlocks and closes ATAK. The lock survives a reboot,
so a device left locked would start ATAK by itself on its next boot and report
its old position before the next mission had placed it. Cancelling an emergency
writes a new alert after the mission's archive, so the archive is run once more.

**Events are retired, not deleted.** When a simulated mission ends, and again
when one starts, every live document in `chat`, `mapitem`, `alert` and `file` is
replaced by a tombstone written as `COMMAND-ARCHIVE` (the `a` field). The
timestamp `b` is kept. Replay, reports and the assistant read a mission's record
with `missions.recorded()`, which includes these and excludes only what an
operator deleted. The live views are unaffected, because they already filter
`_r: false`.

**Power-off waits for the archive.** The devices stay up for
`GENYMOTION_POWER_OFF_GRACE` seconds (20 by default) after a mission ends, so
they receive the tombstones before they stop. Without this a device restarts
with the last mission's messages still live in its local store and shows them
again. The pending power-off is recorded on the mission and carried out by the
scheduled sweep in `main.py`, so a backend restart during the wait cannot leave
the instances running.

**The device state follows EC2 first.** An instance keeps answering for minutes
while it shuts down. The state endpoint therefore reports the EC2 state unless
it is `running`, and during a simulated mission it starts an instance it finds
stopped. A mission started while the last one's devices are still shutting down
waits for them and brings them back.

Real missions do none of this. Their devices belong to operators, and retiring
their markers would remove them from those devices.

## Consequences

- Nothing is installed on the device and nothing needs root. Resetting the
  plugin's Ditto store was considered and rejected: it needs root on every
  mission and gives the device a new mesh identity each time.
- A device that missed the archive costs its next mission about a minute and a
  half more of setup, for the sync-first pass. That pass waits a fixed 12 seconds for
  the sync. A device on a link too slow to sync in that time could still show
  the previous mission's last chat messages.
- Starting a simulated mission retires data written by real devices paired to
  the same mesh. It stays in each mission's record but leaves their maps.
- Tombstones accumulate in the synced collections and on the Big Peer. They are
  small, and nothing prunes them.
- The device API login is the image default. Changing a device's password means
  the setup fails and the device is shown as it booted.
- The setup depends on ATAK's file layout (`ChatDb2.sqlite`,
  `statesaver2.sqlite`, `crumbs2.sqlite`). An ATAK upgrade that renames them
  leaves old data in place until the list in `device_prep.py` is updated.
- A device built from scratch needs three manual steps: install ATAK and the
  plugin, pair it, and turn on the plugin's Auto Sync (Tools > Ditto > the play
  button). Without Auto Sync, markers placed on the device stay on the device.
  Landscape, the lock, the dark map and the map view are applied on its first
  mission. A device launched from one of the saved images needs none of this.
- The dark map and the map view are set by driving ATAK's own screens. The
  centre and zoom controls are found by their ids (`tak_nav_center`,
  `tak_nav_zoom`); the map manager is found by its position in the toolbar,
  which holds only for ATAK's default toolbar. If any of it is not where it is
  expected, that step is skipped and logged, and the device still works.
- The devices' set-up state — ATAK and the plugin installed and paired, Auto
  Sync on, landscape, the dark map selected, parked — is saved as images named
  `tak-situational-demo-{alpha,bravo}-atak-<date>`. Only the newest pair is
  kept. Retake them after changing anything on a device by hand.
- Powering off takes about a minute from the end of a mission: the grace
  period, then parking.
- The devices' start position comes from the browser that creates the mission.
  If it has not been allowed to share its location by then, the devices start
  at a fixed fallback, Camp Pendleton.
- The dark map is fetched from Esri's public tile service, under Esri's terms of
  use, which ask for attribution. Its detail stops at zoom 16.

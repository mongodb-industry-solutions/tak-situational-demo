# 0003. One operator at a time

- Status: Accepted
- Date: 2026-12-10

## Context

The deployed demo is one shared instance: one database, one mesh, two emulated
devices. Two people opening it at once would be driving the same mission and the
same devices, each undoing what the other did. There is already at most one
active mission, but nothing tied a mission to the person running it.

During development the opposite is wanted. The same mission is opened from
several machines on purpose, so one person can drive while another watches.

## Decision

With `SINGLE_SESSION=true`, a running mission belongs to the browser that
started it, and the app is closed to every other browser until it ends — unless
that browser is let in with the mission's resume code.

- Each browser keeps a random id in `localStorage` and sends it when starting a
  mission. The mission stores the ids allowed to use it in `sessions`. A reload,
  or a second tab in the same browser, is the same id.
- Each mission has a random eight-character `resume_code`. `POST
  /api/missions/resume` with the code adds the caller's id to `sessions`. This
  is how a presenter moves to another browser or machine, or hands the mission
  to a colleague.
- Neither field is returned by the general mission endpoints. The code is
  returned only to a browser already allowed in, which shows it behind a "Share
  access" button, as a code to type and as a link (`/?resume=<code>`). It is not
  on screen until clicked, because the dashboard is usually being projected. The
  link's code is removed from the address bar once used.
- `GET /api/missions/active` takes the caller's id. To a browser that is not
  allowed in, a running mission is reported only as `{locked: true}` with its
  name and timing, and no id.
- The frontend replaces the whole app with a wait screen while it is locked,
  with a field for the resume code, and lifts it on its own when the mission
  ends.
- `heartbeat` and `complete` refuse a caller who is not allowed in (423).

The flag is set in `environment/staging.yaml` and `environment/production.yaml`.
It is unset for the development run and the self-hosted stack.

## Consequences

- The lock is the mission, so it always releases: a mission ends after 5 minutes
  without its owner and after 20 minutes regardless.
- Between missions nothing is locked. Two people on the start screen race, and
  the one who loses sees the wait screen.
- A waiting browser cannot keep a mission alive, because it is never given the
  id it would need to send a heartbeat.
- A presenter who loses their browser without having copied the code is locked
  out of their own mission until it idles out, five minutes later. The code
  cannot be recovered from outside the mission.
- Anyone given the code can run the mission and can pass the code on. It dies
  with the mission.
- The code is not rate-limited. It has about 40 bits and lives at most 20
  minutes.
- The other write endpoints (chat, markers, the assistant, device control) do
  not check the owner. The wait screen keeps a second visitor from reaching
  them, but a hand-built request would get through. This is a courtesy lock for
  a demo, not access control.
- Past missions cannot be replayed by anyone else while a mission is running.

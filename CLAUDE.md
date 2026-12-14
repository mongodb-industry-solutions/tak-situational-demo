# CLAUDE.md — TAK Situational Demo

## SECURITY RULES

- NEVER read, output, or search inside `.env` or `.env.*` files.
- STOP immediately if you encounter API keys, credentials, passwords, or tokens.
- Do not execute commands like `printenv`, `env`, `kubectl`, `helm` or `cat .env`.

<!-- The block above is synced from mongodb-industry-solutions/devops-infra
     (ISTISO-8) and enforced by .claude/settings.json. Keep it verbatim and at
     the top; edit the project guidance below freely. -->

## Project Overview

Command vehicle web dashboard for a MongoDB + Ditto tactical edge demo.
Android devices running ATAK CIV with the Ditto ATAK Plugin form an offline P2P
mesh; their data syncs through a Ditto Big Peer and the Ditto MongoDB Connector
into MongoDB, which this dashboard reads to present a situational awareness
picture — and writes to for command actions.

**There are two deployment targets, one codebase:**

|           | Local (**the supported path**)                                          | Cloud (MongoDB internal only) |
| --------- | ----------------------------------------------------------------------- | ----------------------------- |
| Database  | MongoDB **Enterprise Advanced**, MCK operator + self-hosted Ops Manager | MongoDB Atlas                 |
| Edge sync | **Self-hosted Ditto Big Peer** via the Ditto Operator                   | Ditto Cloud Big Peer          |
| Connector | `BigPeerDataBridge` CR (declarative)                                    | Ditto Portal UI               |
| AI panel  | Ollama in-cluster                                                       | MongoDB internal LLM gateway  |
| Platform  | `kind` + `mongodb/web-app` chart                                        | Kanopy + same chart           |

Both run in a `kind` cluster locally with **no external accounts**. Start with
`docs/RUN_LOCAL.md`.

## What This Repo Is NOT

- **NOT** a Ditto SDK integration — there is no Ditto client code here. The
  backend talks to MongoDB, plus the Big Peer HTTP API for photo attachments.
- **NOT** an Android app — the ATAK plugin is a third-party APK from Ditto.
- **NOT** Atlas-only. Atlas is the internal deployment; local is self-managed EA.

## Architecture

```
Android ATAK CIV (Ditto Edge Sync plugin)  — P2P mesh, works fully offline
  → Ditto Big Peer          (self-hosted via Ditto Operator | Ditto Cloud)
  → Ditto MongoDB Connector (BigPeerDataBridge CR | Portal config)
  → MongoDB                 (EA 8.0 via MCK + Ops Manager | Atlas)  ← read by this app
  → FastAPI backend (backend/)
  → Next.js dashboard (frontend/)
```

The backend **reads and writes**. Writes: chat messages, map markers,
file/mapitem tombstones, and `ai_sessions`. They propagate back to devices
through the connector. (Older docs called the backend "read-only" — that is
wrong.)

## Tech Stack

| Layer        | Technology                                                      |
| ------------ | --------------------------------------------------------------- |
| Backend      | Python 3.13, FastAPI, uvicorn, pymongo, httpx, python-dotenv    |
| Frontend     | Next.js 15 (App Router), React 18.2, JavaScript (no TypeScript) |
| UI           | LeafyGreen UI (`@leafygreen-ui/*`), Tailwind CSS 4              |
| Map          | Leaflet via react-leaflet v4.2.1 (dynamic import, SSR disabled) |
| Package mgmt | uv (backend), npm (frontend)                                    |
| Local infra  | kind, Helm, MCK operator, Ditto Operator, cert-manager, Strimzi |
| Deploy       | Docker, Kanopy (Kubernetes, Drone CI/CD) — internal             |

## Ditto ATAK v2 Schema

All collections use short single-char field names. Full spec in
`not-to-be-uploaded/document_schema.md` (private, not committed).

| Field       | Meaning                                                    |
| ----------- | ---------------------------------------------------------- |
| `j` / `l`   | Latitude / Longitude                                       |
| `c` / `e`   | Callsign                                                   |
| `d`         | Device UID                                                 |
| `w`         | CoT type (e.g. `a-f-G-U-C` = friendly ground unit)         |
| `b`         | Last update (millis since epoch)                           |
| `o`         | Stale time (millis since epoch) — `Date.now() > o` ⇒ STALE |
| `_r`        | Soft-delete flag — **always** filter `{ _r: false }`       |
| `r1` / `r2` | Track speed / course                                       |
| `i` / `h`   | Altitude / circular error                                  |

**Every `_id` is a String** (CoT UID, file hash, message id) — which is why the
connector uses 1:1 ID mapping (`fields: [_id]`).

## Collections

| Collection             | Content                                                                                                             | Status                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `track`                | PLI — transient device positions                                                                                    | ✅ used                              |
| `mapitem`              | Persistent map graphics                                                                                             | ✅ used (read + write)               |
| `chat`                 | Chat messages — **real fields are `msg`, `e`, `b`**, not `message`/`authorCallsign`/`time` as the schema doc claims | ✅ used (read + write)               |
| `file`                 | Attached files/photos; `thumb._id` is BSON Binary                                                                   | ✅ used (metadata + thumbnail proxy) |
| `alert`                | Alerts; cancelled ones have `w == "b-a-o-can"`                                                                      | ✅ used                              |
| `ai_sessions`          | AI chat history — backend-only, **never synced to Ditto**                                                           | ✅ used                              |
| `mission`              | Mission definitions (name/description/goal/status/favorite) — backend-only, **never synced to Ditto**               | ✅ used (read + write)               |
| `mission_track_sample` | Recorded PLI history per mission, written by the recorder — backend-only, **never synced**                          | ✅ used (replay)                     |

All five synced collections **must** have `changeStreamPreAndPostImages`
enabled or the Ditto connector refuses to start. Handled by
`infra/k8s/mongodb/40-postinit-job.yaml` — if you add a collection to the data
bridge, add it there too.

## Staleness Logic

```js
Date.now() > doc.o; // doc.o is set by the Ditto ATAK plugin
```

- Stale nodes render **greyed out** with a `⚠ STALE` tooltip on the map, and a
  red border in NodeStatus.
- **Never remove stale nodes** — the last known position is the point.

## Missions

The dashboard is always scoped to exactly one mission — the live one, or a past
one being replayed. A mission is a **command-side construct only**: ATAK
devices know nothing about it, so `mission` and `mission_track_sample` are
dashboard-only (no pre/post images, not in the DataBridge).

- **One active mission at a time.** `POST /api/missions` 409s otherwise.
- **A completed mission is read-only.** Chat, markers, deletes and the AI panel
  all 409 when no mission is active. Device-originated writes cannot be blocked
  (the connector writes straight to MongoDB), so "read-only" means the
  dashboard.
- **Movement is recorded; everything else is derived.** `chat`/`mapitem`/
  `alert`/`file` are filtered by the mission's `b` time window; positions come
  from `mission_track_sample`, appended by `backend/recorder.py` tailing the
  `track` change stream.
- **Deleting a mission** removes the mission, its samples and its AI session —
  never the synced collections, which would tombstone them onto devices.
- **A simulated mission retires its events when it ends**, and again when one
  starts, so emulated devices begin empty. `missions.archive_events()` replaces
  every live `chat`/`mapitem`/`alert`/`file` document with a tombstone written
  as `COMMAND-ARCHIVE`, keeping `b`. Anything that reads a mission's history
  (timeline, report, assistant) must use `missions.recorded()`, not
  `{ "_r": False }`, or archived events vanish from replay. Real missions never
  archive.
- **Simulated devices are set up by the backend**, in `backend/device_prep.py`,
  through each instance's HTTP API: GPS set to the mission's `device_starts`,
  landscape, ATAK data cleared, locked to ATAK, map locked on the device and
  zoomed in. When the mission ends each device is parked (`device_prep.park`):
  any emergency switched off, ATAK unlocked and closed. `GET /api/genymotion/device`
  reports `PREPARING` until it finishes. See
  `docs/adr/0002-simulated-device-setup.md`.
- **One operator at a time on the deployment** (`SINGLE_SESSION=true`): a
  running mission belongs to the browser that started it and everyone else gets
  a wait screen (`components/DemoGate`), unless they join with the mission's
  resume code (`POST /api/missions/resume`, "Share access" in the navbar). Off
  in development. See `docs/adr/0003-one-operator-at-a-time.md`.
- **Markers placed on an ATAK device sync only with the plugin's Auto Sync on**
  (Tools > Ditto > play). It is on in the saved device images. With it off, a
  marker stays local until it is sent to the "Ditto" contact.
- Frontend: the gate is `components/MissionWizard`; live panels read their scope
  from `useMission()` (`lib/hooks/useMission.js`) and pass `?mission_id=`. The
  replay player is `/missions/[id]` (`components/MissionReplay`).

## Backend Conventions

- Routes in `backend/routers/`, registered with `app.include_router(..., prefix="/api")`.
- Use the existing `MongoDBConnector` singleton: `from db.mdb import db as _db`.
  Don't instantiate it again.
- Always filter `{ "_r": False }` — except when reading a mission's history,
  which uses `missions.recorded()` (see Missions).
- **A route handler that only does blocking work is a plain `def`**, not
  `async def`. pymongo and boto3 are synchronous; inside an `async def` they
  hold the event loop and every other request queues behind them. FastAPI runs
  a plain `def` on its thread pool. A handler that must be `async` wraps its
  blocking calls in `asyncio.to_thread` (see `routers/genymotion.py`).
- Serialise `ObjectId` → `str(doc["_id"])` before returning JSON.
- **Import optional deps lazily** inside the function that needs them
  (`boto3`, `anthropic`, `qrcode`, `httpx`). The same image runs in environments
  where a given provider isn't configured; a missing/unconfigured dependency
  must disable one feature, never break startup.
- **Deletes are tombstones**, not `deleteOne()`. See `routers/mapitems.py` — it
  hard-deletes then re-inserts with `_r: true` and a bumped `_c` so the connector
  actually propagates the change instead of treating it as a loop.
- `GET /api/health` is the probe target; `GET /api/features` advertises optional
  capabilities to the frontend.
- Env vars: see `backend/.env.example` (organised into local vs cloud blocks).

## Frontend Conventions

- `@/` maps to `frontend/` (see `jsconfig.json`).
- **Components**: `frontend/components/<Name>/<Name>.js` + `use<Name>.js`.
- **API calls** go through `frontend/app/api/<resource>/route.js` proxy routes —
  never call the backend directly from a client component.
- **No `NEXT_PUBLIC_*`.** Read config at request time in a Route Handler so one
  image works everywhere and nothing is baked into the client bundle.
- **Capability flags**: `useFeatures()` (`lib/hooks/useFeatures.js`) reads
  `/api/features`. Hide UI whose backing service isn't configured rather than
  rendering something that 503s.
- **Polling**: `usePolling(fn, ms)` from `lib/hooks/usePolling.js` (2 s default).
- **react-leaflet** needs `dynamic(() => import(...), { ssr: false })`;
  `reactStrictMode` is off because react-leaflet 4.x double-mounts under it.
- Palette from `@leafygreen-ui/palette`. JavaScript only — no TypeScript.

## Local Development

```bash
make setup        # full stack in kind (~25-35 min first run)
make verify       # smoke test incl. MongoDB -> Ditto round-trip
make rebuild      # rebuild images + restart after a code change
make soft-reset   # rebuild Ditto + app only (keeps Ops Manager)
make pair         # print ATAK pairing values
make lint         # ruff check + format check, as CI runs them
make format       # rewrite the backend in ruff's format
```

Key gotchas when editing infra:

- `infra/k8s/ditto/10-bigpeer.yaml` is a **template** (`__BIG_PEER_HOST__`,
  `__BIG_PEER_VERSION__`, `__DITTO_PLAYGROUND_TOKEN__`), substituted by
  `scripts/setup.sh`. Don't `kubectl apply` it directly.
- The Ditto Operator is **Private Preview** — verify CRD fields with
  `kubectl explain bigpeer.spec` after any version bump.
- Strimzi must stay at **0.49.0** (newer breaks the Big Peer controller).

## Deployment

- Local: `kind`, via `scripts/setup.sh`.
- Cloud (internal): Kanopy release `tak-situational-demo`, deployed from the
  `staging` branch by Drone, and `tak-situational-demo-prod` from `main` by the
  `production` pipeline. See `docs/INTERNAL_DEPLOY_MAINTENANCE.md`.

## Private Material

`not-to-be-uploaded/` and `tak/` are gitignored and must stay that way:
operator notes with plaintext credentials, the Ditto schema spec, ATAK/plugin
APKs, and the ATAK CIV SDK checkout. **Never** move anything from there into
`docs/` (which _is_ tracked) without stripping secrets first.

## Open Items

- **ATAK ↔ self-hosted Big Peer pairing is verified on hardware.** The QR must
  encode a PDL (Peer Ditto License) — `urlsafe_base64(zlib(json))` with the
  plugin's `TakDittoLicenseV2` fields — which `backend/routers/ditto.py`
  generates. Pairing targets the Big Peer ingress on the non-privileged `:8000`,
  because some macOS/Docker setups reset inbound LAN connections to `:80`/`:443`.
  See `docs/RUN_LOCAL.md#pairing-an-atak-device`.
- **Missions are verified with emulated devices, not with a physical one.** The
  wizard → live → complete → replay walkthrough, the recorder, and replay with
  moving units were run repeatedly on the development run against the two
  Genymotion devices (2026-12). A real phone on the self-hosted stack has not
  been through it. See `docs/troubleshooting.md#missions`.
- **Attachments are ephemeral locally** (Big Peer in-memory backend) — photo
  thumbnails are lost when the API pod restarts.
- **Simulated missions work on the development run; the deployment is
  untested.** None of the mission work has been deployed to Kanopy. Known to be
  outstanding there: `GENYMOTION_PAAS_INSTANCE_{ALPHA,BRAVO}` in the Kanopy
  secret, and confirming the deployment's outbound address is on the device
  instances' security group — the backend must reach each device on 443. See
  `docs/INTERNAL_DEPLOY_MAINTENANCE.md` (step 3 and Known limitations).
- **The simulated devices** are ALPHA (`i-06e01625d532c2807`) and BRAVO
  (`i-0e9cd2a3e5f1d8645`), `us-east-1`, on the Android 16 AMI; the Android 15
  grant was deleted by its issuer. Their set-up state is saved as images named
  `tak-situational-demo-{alpha,bravo}-atak-<date>` — retake them after changing
  anything on a device by hand. The backend powers the instances only when
  `GENYMOTION_PAAS_INSTANCE_<LABEL>` is set, through the default AWS credential
  chain: an AWS profile on the development run, the dedicated
  `ist-genymotion-staging-irsa` role on Kanopy.
- **The device-screen token doubles as the device API password.** Every
  dashboard viewer receives it, and that API can run shell commands on the
  emulator. Only the instances' security group limits who can use it.
- **Report download has not been re-checked end to end** since the report
  fixes of 2026-12. The development run has no report storage configured, so
  only PDF generation was exercised.
- **No automated tests.** Changes are checked by lint, the image builds, and by
  hand.
- `FilePanel`, `AlertPanel`, `TelemetryPanel` JSX components are not rendered by
  any page — only their hooks are reused (`useFilePanel` by `ChatPanel`).
- Queryable Encryption: talk-track only, demonstrated live in Compass/Atlas UI.
  No code here.

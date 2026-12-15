# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project aims to
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html) once it cuts
releases. Until then, changes are grouped under the release they will ship in.

This is a demo, so the log tracks changes a future reader would trip over — data
model, deployment, external dependencies — rather than every commit.

## [Unreleased]

### Added

- The backend can power the Genymotion PaaS EC2 instances on and off. They are
  started when a simulated mission needs them and stopped when it ends, but
  only when `GENYMOTION_PAAS_INSTANCE_<LABEL>` is set; otherwise the instance
  is assumed always-on. A device is reported `ONLINE` only once its signalling
  endpoint answers, so the player is never handed an address for a box that is
  still booting. See [ADR 0001](docs/adr/0001-genymotion-instance-lifecycle.md).
- Architecture decision records, under `docs/adr/`.
- The backend assumes `ist-genymotion-staging-irsa` on staging and
  `ist-genymotion-prod-irsa` on prod, instead of the namespace-wide
  `kanopy-*-cicd-irsa` roles. Those two are shared by the Industry Solutions demos
  that power Genymotion instances, but unlike the namespace-wide roles they trust
  an explicit list of service accounts, because start and stop on an instance
  would let one demo take another's devices down. A demo is added by appending
  its service account and its instance ARNs. See
  [ADR 0001](docs/adr/0001-genymotion-instance-lifecycle.md).
- The same role can read and write this demo's mission reports (`s3:PutObject`,
  `s3:GetObject` and `s3:DeleteObject` on
  `arn:aws:s3:::industry-solutions-demos/industry/mobile/tak-situational-demo/reports/*`)
  and read its mesh-join QR
  (`industry/mobile/tak-situational-demo/ditto_identity_qr.png`, that object
  only). Each demo's S3 access is its own statement in the shared policy.
- A development run, `make dev-up`, that runs the same Docker images the deploy
  builds but pointed at the cloud services. It is for testing a change before
  deploying and is documented in `docs/INTERNAL_DEPLOY_MAINTENANCE.md`, separate
  from the self-hosted `make setup` path. It reads `backend/.env` and takes AWS
  credentials from the operator's own `~/.aws` profile, which is never committed.
- A mission is started with a mode, simulated or real, chosen once and fixed for
  its lifetime. Where emulated devices are available the choice defaults to
  simulated and the live view splits to show the device screens; elsewhere only
  real devices are offered.
- A mission ends itself. It closes after 5 minutes with nobody watching, and it
  cannot run longer than 20. The navbar counts down both. Device traffic does not
  count as presence — only the open dashboard does.
- Simulated devices start at the command center's location on the deployed path,
  and can be driven in a circle, a straight line, toward the nearest unit, or on
  a wander, each device on its own pattern.
- The replay view has the AI assistant. Asking it to find a moment, such as the
  first alarm, seeks the player to that point in the recording.
- A completed mission can be downloaded as a PDF report. It is generated once and
  stored, so a later download returns the same file. The deployed path stores it
  in S3 and the local stack in an in-cluster S3 gateway.

- A simulated device is set up by the backend when its mission starts: turned to
  landscape, cleared of the previous mission, and locked to ATAK. The screen
  stays covered until that is done. It uses the HTTP API each Genymotion
  instance serves, so nothing is installed on the device. See
  [ADR 0002](docs/adr/0002-simulated-device-setup.md).
- A simulated mission retires its chat, markers, alerts and files from the mesh
  when it ends, so the next one starts with empty devices. The documents become
  tombstones written as `COMMAND-ARCHIVE` and stay in the mission's replay,
  report and assistant answers. Starting a simulated mission also retires
  whatever real devices on the same mesh had written. See
  [ADR 0002](docs/adr/0002-simulated-device-setup.md).

- A simulated device opens with its map locked on its own position and zoomed
  to about a kilometre, instead of the whole globe.
- One operator at a time on the deployment. With `SINGLE_SESSION=true`, set in
  the staging and production environments, a running mission belongs to the
  browser that started it and every other visitor sees a wait screen until it
  ends. Unset for development, where the same mission is opened from several
  machines. See [ADR 0003](docs/adr/0003-one-operator-at-a-time.md).
- Device images, `tak-situational-demo-{alpha,bravo}-atak-<date>`, with
  everything a simulated device needs already in place. See
  [ADR 0002](docs/adr/0002-simulated-device-setup.md).
- `make format`, and `make lint` and CI now also fail on a file that is not in
  ruff's format.
- A mission's presenter can let another browser in. "Share access" in the top
  bar shows the mission's resume code and copies a link; the wait screen accepts
  the code. Only where one operator at a time is enforced.
- The simulated devices use a dark basemap, Esri's Dark Gray Canvas, installed
  and selected by the device setup.
- An open dashboard reloads itself when the frontend build changes, so a tab
  left open across a deploy does not keep running the old code.

- The Genymotion instance role was renamed from
  `ist-tak-situational-demo-genymotion-role` to `tak-situational-demo-instances`,
  and both instances reassociated to it. IAM roles cannot be renamed in place, so
  the old role was recreated under the new name and the original deleted.

### Changed

- A replay opens with its map on the mission's first recorded position rather
  than the default location, and starts at the moment the first unit checked in
  rather than at the mission's start, skipping the wait for devices to boot or
  pair.
- Route handlers that only do blocking work are plain functions, so they run on
  the thread pool instead of holding the event loop. With the database a network
  hop away, one open dashboard used to be enough to make every request queue.

- The devices of a simulated mission power off about 20 seconds after it ends,
  not immediately, so they first receive its archive. The pending power-off is
  stored on the mission, so a backend restart cannot leave them running.
- `environment/production.yaml` carries the same settings as staging, including
  the instance ids and their region. All the simulated-device secrets are
  optional in both, so a secret without them hides the feature instead of
  stopping the pod.
- A mission can be started while the previous one's devices are still shutting
  down. The view waits for them and the backend starts them again.
- The simulated devices' security group admits the Kanopy staging and prod egress
  pools on port 443, so a deployed backend can probe and drive them.
- Production uses `ist-genymotion-prod-irsa`, the same permissions as staging's
  role but trusted by the prod cluster.
- Production has its own Drone pipeline. A push to `main` builds its own images,
  in their own repositories, and deploys the Helm release
  `tak-situational-demo-prod`. A staging build can never be what prod runs.

- A new mission starts with no devices. `track` holds only each device's latest
  position, so a device that reported during an earlier mission kept showing up
  in the next one. Starting a mission now clears those positions, and a device
  reappears only when it checks in again.

- The "Tell me more" modal describes the mission flow — one live mission, the
  5 and 20 minute limits, simulated versus real actors, and replay — instead of
  the earlier always-on dashboard.

- The AI panel now uses Grove's AI Gateway
  (`https://ai-gateway.corp.mongodb.com/anthropic`) instead of the Azure gateway
  (`grove-gateway-prod.azure-api.net`), which is retired on 2026-12-01. The new
  gateway authenticates with Anthropic's own `x-api-key` header, so the legacy
  `api-key` header workaround is gone. The Kanopy secret's `LLM_BASE_URL` and
  `LLM_API_KEY` must be reissued from the
  [Grove request page](https://grove.aix.prod.corp.mongodb.com/).

- Both simulated devices now run the Genymotion PaaS Android 16 arm64 image. The
  Android 15 Marketplace grant was deleted by its issuer, so that image can no
  longer be launched. ALPHA was rebuilt (`i-06e01625d532c2807`) and BRAVO
  provisioned (`i-0e9cd2a3e5f1d8645`) in `us-east-1`, account `275662791714`.
  ALPHA's previous root volume was snapshotted first (`snap-035a68002d8114251`).

### Removed

- The place buttons and the Swap Locations control on the simulated devices. The
  devices start where the command center is.

### Fixed

- A second message to LEAFY-AI failed on the deployed path. Each stored turn
  carries `ts_ms` so a replay can place it on the timeline, and that history was
  sent back to the model unchanged. The Anthropic gateway rejects a message with
  any field beyond `role` and `content`, so the first turn worked and every later
  one returned "Extra inputs are not permitted". History is now reduced to those
  two fields before it is sent. `ts_ms` stays in storage.
- Downloading a mission report failed on the deployed path with `s3:ListBucket`
  denied on the shared bucket. Two calls needed a permission the pod's role
  deliberately does not have. Generating a report first checked that the bucket
  existed, so the bucket is now created on demand only for the local gateway.
  It then fetched the report to see if one was already stored, and S3 answers a
  `GetObject` for a key that does not exist with `AccessDenied` rather than
  `NoSuchKey` when the caller cannot list the bucket. That denial is read as
  "not stored" only while the mission has no recorded report key, which is the
  first download; once a report has been stored the same denial is a real one
  and surfaces instead of regenerating it.
- Simulated missions failed on production. `ist-genymotion-prod-irsa` trusted the
  staging service account name, `tak-situational-demo-sa`, but the chart names
  the account after the Helm release, and production's is
  `tak-situational-demo-prod`. The role now trusts `tak-situational-demo-prod-sa`.

- Simulated devices opened every mission at their previous position and jumped
  to the command center once their screens connected. The backend now places
  each device before ATAK opens, and closes ATAK when a mission ends so a
  booting device cannot report early.
- A simulated device told to move stayed within one step of where it started.
  The dashboard reset its walk to the start position before every step.
- Reloading the dashboard, or joining from a second browser, sent the simulated
  devices back to their start position.
- An emergency raised on a simulated device stayed on in later missions. It is
  now switched off when the mission ends.

- Markers placed on a simulated device were not shared with the other device or
  the command center. The Ditto plugin publishes a marker only when it is sent
  to the plugin's contact, unless its Auto Sync is on. Auto Sync is now on on
  both devices and in their saved images.

- A device that was off when a mission ended showed that mission's last chat
  messages in the next one. It now syncs before it is cleared.

- A simulated mission's dashboard hid its own chat messages and markers. Its
  panels were filtered to the device callsigns only, which excluded what the
  command center itself writes.
- Most missions could not produce a report. The placeholder for an empty
  description or goal was a character the PDF font cannot encode, and any
  section with more than one row ran out of width.

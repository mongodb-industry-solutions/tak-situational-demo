# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project aims to
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html) once it cuts
releases. Until then, changes are grouped under the release they will ship in.

This is a demo, so the log tracks changes a future reader would trip over — data
model, deployment, external dependencies — rather than every commit.

## [Unreleased]

### Added

- The Simulate view can power its Genymotion PaaS EC2 instances on and off.
  `POST /api/genymotion/device` calls `ec2:StartInstances` and `DELETE` calls
  `ec2:StopInstances`, but only when `GENYMOTION_PAAS_INSTANCE_<LABEL>` is set;
  otherwise the instance is assumed always-on and the endpoints only manage the
  browser session. A device is reported `ONLINE` only once its signalling
  endpoint answers, so the player is never handed an address for a box that is
  still booting. See [ADR 0001](docs/adr/0001-genymotion-instance-lifecycle.md).
- Architecture decision records, under `docs/adr/`.
- A dedicated IRSA role, `tak-situational-demo-irsa`, assumable only by this
  app's service account. Staging now references it instead of the shared
  `kanopy-staging-cicd-irsa` role. See
  [ADR 0001](docs/adr/0001-genymotion-instance-lifecycle.md).
- The role can read and write mission reports. A separate policy,
  `tak-situational-demo-reports`, grants `s3:PutObject`, `s3:GetObject` and
  `s3:DeleteObject` on
  `arn:aws:s3:::industry-solutions-demos/industry/mobile/tak-situational-demo/reports/*`
  and nothing else. The same policy grants `s3:GetObject` on the mesh-join QR,
  `industry/mobile/tak-situational-demo/ditto_identity_qr.png`, and only that
  object.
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
  a wander. Their positions can be swapped.
- The replay view has the AI assistant. Asking it to find a moment, such as the
  first alarm, seeks the player to that point in the recording.
- A completed mission can be downloaded as a PDF report. It is generated once and
  stored, so a later download returns the same file. The deployed path stores it
  in S3 and the local stack in an in-cluster S3 gateway.

- The Genymotion instance role was renamed from
  `ist-tak-situational-demo-genymotion-role` to `tak-situational-demo-instances`,
  and both instances reassociated to it. IAM roles cannot be renamed in place, so
  the old role was recreated under the new name and the original deleted.

### Changed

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

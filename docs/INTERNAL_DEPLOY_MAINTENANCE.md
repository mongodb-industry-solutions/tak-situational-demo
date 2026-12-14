# Cloud deployment — Kanopy (MongoDB internal)

Reference for deploying and maintaining the hosted instance on the Industry
Solutions Kanopy cluster. **Not intended for demo participants or external
users** — it depends on MongoDB-internal infrastructure that cannot be
provisioned from outside the company:

- **Kanopy** (internal Kubernetes platform) and **Drone CI**
- **MongoDB Atlas** + a **Ditto Cloud** Big Peer with the MongoDB Connector
- the internal **LLM gateway** for the AI panel
- a private **S3** object holding the Ditto mesh-join QR
- **Genymotion PaaS** instances, the emulated devices of a simulated mission

If you just want to run the demo, use the self-hosted path instead —
[`RUN_LOCAL.md`](RUN_LOCAL.md) — which needs no accounts at all.

---

## Development run

Run the same Docker images the deploy builds, on your own machine, pointed at
the cloud services. Use it to check a change before pushing to `staging`. It is
not the self-hosted path and needs the same internal accounts the deploy does.

```bash
cp backend/.env.example backend/.env   # once — fill in the cloud block
make dev-up                            # http://localhost:3000, runs detached
make dev-logs                          # follow the container logs
make dev-down
```

`backend/.env` is gitignored. Fill in the Atlas connection string, the Ditto
Cloud host and API key, the S3 asset settings, and the LLM gateway block from
`backend/.env.example`. Set the `GENYMOTION_PAAS_*` values to run simulated
missions.

Leave `SINGLE_SESSION` unset here. The deployment sets it so only one person can
use the demo at a time; a development run is meant to be opened from several
machines at once.

Mission reports need the `REPORT_S3_*` block as well. Without it the report
button is hidden.

### AWS credentials

The container does not get credentials from `backend/.env`, and none are baked
into the image. Compose mounts your `~/.aws` read-only and selects a profile, so
boto3 uses whatever that profile resolves to — the same default chain the pod
uses through IRSA. You configure this yourself; the repo holds no keys.

The profile defaults to `dittocloud`. Pick another with
`AWS_PROFILE=<name> make dev-up`.

1. Install the AWS CLI if you don't have it.
2. `aws configure sso`, and create a profile that can assume a role in account
   `275662791714`. Name it `dittocloud`, or note whatever name you choose.
3. `aws sso login --profile dittocloud`, and confirm with
   `aws sts get-caller-identity --profile dittocloud`. The account must be
   `275662791714`.
4. That profile needs `s3:GetObject` on
   `arn:aws:s3:::industry-solutions-demos/industry/mobile/*` to serve the
   mesh-join QR, and `ec2:StartInstances`, `ec2:StopInstances` and
   `ec2:DescribeInstances` to power the Genymotion instances. Without the EC2
   actions the dashboard still runs, but a simulated mission cannot start. For
   reports it also needs `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject`
   on the reports prefix.

Sessions expire. When the QR fails, or starting a simulated mission answers
"Could not check the devices", run `aws sso login --profile dittocloud` again.

---

## Overview

One `mongodb/web-app` (chart **4.30.0**) Helm release deploying a **single pod
with two containers**: the Next.js frontend plus the FastAPI backend as a
sidecar. They talk over `localhost`, which is why `BACKEND_URL` is
`http://localhost:8000` here but a Service DNS name locally.

|           |                                                                  |
| --------- | ---------------------------------------------------------------- |
| Release   | `tak-situational-demo`                                           |
| Namespace | `industrysolutions`                                              |
| Images    | ECR `industrysolutions/tak-situational-demo-{backend,frontend}`  |
| Chart     | `mongodb/web-app` 4.30.0 (`https://10gen.github.io/helm-charts`) |

### Environments

| Branch    | Drone pipeline          | Kanopy API server              | Values                        |
| --------- | ----------------------- | ------------------------------ | ----------------------------- |
| `staging` | `staging-combined`      | `api.staging.corp.mongodb.com` | `environment/staging.yaml`    |
| `main`    | — (**no pipeline yet**) | `api.prod.corp.mongodb.com`    | `environment/production.yaml` |

> `production.yaml` exists but **no Drone pipeline references it** — production
> is not continuously deployed today. Deploy it by hand, or add a pipeline
> mirroring the staging one.

Staging URL: `https://tak-situational-demo.industrysolutions.staging.corp.mongodb.com`

---

## How deployment works

On every push to `staging`, Drone (`.drone.yml`):

1. `publish-backend` — kaniko build of `Dockerfile.backend` → ECR, tagged
   `git-<sha7>` and `latest`
2. `publish-frontend` — same for `Dockerfile.frontend`
3. `deploy-combined-staging` — `helm upgrade --install` with
   `environment/staging.yaml`, overriding the image tags, ingress host,
   `mesh.enabled=true`, and resource requests/limits for both containers

No manual `helm` commands needed for a normal change.

---

## First-time setup (per environment)

### 1. Atlas cluster

- M10+ (change streams are required by the Ditto connector; the connector needs
  MongoDB ≥ 7.0.13 / 8.0.0).
- Database: `tak_demo` (whatever you set as `DATABASE_NAME`).
- Two users, least privilege:

  | User              | Role                        | Used by                                              |
  | ----------------- | --------------------------- | ---------------------------------------------------- |
  | `ditto-connector` | `readWrite` on the database | the Ditto MongoDB Connector                          |
  | `dashboard`       | `readWrite` on the database | this app (it writes command actions and AI sessions) |

  > The old `dashboard-reader` / `read`-only user is **not sufficient**: the
  > backend writes chat messages, map markers, file tombstones and
  > `ai_sessions`.

- **Collections must exist with `changeStreamPreAndPostImages` enabled before
  the connector will start:**

  ```js
  use tak_demo
  ["track","mapitem","chat","file","alert"].forEach(n =>
    db.createCollection(n, { changeStreamPreAndPostImages: { enabled: true } }));
  // already exists?
  db.runCommand({ collMod: "track", changeStreamPreAndPostImages: { enabled: true } })
  ```

- **Network Access:** allowlist the three Ditto Big Peer egress IPs (shown in
  the Ditto Portal under Settings → MongoDB Connector) **and** the Kanopy egress
  range.

### 2. Ditto Cloud Big Peer + MongoDB Connector

Managed through the [Ditto Portal](https://portal.ditto.live) — the cloud
connector is **not** declarative (unlike the self-hosted `BigPeerDataBridge`).

1. Create an Organization and an Application; note the **App ID** and **App
   Token** (these go into the mesh-join QR, step 4).
2. Settings → **MongoDB Connector** → Configure:
   - connection string, SRV form only:
     `mongodb+srv://ditto-connector:<pw>@<cluster>.mongodb.net/`
   - database: `tak_demo`
   - collections: `track`, `mapitem`, `chat`, `file`, `alert`
   - ID mapping: **Match IDs** (every ATAK `_id` is a plain string)
   - enable **Initial Sync** per collection if you want pre-existing documents
     pulled into Ditto
3. Save, confirm the status goes `Pending` → `Running`.

> Access to the connector UI is gated — your Ditto org has to be enrolled.
> **Request it well in advance of a demo**, it is not self-serve on all tiers.
>
> Reconfiguring a running connector is supported now (add/remove collections,
> change ID mapping or credentials) via **Edit** in the Portal.

### 3. Android devices

**Real devices.** Identical to the local path except the devices point at Ditto
Cloud instead of your Big Peer, so cloud sync stays **on**. See
[`RUN_LOCAL.md`](RUN_LOCAL.md#pairing-an-atak-device) for ATAK CIV install, the
plugin APK, permissions, and turning on the plugin's Auto Sync — without which
markers placed on a device stay on it.

**Simulated devices.** Optional. Two Genymotion PaaS instances, ALPHA and BRAVO,
stand in for phones in a simulated mission. They sync through Ditto Cloud like
any other device. The backend starts them with the mission, sets them up, and
stops them when it ends; see [ADR 0001](adr/0001-genymotion-instance-lifecycle.md)
and [ADR 0002](adr/0002-simulated-device-setup.md).

A device built from scratch needs three things done on it once, by hand: ATAK
CIV and the plugin installed, the device paired, and Auto Sync turned on. The
backend applies everything else on the device's first mission. A device
launched from the saved images
(`tak-situational-demo-{alpha,bravo}-atak-<date>`) needs none of it.

Three things outside this repo also have to hold:

- **The backend can reach each device on port 443.** It probes the device there
  and drives its HTTP API. The instances' security group
  (`sg-0c35b1c364499e0c1`) admits a short list of addresses. Kanopy staging's
  egress pool (35.174.21.138, 35.174.112.8, 35.170.235.251, per the
  [cluster whitelist](https://kanopy.corp.mongodb.com/docs/production/cluster_whitelists/))
  is on it; a pod egresses through any of the three, so all of them have to be.
  Production's pool is not, and there is no production pipeline.
- **The presenter's browser can reach each device** on 443 and the WebRTC ports
  (51000–51100), and has accepted its certificate. The image serves a
  self-signed one: open `https://<device-host>` once, proceed past the warning,
  and cancel the sign-in prompt that follows.
- **The secret holds the instance ids**, `GENYMOTION_PAAS_INSTANCE_ALPHA` and
  `GENYMOTION_PAAS_INSTANCE_BRAVO`. Without them the backend treats the
  instances as always running and never powers them on or off.

### 4. Mesh-join QR in S3

The QR encodes a real Ditto Cloud credential, so it is **never committed**. Upload
it to the shared bucket and let the backend stream it via `/api/ditto/qr`:

```
s3://industry-solutions-demos/industry/mobile/tak-situational-demo/ditto_identity_qr.png
```

Staging's role (`tak-situational-demo-irsa`, account `275662791714`) has
`s3:GetObject` on that exact key, granted by the `tak-situational-demo-reports`
policy. The grant is the one object, not the whole `industry/mobile/` prefix.
Production still uses `kanopy-prod-cicd-irsa`, which can read it too.

> Self-hosted runs don't need this at all — the backend generates the QR
> in-process from the Big Peer values. The S3 path is only taken when
> `DITTO_APP_ID`/`DITTO_PLAYGROUND_TOKEN` are unset.

### 5. LLM gateway (AI panel)

The AI panel uses Grove's AI Gateway, which is Anthropic-compatible:
`LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`. The base URL is
`https://ai-gateway.corp.mongodb.com/anthropic` — the SDK appends
`/v1/messages` itself, so the value must not include that suffix. The gateway
authenticates with Anthropic's own `x-api-key` header, which the SDK sends.

The previous gateway (`grove-gateway-prod.azure-api.net`, which wanted an
`api-key` header) is retired on 2026-12-01. Keys for the new gateway are minted
on the [Grove request page](https://grove.aix.prod.corp.mongodb.com/) and shown
only once.

Leave `LLM_PROVIDER` unset: with `LLM_API_KEY` present and no
`OLLAMA_BASE_URL`, the backend auto-selects the `anthropic` path. (Local uses
in-cluster Ollama instead.)

### 6. Kubernetes secret

Helm only _references_ the secret, it never creates it. Create it once per
cluster **before** the first Drone deploy or the pod crash-loops:

```bash
helm ksec set tak-situational-demo \
  MONGODB_URI="mongodb+srv://dashboard:<pw>@<cluster>.mongodb.net/" \
  DATABASE_NAME="tak_demo" \
  DITTO_URL_EP="<big-peer-host>" \
  DITTO_API_KEY="<ditto-api-key>" \
  LLM_API_KEY="<gateway-key>" \
  LLM_BASE_URL="https://ai-gateway.corp.mongodb.com/anthropic" \
  LLM_MODEL="claude-opus-4-7" \
  CARTO_API_KEY="<carto-key>" \
  GENYMOTION_PAAS_HOST_ALPHA="<host>" \
  GENYMOTION_PAAS_TOKEN_ALPHA="<instance-id>" \
  GENYMOTION_PAAS_INSTANCE_ALPHA="<instance-id>" \
  GENYMOTION_PAAS_HOST_BRAVO="<host>" \
  GENYMOTION_PAAS_TOKEN_BRAVO="<instance-id>" \
  GENYMOTION_PAAS_INSTANCE_BRAVO="<instance-id>"
```

Verify: `helm ksec list tak-situational-demo`

> **`DITTO_URL_EP` format.** Cloud takes a **bare hostname** (no scheme, no
> path) — the backend assumes HTTPS and the non-app-scoped attachment route.
> Self-hosted passes a full URL including the App ID path segment. See
> `_ditto_api_base()` in `backend/routers/files.py`.

### 7. Drone secrets

At drone.corp.mongodb.com, on the repo:

| Secret                     | Value                                                         |
| -------------------------- | ------------------------------------------------------------- |
| `ecr_access_key`           | AWS key with ECR push rights                                  |
| `ecr_secret_key`           | matching secret                                               |
| `staging_kubernetes_token` | Kanopy staging service-account token                          |
| `prod_kubernetes_token`    | Kanopy production token (unused until a prod pipeline exists) |

### 8. Trigger the first deploy

Push to `staging`.

---

## Configuration reference

### Frontend container

| Key             | Value                    | Notes                                                                                       |
| --------------- | ------------------------ | ------------------------------------------------------------------------------------------- |
| `BACKEND_URL`   | `http://localhost:8000`  | Same pod as the backend sidecar                                                             |
| `NODE_ENV`      | `staging` / `production` |                                                                                             |
| `CARTO_API_KEY` | from secret              | Served to the browser at runtime by `/api/maptiles/config`. Unset ⇒ OpenStreetMap fallback. |

### Backend sidecar

| Key                                                  | Source       | Notes                                                                            |
| ---------------------------------------------------- | ------------ | -------------------------------------------------------------------------------- |
| `MONGODB_URI`, `DATABASE_NAME`                       | secret       | Atlas                                                                            |
| `DITTO_URL_EP`, `DITTO_API_KEY`                      | secret       | Big Peer attachment proxy                                                        |
| `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`           | secret       | AI panel                                                                         |
| `S3_ASSET_BUCKET` / `_KEY` / `_REGION`               | plain values | Mesh-join QR; creds via IRSA                                                     |
| `REPORT_S3_BUCKET` / `_PREFIX` / `_REGION`           | plain values | Where mission reports are stored; creds via IRSA. Unset hides the report button. |
| `GENYMOTION_PAAS_{HOST,TOKEN}_{ALPHA,BRAVO}`         | secret       | Optional. Without them missions run on real devices only.                        |
| `GENYMOTION_PAAS_INSTANCE_{ALPHA,BRAVO}`             | secret       | Optional. Set, the backend powers the instance on and off with the mission.      |
| `ENABLE_SIMULATE`                                    | `"true"`     | Offers simulated actors in the mission wizard. Reported by `GET /api/features`.  |
| `SINGLE_SESSION`                                     | `"true"`     | One operator at a time. See [ADR 0003](adr/0003-one-operator-at-a-time.md).      |
| `GENYMOTION_POWER_OFF_GRACE`                         | unset (`20`) | Seconds the devices stay up after a mission ends, to receive its archive.        |
| `GENYMOTION_PAAS_USER`                               | unset        | Device API login, if changed from the image default `genymotion`.                |
| `MISSION_IDLE_TIMEOUT_MS`, `MISSION_MAX_DURATION_MS` | unset        | Override the 5 minute idle limit and the 20 minute cap.                          |

### Kanopy metadata

`serviceAccount.irsa` (account `275662791714`), `security.dataClassification:
Internal`, `dataDesignation: [MI]`, `ownership.driEmail`.

---

## Maintenance

### Updating the app

Push to `staging`. Drone builds and deploys.

### Rotating Atlas credentials

1. Change the password in Atlas.
2. `helm ksec set tak-situational-demo MONGODB_URI="…"`
3. `kubectl -n industrysolutions rollout restart deploy/tak-situational-demo-web-app`
4. If the `ditto-connector` user changed, update the connection string in the
   Ditto Portal too (connector credential rotation is live — no documents are
   missed).

### Known limitations

- **No production pipeline.** Only `staging` auto-deploys.
- **Connector config is not in version control.** The cloud connector lives in
  the Ditto Portal, so it can drift from
  `infra/k8s/ditto/30-mongo-connector.yaml` (which describes the self-hosted
  equivalent). Keep them conceptually in step.
- **Atlas allowlist is a recurring chore.** The cloud connector reaches Atlas
  over the public internet from fixed Ditto egress IPs. The self-hosted path
  avoids this entirely.
- **Connector can wedge silently.** It may report `Running` while the change
  stream has stopped (after a pod restart, cert rotation or an Atlas resize).
  Cloud needs a Ditto support request to restart the pod; self-hosted you can
  delete it yourself. Monitor change-stream event rates and the
  `__ditto_unsynced_documents` collection.
- **Simulated missions have not been run on Kanopy.** As of 2026-12-11 the
  mission work — simulated devices, the one-operator lock, stored reports — has
  been exercised on the development run only, and none of it is deployed. Two
  things are known to be outstanding before a simulated mission can work there:
  the instance ids are not in the `tak-situational-demo` secret. The rest is in
  place: the instances' security group admits Kanopy staging's egress pool on
  443 (step 3), and staging's role (`tak-situational-demo-irsa`) has
  `ec2:StartInstances` and `ec2:StopInstances` on the two instance ARNs plus
  `ec2:DescribeInstances`. `environment/staging.yaml` points at that role, and
  the chart's service account (`tak-situational-demo-sa`) is the one its trust
  policy allows.
- **Production's role does not cover the mission features.**
  `environment/production.yaml` uses the shared `kanopy-prod-cicd-irsa`, which
  per [ADR 0001](adr/0001-genymotion-instance-lifecycle.md) has no EC2
  permissions. Leave the instance ids out of the production secret until it
  does: with them set a simulated mission fails to start, and without them the
  devices are treated as always running and have to be started by hand. Reports
  need `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on the reports
  prefix; until the role has them, downloading a report fails.
- **The simulated devices.** ALPHA (`i-06e01625d532c2807`) and BRAVO
  (`i-0e9cd2a3e5f1d8645`) are in `us-east-1`, account `275662791714`, launched
  from the Android 16 AMI (`ami-09ec5d80b0e576a78`). The Android 15 Marketplace
  grant was deleted by its issuer, so that AMI can no longer be launched. Their
  set-up state is saved as images named
  `tak-situational-demo-{alpha,bravo}-atak-<date>`; only the newest pair is
  kept. New instances must carry the `mongodb-owner` and `mongodb-env` tags or
  an SCP denies the launch.
- **Anyone who can open the dashboard can control the simulated devices.** The
  token the browser is given to show a device's screen is also the password to
  that device's HTTP API, which can run shell commands on it. That is the
  image's default login. The security group is what limits who can use it.

---

## Troubleshooting (cloud-specific)

### Pod `CrashLoopBackOff`

```bash
kubectl -n industrysolutions logs deploy/tak-situational-demo-web-app -c backend --previous
```

Usually: the `tak-situational-demo` secret is missing or a key is misnamed; the
Atlas SRV string has an unencoded special character in the password; or the
Kanopy egress range isn't allowlisted in Atlas.

### Drone deploy fails with "release not found"

Stale Kanopy token — regenerate and update the Drone secret.

### A simulated device's screen stays black

The browser has not accepted the device's self-signed certificate, so the
signalling connection is refused (`ERR_CERT_AUTHORITY_INVALID` in the console).
Open `https://<device-host>` in a tab, proceed past the warning, cancel the
sign-in prompt, and reload the dashboard. This is once per browser per instance.

### Simulated devices never leave "DEVICE BOOTING…"

The backend reports a device as up only once it answers on port 443, so this
means the backend cannot reach it: its address is not on the instances'
security group, or the instance never started. The second shows up earlier, as
"Could not check the devices" when the mission is created — the pod's role or,
on a development run, the AWS session.

### Dashboard loads, no data

1. Ditto Portal → connector status `Running`?
2. Atlas → does `track` have recent documents with `_r: false`?
3. `curl <url>/api/tracks` — empty array means the problem is upstream of the app.
4. Ditto Portal → Data Browser — if documents are in Ditto but not Atlas, the
   connector is the broken link.

### Deleted markers come back

Expected. Ditto treats MongoDB deletes as final and the plugin uses soft deletes
— always tombstone (`_r: true`) rather than removing documents. See
[`architecture.md`](architecture.md#soft-deletes-everywhere).

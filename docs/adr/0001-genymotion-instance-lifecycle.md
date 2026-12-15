# 0001. Genymotion instance lifecycle

- Status: Accepted
- Date: 2026-11-25
- Amended by [ADR 0002](0002-simulated-device-setup.md): the instances now
  follow the mission. They start when a simulated mission does and stop when it
  ends. `DELETE` only disconnects a browser and no longer stops an instance, and
  the Simulate view named below is now a mission mode.

## Context

The Simulate view streams two Android devices, ALPHA and BRAVO, running ATAK-CIV
with the Ditto plugin. Each device is a Genymotion PaaS instance on EC2
(`c6g.xlarge`), and leaving both running costs money between demos.

The backend originally reported every configured device `ONLINE` and never
touched EC2. Powering the instances on and off from the app was held back
because the only IAM role the Kanopy deploy referenced, `kanopy-staging-cicd-irsa`,
is shared: its trust policy allows any service account in the `industrysolutions`
namespace to assume it. Granting it `ec2:StartInstances` and `ec2:StopInstances`
would have let every other demo in that namespace power these instances, and any
other instance in the account, on and off.

The instances also moved from Android 15 to Android 16. The Android 15
Marketplace grant was deleted by its issuer, so that image can no longer be
launched. Both instances now run `ami-09ec5d80b0e576a78` (Android 16 arm64):
ALPHA is `i-06e01625d532c2807` and BRAVO is `i-0e9cd2a3e5f1d8645`, in
`us-east-1`, account `275662791714`. ALPHA's previous root volume was
snapshotted before the rebuild (`snap-035a68002d8114251`).

## Decision

The backend powers an instance on and off, but only when
`GENYMOTION_PAAS_INSTANCE_<LABEL>` is set, and it uses the default AWS
credential chain rather than a key. `POST` calls `ec2:StartInstances`, and only
from the `stopped` state so a repeated call cannot error. `DELETE` calls
`ec2:StopInstances`. `GET` reports `ONLINE`, with the connection fields, only
once the instance's signalling endpoint answers; a `running` instance whose
player has not come up yet is reported `BOOTING`.

The instance id is configured separately from the player token even though they
happen to be the same value, because the token is returned to the browser and
the instance id should not be.

On Kanopy this runs through a role shared by the Industry Solutions demos that
power Genymotion instances, one per cluster: `ist-genymotion-staging-irsa` and
`ist-genymotion-prod-irsa`. Unlike `kanopy-staging-cicd-irsa` and
`kanopy-prod-cicd-irsa`, which trust every service account in the namespace,
these trust an explicit list. Start and stop on an instance is enough to take
another demo's devices down, so a role the whole namespace could assume was not
acceptable. A demo joins by having its service account appended to that list and
its instance ARNs added to the policy.

The policy grants `ec2:StartInstances` and `ec2:StopInstances` on the listed
instance ARNs alone, plus `ec2:DescribeInstances` on `*` because that action
cannot be resource-scoped. It also carries each demo's own S3 access, because
the pod assumes only this role. For this demo that is read and write on its
reports prefix and read on its mesh-join QR. The two namespace-wide roles are
left unchanged.

With the instance id unset, the behaviour is unchanged from before: the device
is assumed always-on and the endpoints only manage the browser session.

## Consequences

- A demo no longer pays for a `c6g.xlarge` between runs, provided the instance
  id is configured. The deployed demo does not get this until the instance ids
  are added to the Kanopy secret.
- Replacing either instance means editing the role's policy, since the ARNs are
  listed explicitly. That is deliberate: a wildcard would let the app stop any
  instance in the account.
- `ec2:DescribeInstances` is read-only but account-wide. It is the minimum AWS
  allows for that action.
- Staging and production are separate roles only because each cluster has its own
  OIDC provider. Their permissions match. The subjects they trust do not: the
  chart names the service account after the Helm release, and production's
  release is `tak-situational-demo-prod`, so `ist-genymotion-prod-irsa` trusts
  `tak-situational-demo-prod-sa` where the staging role trusts
  `tak-situational-demo-sa`. Trusting the staging name on prod makes every AWS
  call fail before the role is assumed.
- Another demo joins by editing both roles. Append its service account to the
  `TrustedDemos` condition and add a statement naming its instance ARNs, plus one
  for whatever S3 access is its own. The statement ids name the demo
  (`TakSituationalDemoInstances`, `TakSituationalDemoReports`), so a later edit
  can see what belongs to whom. Trusting the whole namespace, the way
  `kanopy-staging-cicd-irsa` does, would let any demo in it stop these instances.
- New instances must carry the `mongodb-owner` and `mongodb-env` tags. An SCP
  (`DenyInvalidOwnerTagOnEC2`, `DenyInvalidEnvTagOnEC2`) denies `ec2:RunInstances`
  without them. ALPHA's original instance predates that rule; its replacement
  and BRAVO both carry the tags.
- The instances carry their own role, `tak-situational-demo-instances`, which is
  unrelated to the pod role above. It is assumable only by `ec2.amazonaws.com`
  and its only permission is `route53:ChangeResourceRecordSets` on the
  `mongodb-industry-solutions.com` zone, so a device can update its own DNS
  record when it boots. It was renamed from
  `ist-tak-situational-demo-genymotion-role` to match the
  `tak-situational-demo-*` convention. IAM roles cannot be renamed, so it was
  recreated and both instances reassociated.

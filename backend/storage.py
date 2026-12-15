"""Object storage for generated mission reports.

One client, two backends, chosen entirely by configuration:

  local    — the in-cluster SeaweedFS S3 gateway, reached through an explicit
             endpoint with static credentials. Brought up by `make setup`.
  deployed — AWS S3, through the pod's IRSA role. No endpoint, no keys.

When nothing is configured the module reports itself disabled, and the report
endpoints answer 503. A missing store must disable the feature, not startup.
"""

import os

_BUCKET = os.environ.get("REPORT_S3_BUCKET", "").strip()
_PREFIX = os.environ.get("REPORT_S3_PREFIX", "").strip().strip("/")
_REGION = os.environ.get("REPORT_S3_REGION", "").strip() or "us-east-1"
_ENDPOINT = os.environ.get("REPORT_S3_ENDPOINT", "").strip()
_ACCESS_KEY = os.environ.get("REPORT_S3_ACCESS_KEY", "").strip()
_SECRET_KEY = os.environ.get("REPORT_S3_SECRET_KEY", "").strip()


def enabled() -> bool:
    """Whether a store is configured. The frontend hides the button when not."""
    return bool(_BUCKET)


def local() -> bool:
    """Whether the store is the local gateway rather than AWS S3.

    The local gateway is the only backend reached through an explicit endpoint,
    and the only one whose bucket has to be created on demand.
    """
    return bool(_ENDPOINT)


def _client():
    """A boto3 S3 client for whichever backend is configured.

    Imported lazily: a deployment with no report store never loads boto3, so a
    missing dependency can only disable this feature.
    """
    import boto3
    from botocore.config import Config

    kwargs: dict = {
        "region_name": _REGION,
        "config": Config(s3={"addressing_style": "path" if _ENDPOINT else "auto"}),
    }
    if _ENDPOINT:
        kwargs["endpoint_url"] = _ENDPOINT
    # Keys only for the local gateway. The deployed path leaves them unset and
    # boto3 uses the pod's role.
    if _ACCESS_KEY and _SECRET_KEY:
        kwargs["aws_access_key_id"] = _ACCESS_KEY
        kwargs["aws_secret_access_key"] = _SECRET_KEY
    return boto3.client("s3", **kwargs)


def _key(key: str) -> str:
    """Apply the configured prefix, so reports land under their own path in a
    shared bucket and at the root of a dedicated local one."""
    return f"{_PREFIX}/{key}" if _PREFIX else key


def put(key: str, data: bytes, content_type: str) -> None:
    _client().put_object(
        Bucket=_BUCKET, Key=_key(key), Body=data, ContentType=content_type
    )


def get(key: str, *, missing_if_denied: bool = False) -> bytes | None:
    """The object's bytes, or None when it has not been stored.

    A missing key is not always reported as one. With no s3:ListBucket on the
    bucket, which the deployed role deliberately lacks, S3 answers GetObject for
    an absent key with AccessDenied rather than NoSuchKey. That denial is only
    read as "missing" when the caller asks for it, and only a caller that knows
    the object was never stored can ask: the same denial also means the role
    lost GetObject, and swallowing it would hide that.
    """
    from botocore.exceptions import ClientError

    try:
        resp = _client().get_object(Bucket=_BUCKET, Key=_key(key))
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "")
        if code in ("404", "NoSuchKey", "NotFound"):
            return None
        if code == "AccessDenied" and missing_if_denied:
            return None
        raise
    return resp["Body"].read()


def delete(key: str) -> None:
    """Remove an object. Missing is not an error — the report may never have been
    generated."""
    _client().delete_object(Bucket=_BUCKET, Key=_key(key))


def ensure_bucket() -> None:
    """Create the bucket if it does not exist.

    Only the local gateway needs this — its bucket is created on demand. The
    deployed bucket is provisioned ahead of time, and the pod's role cannot
    inspect it: head_bucket needs s3:ListBucket on the whole bucket, which that
    role deliberately does not have. Calling it there fails the request rather
    than being denied quietly, so the caller must skip this on the deployed path.
    """
    from botocore.exceptions import ClientError

    client = _client()
    try:
        client.head_bucket(Bucket=_BUCKET)
        return
    except ClientError:
        pass
    try:
        client.create_bucket(Bucket=_BUCKET)
    except ClientError:
        # The deployed role cannot create buckets. Leave it; the bucket is
        # expected to exist already.
        return

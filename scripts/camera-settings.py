#!/usr/bin/env python3
"""Keep camera OSD clocks on server time and enforce optional image settings.

Reads the gitignored .env.host (CAMERAS, CAMERA_USER/PASSWORD, CAMERA_MIRROR,
CAMERA_ROTATE) and speaks the generic IPC CGI API used by common H.265
IP cameras:
  - /cgi/auth.cgi?act=auth      (RC4(MD5(user:pass), 'pwnsd') challenge)
  - /cgi/network.cgi?get|set=time
  - /cgi/media.cgi?get|set=video  (mirror: 0=off 1=horizontal 2=vertical 3=both;
                                   rotate: 0=0° 1=90° 2=180° 3=270°)

Run periodically via the systemd user timer installed by scripts/install.sh.
Unreachable cameras are reported without failing the run.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import re
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUTH_KEY = "pwnsd"  # fixed key used by the camera web UI's RC4Hex()
TIMEOUT = 4
DRIFT_TOLERANCE_S = 5


def load_env(path: Path) -> dict[str, str]:
    env: dict[str, str] = {}
    for raw in path.read_text().splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        env[key.strip()] = value.strip().strip("\"'")
    return env


def parse_pairs(spec: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for item in spec.split(","):
        item = item.strip()
        if not item:
            continue
        if "=" not in item:
            raise ValueError(f"invalid entry {item!r}; expected key=value")
        key, value = item.split("=", 1)
        out[key.strip()] = value.strip()
    return out


def rc4_hex(data: bytes, key: str) -> str:
    s = list(range(256))
    j = 0
    for i in range(256):
        j = (j + s[i] + ord(key[i % len(key)])) % 256
        s[i], s[j] = s[j], s[i]
    a = j = 0
    out = []
    for b in data:
        a = (a + 1) % 256
        j = (j + s[a]) % 256
        s[a], s[j] = s[j], s[a]
        out.append(f"{b ^ s[(s[a] + s[j]) % 256]:02x}")
    return "".join(out)


def attr(xml: str, tag: str, name: str) -> str | None:
    match = re.search(rf"<{tag}\b[^>]*\b{name}='([^']*)'", xml)
    return match.group(1) if match else None


def fetch(url: str) -> str:
    with urllib.request.urlopen(url, timeout=TIMEOUT) as r:
        return r.read().decode(errors="replace")


def cgi(base: str, endpoint: str, data: str | None, authid: str) -> str:
    params = []
    if data is not None:
        params.append("data=" + urllib.parse.quote(data))
    params.append("auth=" + authid)
    return fetch(f"{base}{endpoint}&{'&'.join(params)}")


def apply_camera(
    key: str,
    host: str,
    user: str,
    password: str,
    mirror: str | None,
    rotate: str | None,
) -> str:
    base = f"http://{host}/cgi"
    digest = hashlib.md5(f"{user}:{password}".encode()).hexdigest().encode()
    auth_xml = (
        "<?xml version='1.0'?><root><mode>1</mode><encrypt>"
        + rc4_hex(digest, AUTH_KEY)
        + "</encrypt></root>"
    )
    auth_resp = fetch(
        f"{base}/auth.cgi?act=auth&data={urllib.parse.quote(auth_xml)}&auth=123456"
    )
    match = re.search(r"<authid>([^<]+)</authid>", auth_resp)
    authid = match.group(1) if match else None
    if not authid:
        return f"{key} ({host}): auth failed"

    changes = []
    now = datetime.datetime.now()
    time_xml = fetch(f"{base}/network.cgi?get=time&auth={authid}")
    year = int(attr(time_xml, "time", "year") or 1970)
    month = int(attr(time_xml, "time", "month") or 1)
    day = int(attr(time_xml, "time", "day") or 1)
    hour = int(attr(time_xml, "time", "hour") or 0)
    minute = int(attr(time_xml, "time", "minute") or 0)
    second = int(attr(time_xml, "time", "second") or 0)
    try:
        cam_time = datetime.datetime(year, month, day, hour, minute, second)
    except ValueError:
        cam_time = datetime.datetime(1970, 1, 1)
    if abs((now - cam_time).total_seconds()) > DRIFT_TOLERANCE_S:
        set_time_xml = (
            "<?xml version='1.0'?><root><time "
            f"year='{now.year}' month='{now.month}' day='{now.day}' "
            f"hour='{now.hour}' minute='{now.minute}' second='{now.second}' /></root>"
        )
        cgi(base, "/network.cgi?check=time", set_time_xml, authid)
        cgi(base, "/network.cgi?set=time", set_time_xml, authid)
        changes.append("time synced")

    if mirror is not None or rotate is not None:
        video_xml = fetch(f"{base}/media.cgi?get=video&auth={authid}")
        video_attrs = []
        if mirror is not None and attr(video_xml, "video", "mirror") != str(mirror):
            video_attrs.append(f"mirror='{mirror}'")
        if rotate is not None and attr(video_xml, "video", "rotate") != str(rotate):
            video_attrs.append(f"rotate='{rotate}'")
        if video_attrs:
            body = (
                "<?xml version='1.0'?><root><video ch='0' "
                + " ".join(video_attrs)
                + "></video></root>"
            )
            cgi(base, "/media.cgi?set=video", body, authid)
            changes.append(" ".join(video_attrs))

    return f"{key} ({host}): " + (", ".join(changes) if changes else "ok")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", default=str(ROOT / ".env.host"))
    args = parser.parse_args()
    env_file = Path(args.env_file)
    if not env_file.exists():
        raise SystemExit(f"missing {env_file}")
    env = load_env(env_file)
    cameras = parse_pairs(env.get("CAMERAS", ""))
    mirrors = parse_pairs(env.get("CAMERA_MIRROR", ""))
    rotates = parse_pairs(env.get("CAMERA_ROTATE", ""))
    user = env.get("CAMERA_USER", "admin")
    password = env.get("CAMERA_PASSWORD", "")

    for key, host in cameras.items():
        try:
            print(apply_camera(key, host, user, password, mirrors.get(key), rotates.get(key)))
        except Exception as exc:
            print(f"{key} ({host}): offline/error ({type(exc).__name__})")


if __name__ == "__main__":
    main()

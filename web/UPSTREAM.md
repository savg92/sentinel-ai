# Forked Frigate web UI

This directory is Frigate's `web/` directory, vendored at **v0.18.2** via
`git subtree`. It is a fork, not a copy: keep it mergeable.

- Upstream: https://github.com/blakeblackshear/frigate (MIT, see `LICENSE`)
- Source commit: `v0.18.2` → subtree branch `frigate-web-v0.18.2`
- We fork **only** `web/`. The Frigate image itself stays upstream and is
  pinned by digest in `docker-compose.yml`.

## Serving

`docker-compose.web-fork.yml` runs the built SPA in nginx at
`http://127.0.0.1:3000` and proxies every backend path to
`https://frigate:8971`.

**Never proxy to `frigate:5000`.** That is Frigate's internal,
*unauthenticated* port. 8971 is the authenticated port intended for reverse
proxies. Pointing at 5000 silently grants anonymous admin (verified: an
unauthenticated `POST /api/restart` returns 200).

Same origin is deliberate: the SPA and its API share one host, so Frigate's
session cookie and `auth_request` keep working unchanged.

```sh
export FRIGATE_MQTT_PASSWORD="$(cat secrets/frigate_mqtt_password.txt)"
docker compose -f docker-compose.yml -f docker-compose.web-fork.yml up -d --build web-fork
```

## Pulling a new Frigate release

```sh
git fetch --no-tags frigate-upstream refs/tags/v0.19.0:refs/tags/v0.19.0
git subtree split --prefix=web v0.19.0 -b frigate-web-v0.19.0
git subtree merge --prefix=web frigate-web-v0.19.0
```

Then bump the Frigate image digest in `docker-compose.yml` to match. The SPA
and backend should always be the same version.

## Keeping merges cheap

Local deviations must stay small and concentrated:

- **Theme**: `tailwind.config.cjs` + CSS variables (colors, radius, type).
- **Shell**: `src/components/navigation/`, `src/components/Wrapper.tsx`,
  `src/components/Statusbar.tsx`, `src/components/Logo.tsx`.
- **Frigate+ removal**: `src/components/overlay/dialog/FrigatePlusDialog.tsx`,
  `src/views/settings/FrigatePlusSettingsView.tsx`,
  `src/views/settings/components/FrigatePlusCurrentModelSummary.tsx`,
  `src/components/icons/FrigatePlusIcon.tsx`, plus references in
  `src/pages/Settings.tsx` and the submit-to-plus buttons.

Do **not** reformat upstream files or restyle individual components: every
touched file is a permanent conflict on the next merge.

## Files that are ours, not upstream

`Dockerfile`, `nginx.conf`, `.dockerignore`, `LICENSE` (copied from upstream
root), `UPSTREAM.md`. A subtree merge will not touch these.

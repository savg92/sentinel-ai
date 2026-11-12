# Forked Frigate web UI

This directory is Frigate's `web/` directory, vendored at **v0.18.2** via
`git subtree`. It is a fork, not a copy: keep it mergeable.

- Upstream: https://github.com/blakeblackshear/frigate (MIT, see `LICENSE`)
- Source commit: `v0.18.2` → subtree branch `frigate-web-v0.18.2`
- We fork **only** `web/`. The Frigate image itself stays upstream and is
  pinned by digest in `docker-compose.yml`.

## Serving

The `frontend` service in `docker-compose.yml` builds this directory and
serves it from nginx. The same image can be run beside the stack for local
work via `docker-compose.web-fork.yml` (`http://127.0.0.1:3000`).

nginx owns the origin and fans out:

| Path | Upstream |
| --- | --- |
| `/api/v1/`, `/sentinel-api/`, `/socket.io/` | Sentinel backend (`backend:3000`) |
| `/api/`, `/ws`, `/live/`, `/vod/`, `/clips/`, `/recordings/`, `/exports/` | Frigate (`https://frigate:8971`) |
| everything else | the SPA (`index.html`) |

**Never proxy to `frigate:5000`.** That is Frigate's internal,
*unauthenticated* port. 8971 is the authenticated port intended for reverse
proxies. Pointing at 5000 silently grants anonymous admin (verified: an
unauthenticated `POST /api/restart` returns 200).

Same origin is deliberate: the SPA and its API share one host, so Frigate's
session cookie and `auth_request` keep working unchanged.

```sh
export FRIGATE_MQTT_PASSWORD="$(cat secrets/frigate_mqtt_password.txt)"
docker compose -f docker-compose.yml up -d --build frontend
```

## Sentinel AI integration

Sentinel is a second app inside the same SPA build, mounted at `/sentinel/*`.
`src/App.tsx` branches on the path before any Frigate provider mounts:

- `/sentinel/*` → `src/sentinel/SentinelApp.tsx` (React Router, its own auth,
  React Query, socket.io client, and layout).
- everything else → the upstream Frigate app.

Rules that keep this cheap to merge:

- Sentinel code lives **only** under `src/sentinel/`. It is not upstream and
  a subtree merge will never touch it.
- Frigate files touched by the integration are a short, fixed list:
  `src/App.tsx` (path dispatch), `src/hooks/use-navigation.ts` +
  `src/components/navigation/NavItem.tsx` + `src/types/navigation.ts`
  (external `/sentinel` sidebar entry), `public/locales/en/common.json`
  (`menu.sentinel`), `src/pages/Settings.tsx` (Frigate+ tab removed), and the
  theme files below.
- Section switches are full page loads (the sidebar link is a real anchor),
  because the dispatch happens once at boot. This keeps the two routers from
  having to know about each other.
- Auth is **not** unified: Frigate has its own login/cookie and Sentinel has
  its own JWT. `/sentinel/*` therefore asks for the Sentinel login even when
  Frigate is already signed in. Unifying them is future work.
- Build-time API base: `VITE_API_URL=/sentinel-api` (set in the Dockerfile),
  proxied by nginx to `backend:3000/api/v1/`.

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

- **Theme**: `themes/theme-default.css` (palette + `--radius`) and a
  `borderRadius` block in `tailwind.config.cjs`.
- **Shell**: `src/components/navigation/`, `src/components/Wrapper.tsx`,
  `src/components/Statusbar.tsx`, `src/components/Logo.tsx`.
- **Sentinel**: `src/sentinel/` (entirely ours).
- **Frigate+ removal**: the Settings tab was removed from
  `src/pages/Settings.tsx`. The `plus.enabled` config flag already gates the
  remaining submit-to-plus buttons, so the upstream components are untouched.

Do **not** reformat upstream files or restyle individual components: every
touched file is a permanent conflict on the next merge.

## Files that are ours, not upstream

`Dockerfile`, `nginx.conf`, `.dockerignore`, `LICENSE` (copied from upstream
root), `UPSTREAM.md`, and `src/sentinel/`. A subtree merge will not touch
these.

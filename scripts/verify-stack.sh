#!/usr/bin/env bash
# Full host-verifiable gate for Sentinel AI (see docs/10-roadmap.md status lines).
# Runs every suite that executes without cameras, a Docker host, or cloud:
# typechecks, unit/integration tests, locale gates, and the production build.
# Hardware-in-the-loop validation (live cameras, GPU/TPU tiers) is an
# operator runbook step at deployment, not part of this gate.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

section() { echo "=== $1 ==="; }

section "backend typecheck + tests"
(cd "$ROOT/backend" && bunx tsc -p tsconfig.json --noEmit && bun run test:ci)

section "cli tests"
(cd "$ROOT" && bun test cli/src/)

section "frontend typecheck + locale gates + build"
(cd "$ROOT/frontend" && bunx tsc --noEmit -p tsconfig.json && bun test src/lib/locales/ && bun run build)

section "home-assistant integration tests"
(cd "$ROOT/integrations/home-assistant" && (uv run pytest tests/ -q || python3 -m pytest tests/ -q))

section "ai-service tests"
"$ROOT/ai-service/.venv/bin/pytest" "$ROOT/ai-service/tests" -q

section "shell + broker config sanity"
bash -n "$ROOT/scripts/generate-secrets.sh"
bash -n "$ROOT/scripts/mqtt-add-site-user.sh"
bash -n "$ROOT/scripts/verify-stack.sh"
grep -q "^acl_file" "$ROOT/config/mosquitto/mosquitto.conf"
grep -q "^allow_anonymous false" "$ROOT/config/mosquitto/mosquitto.conf"
grep -q "pattern read sentinel/%u/#" "$ROOT/config/mosquitto/acl.conf"

echo "ALL GREEN"

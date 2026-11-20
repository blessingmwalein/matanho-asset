#!/usr/bin/env bash
# Build and (re)start Matanho Nexus on a small Linux server, for example a 512 MB DigitalOcean droplet.
#
#   cd /www/wwwroot/matanho-asset && git pull && bash scripts/vps-build.sh
#
# What it does: makes sure there is enough memory (adds a 2 GB swap file if RAM + swap is below ~2.5 GB), raises Node's heap
# limit for the build, builds shared + API + web, copies the Next.js static files next to the standalone server, applies
# database migrations, then starts both apps under pm2 (API on 4000, web on 3000, both bound for a reverse proxy).
# It is safe to run again for every update. Run it as root (or with sudo). Requires apps/api/.env to exist.
set -euo pipefail
cd "$(dirname "$0")/.."

API_PORT="${API_PORT:-4000}"
WEB_PORT="${WEB_PORT:-3000}"

say() { printf '\n==> %s\n' "$*"; }

[ -f apps/api/.env ] || { echo "Missing apps/api/.env (see .env.example). Create it first."; exit 1; }
[ -f apps/web/.env.local ] || echo "NOTE: apps/web/.env.local is missing. NEXT_PUBLIC_* values are baked in at build time (see docs/DEPLOY_VPS.md)."

# ── memory ──────────────────────────────────────────────────────────────────
mem_mb=$(awk '/^MemTotal/ {print int($2/1024)}' /proc/meminfo)
swap_mb=$(awk '/^SwapTotal/ {print int($2/1024)}' /proc/meminfo)
say "Memory: ${mem_mb} MB RAM, ${swap_mb} MB swap"
if [ $((mem_mb + swap_mb)) -lt 2500 ]; then
  if [ -e /swapfile ]; then
    swapon /swapfile 2>/dev/null || true
  else
    free_mb=$(df -Pm / | awk 'NR==2 {print $4}')
    if [ "$free_mb" -lt 5000 ]; then
      echo "Only ${free_mb} MB of disk is free; a 2 GB swap file needs headroom. Free some space or resize the droplet, then run again."
      exit 1
    fi
    say "Creating a 2 GB swap file (the build needs more than 512 MB)"
    fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
    swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
  free -h | sed -n 1,3p
fi

# ── stop the running apps so the build gets the RAM ─────────────────────────
if command -v pm2 >/dev/null 2>&1; then
  say "Stopping the running apps for the build (a short outage on updates)"
  pm2 stop nexus-api nexus-web >/dev/null 2>&1 || true
fi

# ── build ───────────────────────────────────────────────────────────────────
export NODE_OPTIONS="--max-old-space-size=1792"
export NEXT_TELEMETRY_DISABLED=1

say "Installing dependencies if needed"
[ -d node_modules ] || npm ci --no-audit --no-fund

say "Building shared package"
npm run build:shared

say "Building API (prisma generate + nest build)"
npm run build -w @nexus/api

say "Building web (this is the slow step on a small server; several minutes is normal)"
npm run build -w @nexus/web

say "Copying Next.js static files next to the standalone server"
WEB=apps/web
OUT="$WEB/.next/standalone/apps/web"
[ -f "$OUT/server.js" ] || { echo "Standalone server not found at $OUT/server.js. Did the web build finish?"; exit 1; }
mkdir -p "$OUT/.next"
rm -rf "$OUT/.next/static" && cp -r "$WEB/.next/static" "$OUT/.next/static"
if [ -d "$WEB/public" ]; then rm -rf "$OUT/public" && cp -r "$WEB/public" "$OUT/public"; fi

# ── database ────────────────────────────────────────────────────────────────
say "Applying database migrations and syncing role permissions (both are safe to repeat)"
( cd apps/api && npx prisma migrate deploy && node dist/seed/sync-roles.js )

# ── run ─────────────────────────────────────────────────────────────────────
command -v pm2 >/dev/null 2>&1 || { say "Installing pm2"; npm install -g pm2; }
# the API and web use less than these caps in normal use; pm2 restarts a process that leaks past them
say "Starting the API on port ${API_PORT}"
pm2 delete nexus-api >/dev/null 2>&1 || true
( cd apps/api && NODE_ENV=production PORT="$API_PORT" NODE_OPTIONS="--max-old-space-size=256" \
    pm2 start dist/main.js --name nexus-api --max-memory-restart 330M )

say "Starting the web app on port ${WEB_PORT}"
pm2 delete nexus-web >/dev/null 2>&1 || true
( cd "$OUT" && NODE_ENV=production PORT="$WEB_PORT" HOSTNAME=127.0.0.1 API_URL="${API_URL:-http://127.0.0.1:${API_PORT}}" NODE_OPTIONS="--max-old-space-size=224" \
    pm2 start server.js --name nexus-web --max-memory-restart 280M )

pm2 save >/dev/null
say "Done"
pm2 status
cat <<EOF

Next: point your reverse proxy (nginx / aaPanel) at http://127.0.0.1:${WEB_PORT} (see docs/DEPLOY_VPS.md).
Check:  curl -s http://127.0.0.1:${API_PORT}/health   and   curl -sI http://127.0.0.1:${WEB_PORT}/login
Logs:   pm2 logs nexus-api --lines 50      pm2 logs nexus-web --lines 50
Boot:   run 'pm2 startup' once and follow its instruction so the apps restart after a reboot.
EOF

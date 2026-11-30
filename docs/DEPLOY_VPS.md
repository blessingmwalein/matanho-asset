# Deploy on your own server (VPS)

Written for a small Ubuntu server such as a DigitalOcean droplet (the one in use: 1 vCPU, **512 MB RAM**, 10 GB disk, repo in `/www/wwwroot/matanho-asset`, aaPanel or plain nginx in front). The database stays on **Neon** (nothing to install for it).

## 0. Know the limits of 512 MB
- **Building** needs far more than 512 MB: `nest build` died with `JavaScript heap out of memory`, and `next build` needs about 1 to 1.5 GB. `scripts/vps-build.sh` handles this by adding a **2 GB swap file** and raising Node's heap for the build. It works, but the web build takes several minutes.
- **Running** both apps takes roughly 350 to 450 MB, so with a panel and nginx on the same box it will lean on swap and feel slow. It is fine for a demo; for anything people rely on, use a **1 GB droplet** (about 6 USD a month). DigitalOcean's "CPU and RAM only" resize is reversible, so you can even resize up for the build and back down after.
- Your disk is 10 GB: `node_modules`, the builds and a 2 GB swap file use roughly 5 GB. Check `df -h /` first.
- Create the droplet in a region near your **Neon** project (Neon shows its region). Each page makes many database queries; cross-region latency multiplies.

## 1. One-time setup
```bash
cd /www/wwwroot/matanho-asset
git pull                      # the repo must contain scripts/vps-build.sh
node -v                       # Node 20 or 22
```

**API settings:** `apps/api/.env` (never commit it; you already have one, check it has these):
```
DATABASE_URL="postgresql://…-pooler…neon.tech/neondb?sslmode=require"   # pooled string from Neon
DIRECT_URL="postgresql://…neon.tech/neondb?sslmode=require"             # direct string (no -pooler)
JWT_SECRET="<long random string: openssl rand -base64 48>"
NODE_ENV=production
CORS_ORIGIN="https://YOUR_DOMAIN"        # the exact public address of the web app (http://SERVER_IP:... only for a test)
STORAGE_DRIVER=db                        # documents stored in the database
SCHEDULER_ENABLED=true                   # report scheduler; only ONE running API should have this true
```
Leave `SEED_*` unset or false: the shared Neon database already has the schema and the demo data.

**Demo switch (API):** the sign-in page lists one-click demo accounts only while the API says it is in *demo mode*: `NODE_ENV` is not `production`, **or** `DEMO_LOGINS=true`. On a server with `NODE_ENV=production` leave `DEMO_LOGINS` unset (or `false`) unless this box is a demo. Set `DEMO_PASSWORD` to your own value when you do turn it on. Optional: `STRICT_PRODUCTION=true` makes the API refuse to start while `curl http://127.0.0.1:4000/health` would list any entry under `warnings` (short `JWT_SECRET`, demo seeding enabled, `COOKIE_SECURE=false`, wildcard `CORS_ORIGIN`).

**Web settings:** `apps/web/.env.local`:
```
API_URL=http://127.0.0.1:4000
```
There are no demo flags on the web app any more (and no demo password in its bundle): demo logins are decided by the API (`DEMO_LOGINS`, above).

## 2. Build and start (one command)
```bash
bash scripts/vps-build.sh
```
It adds swap if needed, builds shared + API + web, applies migrations (`prisma migrate deploy`, a no-op when up to date) and role permissions, then starts `nexus-api` (port 4000) and `nexus-web` (port 3000, local only) under pm2. Run `pm2 startup` once and follow what it prints so both restart after a reboot.

Check on the server:
```bash
curl -s http://127.0.0.1:4000/health
curl -sI http://127.0.0.1:3000/login
pm2 status && pm2 logs nexus-api --lines 30
```

If you prefer to do the steps by hand (for example to rebuild only the API):
```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
export NODE_OPTIONS="--max-old-space-size=1792"
npm run build:shared && npm run build -w @nexus/api && npm run build -w @nexus/web
```

## 3. Put a domain and HTTPS in front
The browser only talks to the **web app** (port 3000); it forwards `/api/*` to the API internally, so the API port does not need to be public.

**aaPanel:** Website → Add site (your domain) → Reverse proxy → target `http://127.0.0.1:3000` → SSL → Let's Encrypt.
**Plain nginx:**
```nginx
server {
  listen 80;
  server_name YOUR_DOMAIN;
  client_max_body_size 20m;                       # document uploads are up to 15 MB
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 120s;
  }
}
```
then `certbot --nginx -d YOUR_DOMAIN` for HTTPS.

**HTTPS matters:** the sign-in cookie is marked `secure` in production, so on plain `http://` the browser drops it and you are sent back to the login page. Use a domain with SSL. Only to try the app over `http://SERVER_IP:3000` for a few minutes, start the web with `COOKIE_SECURE=false` (`pm2 delete nexus-web`, then run the start command in the script with that variable added) and remove it afterwards.

**Firewall:** allow 22, 80 and 443 only (aaPanel → Security, or `ufw allow 22,80,443/tcp && ufw enable`). The API listens on all interfaces, so do **not** open 4000 or 3000 to the internet.

## 4. Updating later
```bash
cd /www/wwwroot/matanho-asset && git pull && bash scripts/vps-build.sh
```
New database migrations apply automatically. If a release adds new seed modules, seed just those once (idempotent, never wipes): `cd apps/api && node dist/seed/index.js --only=<name>`.

## 5. Troubleshooting
| Symptom | Fix |
|---|---|
| `JavaScript heap out of memory` during a build | Swap is not active (`free -h` shows 0 swap) or the heap flag is missing. Run the script, or the three manual commands above |
| Process killed with no message (`Killed`) | The kernel ran out of memory: add swap, stop other services, or resize the droplet up for the build |
| Build runs for 10+ minutes | Normal for `next build` with swap on 1 vCPU; wait, do not interrupt |
| Login returns to the login page | You are on `http://`: use HTTPS (section 3) |
| Login says the API is unreachable (502) | `pm2 logs nexus-api`: usually a wrong `DATABASE_URL`, or the API is still starting; `API_URL` must be `http://127.0.0.1:4000` |
| Browser shows a CORS error | `CORS_ORIGIN` in `apps/api/.env` must equal the address in the browser exactly (scheme, host, no trailing slash); `pm2 restart nexus-api --update-env` |
| Pages feel slow | Server far from Neon, or swapping: check `free -h`, consider the 1 GB size and a closer region |
| `P1001 can't reach database` | Neon string wrong or missing `?sslmode=require`; Neon may be waking from idle: retry |
| After a reboot nothing is running | Run `pm2 startup` once, follow its output, then `pm2 save` |

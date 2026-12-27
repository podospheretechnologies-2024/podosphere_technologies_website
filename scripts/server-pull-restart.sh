#!/usr/bin/env bash
# Deploy without building on the 2GB host:
# 1) git pull (includes laptop `pnpm build:deploy` → deploy/standalone/.next)
# 2) run the database migrations; if one fails, stop here and leave the old version running
# 3) copy that .next into repo root
# 4) pm2 next start (uses Linux node_modules — avoids Windows standalone crash / 502)
set -euo pipefail

cd /var/www/podo-social

old=$(git rev-parse HEAD)

echo "==> git pull"
git pull --ff-only

echo "==> pnpm install (no build)"
pnpm install --frozen-lockfile

echo "==> db migrate"
if ! pnpm db:deploy; then
  # Nothing was restarted yet. The worker runs from these files, so they go back too: a restart by
  # pm2 must not start new code on the old database.
  echo "==> migration failed, putting the files of ${old:0:7} back"
  git reset --keep "$old" && pnpm install --frozen-lockfile && pnpm db:generate ||
    echo "ERROR: could not put the old files back. Do not restart pm2 before this is fixed."
  echo "ERROR: the database migration failed, see above. DEPLOY STOPPED, the old version is still running."
  echo "       Check it with: pnpm exec prisma migrate status"
  exit 1
fi

echo "==> sync .next from packed standalone"
if [[ ! -f deploy/standalone/.next/BUILD_ID ]]; then
  echo "ERROR: missing deploy/standalone/.next — run build:deploy on a laptop and push main."
  exit 1
fi
rm -rf .next
mkdir -p .next
cp -a deploy/standalone/.next/. .next/
echo "BUILD_ID=$(cat .next/BUILD_ID)"

echo "==> shim Turbopack hashed externals (prisma, sharp, …)"
node scripts/link-turbopack-externals-shim.mjs

echo "==> restart pm2"
pm2 delete podo-social-web 2>/dev/null || true
pm2 delete podo-social-worker 2>/dev/null || true
pm2 start ecosystem.config.cjs
pm2 save

echo "==> verify :3100"
sleep 2
curl -s -o /dev/null -w "health=%{http_code}\n" http://127.0.0.1:3100/api/health || true
pm2 show podo-social-web | sed -n '1,35p'
pm2 logs podo-social-web --lines 15 --nostream

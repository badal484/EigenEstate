#!/usr/bin/env bash
# Deploys the committed code (HEAD) to the one-server production. Run from the repository root:
#
#   EIGEN_SERVER=root@<server> infra/vultr/deploy.sh                 # api worker voice-agent web
#   EIGEN_SERVER=root@<server> infra/vultr/deploy.sh api worker      # only these services
#   EIGEN_SERVER=root@<server> infra/vultr/deploy.sh --migrate api   # database migrations first
#   EIGEN_SERVER=root@<server> infra/vultr/deploy.sh --site          # the marketing website only
#
# What it does, every time the same way:
#   1. refuses uncommitted or unpushed code (the server must always match a commit on GitHub)
#   2. copies the committed files (git archive) to /opt/eigen and writes /opt/eigen/VERSION
#   3. installs the compose file and the nightly backup timer from infra/vultr
#   4. builds the images with APP_RELEASE=<commit>, so /api/v1/health shows what is live
#   5. waits until no call is in progress (calls are never cut), then restarts the services
#   6. checks that /api/v1/health answers with the new commit
# The server's own secrets (.env.prod, Caddyfile) are never touched.
set -euo pipefail

SERVER=${EIGEN_SERVER:?set EIGEN_SERVER=root@<server address>}
PUBLIC_URL=${EIGEN_PUBLIC_URL:-https://eigenestate.com}
REMOTE=/opt/eigen
COMPOSE="docker compose -f $REMOTE/docker-compose.vultr.yml --env-file $REMOTE/.env.prod"
PATHS=(apps/api apps/worker apps/web apps/voice-agent packages prompts brand infra/vultr
  infra/postgres package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json .dockerignore)
OPEN_CALLS_SQL="select count(*) from calls where ended_at is null and started_at > now() - interval '30 min'"

migrate=false
site=false
services=()
for arg in "$@"; do
  case "$arg" in
    --migrate) migrate=true ;;
    --site) site=true ;;
    -*) echo "unknown option: $arg" >&2; exit 2 ;;
    *) services+=("$arg") ;;
  esac
done
if [ "$site" = false ] && [ ${#services[@]} -eq 0 ]; then services=(api worker voice-agent web); fi

cd "$(git rev-parse --show-toplevel)"
if [ -n "$(git status --porcelain -- "${PATHS[@]}" apps/site)" ]; then
  echo "Uncommitted changes in deployed folders: commit (and push) first." >&2
  git status --short -- "${PATHS[@]}" apps/site >&2
  exit 1
fi
git fetch -q origin
if [ -z "$(git branch -r --contains HEAD)" ]; then
  echo "HEAD is not pushed to GitHub yet: push first." >&2
  exit 1
fi
SHA=$(git rev-parse --short=12 HEAD)
echo "deploying $SHA ($(git log -1 --format=%s | cut -c1-80))"

wait_for_no_calls() {
  local n
  for _ in $(seq 1 60); do
    n=$(ssh "$SERVER" "$COMPOSE exec -T postgres psql -U postgres -d eigen_dev -tAc \"$OPEN_CALLS_SQL\"" | tr -d '[:space:]')
    [ "$n" = 0 ] && return 0
    echo "  $n call(s) in progress, waiting 30 s"
    sleep 30
  done
  echo "Calls kept running for 30 minutes: not restarting. Run again later." >&2
  exit 1
}

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

if [ "$site" = true ]; then
  echo "building the website"
  (cd apps/site && PUBLIC_APP_URL="$PUBLIC_URL/app" PUBLIC_API_URL="$PUBLIC_URL" pnpm build >/dev/null)
  COPYFILE_DISABLE=1 tar --no-xattrs -czf "$TMP/site.tgz" -C apps/site/dist .
  scp -q "$TMP/site.tgz" "$SERVER:/tmp/eigen-site.tgz"
  # Files are replaced inside the existing folder: the web server keeps serving the same folder,
  # so it needs no restart.
  ssh "$SERVER" "set -e; cd $REMOTE; mkdir -p /root/backups
    tar czf /root/backups/site-dist-before-$SHA.tgz site-dist
    rm -rf site-dist.new; mkdir site-dist.new; tar xzf /tmp/eigen-site.tgz -C site-dist.new
    find site-dist.new -name '._*' -delete
    rsync -a --delete site-dist.new/ site-dist/; rm -rf site-dist.new /tmp/eigen-site.tgz"
  curl -fsS -o /dev/null "$PUBLIC_URL/" && echo "website live"
fi

if [ ${#services[@]} -gt 0 ]; then
  git archive --format=tar.gz -o "$TMP/code.tgz" HEAD "${PATHS[@]}"
  scp -q "$TMP/code.tgz" "$SERVER:/tmp/eigen-code.tgz"
  ssh "$SERVER" "set -e; cd $REMOTE
    tar xzf /tmp/eigen-code.tgz && rm /tmp/eigen-code.tgz
    printf '%s %s\n' '$SHA' \"\$(date -u +%FT%TZ)\" > VERSION
    cp infra/vultr/docker-compose.vultr.yml docker-compose.vultr.yml
    mkdir -p /root/backups/status
    cp infra/vultr/eigen-backup.service infra/vultr/eigen-backup.timer /etc/systemd/system/
    systemctl daemon-reload && systemctl enable --now eigen-backup.timer >/dev/null 2>&1"
  echo "building ${services[*]}"
  ssh "$SERVER" "cd $REMOTE && APP_RELEASE=$SHA $COMPOSE build ${services[*]} 2>&1 | tail -3"
  wait_for_no_calls
  if [ "$migrate" = true ]; then
    echo "running database migrations"
    ssh "$SERVER" "cd $REMOTE && $COMPOSE run --rm --no-deps -T api sh -c 'cd packages/db && DATABASE_URL=\"\$MIGRATION_DATABASE_URL\" node_modules/.bin/prisma migrate deploy' 2>&1 | tail -3"
  fi
  ssh "$SERVER" "cd $REMOTE && APP_RELEASE=$SHA $COMPOSE up -d ${services[*]} 2>&1 | tail -3"
  if printf '%s\n' "${services[@]}" | grep -qx api; then
    for _ in $(seq 1 30); do
      if curl -fsS "$PUBLIC_URL/api/v1/health" 2>/dev/null | grep -q "\"version\":\"$SHA\""; then
        echo "live: $SHA"
        exit 0
      fi
      sleep 3
    done
    echo "The API did not report $SHA within 90 s: check 'docker compose logs api'." >&2
    exit 1
  fi
  echo "restarted: ${services[*]}"
fi

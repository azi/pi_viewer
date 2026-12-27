#!/bin/sh
# Post-deploy checks for the Phase 1 acceptance criteria.
# Run on the Docker host, in this directory, after `docker compose up -d`.
set -eu

svc=pi-viewer
echo "== container health"
docker compose ps "$svc"

echo "== source mounts must be read-only"
docker compose exec -T "$svc" sh -c '
  fail=0
  for d in /data/sessions /data/study; do
    if touch "$d/.pi-viewer-write-test" 2>/dev/null; then
      rm -f "$d/.pi-viewer-write-test"; echo "FAIL: $d is writable"; fail=1
    else
      echo "ok:   $d is read-only"
    fi
  done
  exit $fail'

echo "== sessions mount contains only Pi session folders"
docker compose exec -T "$svc" sh -c 'ls -1 /data/sessions | head -5; echo "($(ls -1 /data/sessions | wc -l) folders)"'

echo "== API reachable on localhost"
curl -fsS "http://127.0.0.1:${PI_VIEWER_PORT:-3456}/api/sessions" | head -c 300; echo

echo "== study documents indexed"
curl -fsS "http://127.0.0.1:${PI_VIEWER_PORT:-3456}/api/documents" | head -c 300; echo

echo "== foreign Host header is rejected (expect 403)"
curl -s -o /dev/null -w "%{http_code}\n" -H "Host: example.com" "http://127.0.0.1:${PI_VIEWER_PORT:-3456}/"

#!/usr/bin/env bash
# Runs the script on stdin in a fresh container holding a copy of HEAD, on a
# machine that also does other work: nothing of the host is mounted, no Docker
# socket, not privileged, limited. What the script puts in /out is copied to the
# folder given as the first argument.
set -euo pipefail
out=${1:-}
ci=$(cd "$(dirname "$0")/../ci" && pwd)
image="litcius-ci:$(sha256sum "$ci/Dockerfile" | cut -c1-12)-$(date +%Y%m)"

# One heavy job on the machine at a time, also with several runners.
exec 9>>/tmp/litcius-ci.lock
flock 9
# Left behind by a job that was killed.
docker ps -aq --filter label=litcius-ci | xargs -r docker rm -f

if ! docker image inspect "$image" >/dev/null 2>&1; then
  docker images litcius-ci --format '{{.Repository}}:{{.Tag}}' | xargs -r docker rmi -f
  free=$(df --output=avail -BG "$(docker info -f '{{.DockerRootDir}}')" | tail -1 | tr -dc 0-9)
  if [ "$free" -lt 25 ]; then echo "only ${free} GB free for Docker"; exit 1; fi
  docker build --pull --no-cache -t "$image" "$ci"
fi

name="litcius-ci-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
trap 'exit 130' INT TERM
# The machine also serves production: a full disk would stop its database. The
# cache is only downloads and build output.
room() { df --output=avail -BG "$(docker info -f '{{.DockerRootDir}}')" | tail -1 | tr -dc 0-9; }
if [ "$(room)" -lt 15 ]; then docker volume rm -f litcius-ci-cache >/dev/null || true; fi
if [ "$(room)" -lt 15 ]; then echo "only $(room) GB free for Docker"; exit 1; fi

# The other services come first for the CPU, and the job is the first to go when
# memory runs out.
cpus=$(($(nproc) / 2)); if [ "$cpus" -lt 3 ]; then cpus=3; fi
docker run -d --name "$name" --label litcius-ci --init \
  --cpus "$cpus" --env CARGO_BUILD_JOBS="$cpus" --memory 12g --memory-swap 12g \
  --cpu-shares 128 --oom-score-adj 800 --pids-limit 4096 --shm-size 1g \
  --mount type=volume,source=litcius-ci-cache,target=/cache \
  "$image" sleep 6h >/dev/null
git archive HEAD | docker exec -i "$name" tar -x
# A file, so that no command of the job can read the rest of it from stdin.
{
  cat <<'PRELUDE'
set -euo pipefail
# The caches are kept below 15 GB.
if [ "$(du -sm /cache | cut -f1)" -gt 15000 ]; then rm -rf /cache/*; fi
mkdir -p /cache/target && ln -s /cache/target target
rm -rf target/release/bundle
PRELUDE
  cat
} | docker exec -i "$name" sh -c 'cat > /tmp/job.sh'
status=0
docker exec "$name" bash /tmp/job.sh || status=$?
# A step of its own, so that the key is not in the environment of the build.
# `-e NAME` takes the value from this shell without showing it anywhere.
if [ "$status" -eq 0 ] && [ -n "${SIGN_UPDATES:-}" ]; then
  docker exec -e TAURI_SIGNING_PRIVATE_KEY -e TAURI_SIGNING_PRIVATE_KEY_PASSWORD "$name" \
    bash .github/scripts/sign-updates.sh /out || status=$?
fi
if [ -n "$out" ]; then
  mkdir -p "$out"
  docker cp "$name:/out/." "$out"
fi
exit "$status"

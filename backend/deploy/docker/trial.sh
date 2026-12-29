#!/usr/bin/env bash
# Run from the WSL distribution integrated with Docker Desktop.
set -euo pipefail
umask 077
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../../.." && pwd)
site="$HOME/.local/share/minimom-trial"
unset BIND_IP LAN_IP APP_IMAGE SITE_HOST SITE_PORT COMPOSE_FILE COMPOSE_PROJECT_NAME
mkdir -p "$site"/{backups,releases}
cd "$site"
exec 9>.lock
flock -n 9 || { echo 'Another release or backup is in progress.' >&2; exit 1; }
compose() {
    local files=(-f "$site/compose.yaml")
    if [[ -f "$site/compose.override.yaml" ]]; then
        files+=(-f "$site/compose.override.yaml")
    fi
    docker compose --project-name minimom-trial "${files[@]}" "$@"
}

build() {
    local temp version sha tag
    temp=$(mktemp -d "$site/releases/build-XXXXXXXX")
    trap 'if [[ $stage == "$site"/releases/build-???????? ]]; then rm -rf -- "$stage"; fi' EXIT
    stage=$temp
    mkdir "$temp/context"
    (
        cd "$root"
        backend/.venv/bin/python scripts/build-pilot.py --output "$temp/context/pilot.zip"
        cd backend
        UV_PROJECT_ENVIRONMENT="$temp/venv" uv sync --locked --no-dev --no-install-project \
            --link-mode copy --python "$root/backend/.venv/bin/python"
    )
    mv "$temp/venv/lib/python3.12/site-packages" "$temp/context/"
    chmod -R a+rX "$temp/context/site-packages"
    install -m 644 "$here"/{entrypoint.sh,Dockerfile} "$temp/context/"
    version=$(python3 -c 'import json,sys,zipfile; print(json.loads(zipfile.ZipFile(sys.argv[1]).read("pilot-release.json"))["version"])' "$temp/context/pilot.zip")
    sha=$(sha256sum "$temp/context/pilot.zip")
    tag="$version-${sha:0:12}"
    if docker image inspect "minimom-trial:$tag" >/dev/null 2>&1; then
        echo "Existing release: minimom-trial:$tag"
        exit 0
    fi
    docker build --network=none -t "minimom-trial:$tag" "$temp/context"
    if [[ -e releases/$tag.zip ]]; then
        cmp "releases/$tag.zip" "$temp/context/pilot.zip"
    else
        mv "$temp/context/pilot.zip" "releases/$tag.zip"
    fi
    sha256sum "releases/$tag.zip" > "releases/$tag.sha256"
    echo "Built minimom-trial:$tag. The running site was not changed."
}

backup() {
    local dump
    dump=$(mktemp --suffix=.part "backups/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX")
    compose exec -T db pg_dump -U minimom -d minimom -Fc --no-privileges \
        --exclude-table-data=public.login_sessions --exclude-table-data=public.login_tickets > "$dump"
    compose exec -T db pg_restore --list < "$dump" > /dev/null
    mv "$dump" "${dump%.part}.dump"
    sha256sum "${dump%.part}.dump" | tee "${dump%.part}.sha256"
    cp .env "${dump%.part}.env"
    # The LAN override can select a different external data volume after a cutover.
    if [[ -f compose.override.yaml ]]; then
        cp compose.override.yaml "${dump%.part}.override.yaml"
    fi
}

case "${1:-status}" in
    build) build ;;
    backup) backup ;;
    status)
        compose ps
        compose exec -T app sh /usr/local/bin/minimom-entrypoint preflight
        compose exec -T app sh /usr/local/bin/minimom-entrypoint verify
        ;;
    *) echo "Usage: bash $0 [build|backup|status]" >&2; exit 2 ;;
esac

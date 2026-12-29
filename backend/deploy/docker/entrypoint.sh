#!/bin/sh
set -eu
umask 077
# The password comes from a read-only secret and is never a CLI argument.
password=$(cat /run/secrets/app_password)
export MINIMOM_DATABASE_URL="postgresql+asyncpg://minimom:${password}@db:5432/minimom"
if [ "${1:-}" = serve ]; then
    exec python -m uvicorn minimom.app:create_app --factory --host 0.0.0.0 --port 8100 \
        --no-access-log --no-server-header --no-proxy-headers
fi
exec python -m minimom "$@"

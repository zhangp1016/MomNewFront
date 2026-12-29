#!/bin/sh
# Executed by the official postgres image only on the first boot of an empty volume.
(
    set -eu
    APP_PASSWORD=$(cat /run/secrets/app_password)
    export APP_PASSWORD
    psql -X -v ON_ERROR_STOP=1 --username postgres --dbname postgres <<'SQL'
\getenv password APP_PASSWORD
CREATE ROLE minimom LOGIN PASSWORD :'password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE minimom OWNER minimom;
REVOKE ALL ON DATABASE minimom FROM PUBLIC;
SQL
)

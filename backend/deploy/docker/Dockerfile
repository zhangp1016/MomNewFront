# The build context contains only the release archive and its locked runtime.
FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY site-packages/ /usr/local/lib/python3.12/site-packages/
WORKDIR /opt/minimom
COPY pilot.zip /tmp/pilot.zip
RUN python -m zipfile -e /tmp/pilot.zip . && rm /tmp/pilot.zip
COPY entrypoint.sh /usr/local/bin/minimom-entrypoint
WORKDIR /opt/minimom/backend
USER 10001:10001
RUN python -c "from minimom.app import create_app; from minimom.operations import verify_release; import asyncpg, pypdfium2; assert verify_release()"
ENTRYPOINT ["sh", "/usr/local/bin/minimom-entrypoint"]
CMD ["serve"]

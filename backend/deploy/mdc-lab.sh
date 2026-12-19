#!/usr/bin/env bash
# Local, opt-in lab. Nothing is registered for boot. Run with bash, from any directory.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root=$PWD
run=$root/.local/mdc
python=$root/.venv/bin/python
agent=${MINIMOM_AGENT_BIN:-"$root/.local/v0999/mtc/usr/bin/agent"}
agent_dir=$run/mtconnect
units=(minimom-factory-v0999 minimom-lab-agent minimom-mdc-simulator minimom-mdc-collector)
active() { systemctl --user is-active --quiet "$1.service"; }

case "${1:-status}" in
  status)
    for unit in "${units[@]}"; do
      printf '%s ' "$unit"
      systemctl --user is-active "$unit.service" || true
    done
    "$python" -m minimom.mdc status
    exit ;;
  stop)
    # Only stop these project services, in reverse startup order.
    for ((i=3; i>=0; i--)); do
      if active "${units[i]}"; then systemctl --user stop "${units[i]}.service"; fi
    done
    exit ;;
  start|hold) ;;
  *) echo "bash deploy/mdc-lab.sh {start|hold|status|stop}" >&2; exit 2 ;;
esac

[[ -x "$agent" && -x "$python" && -s ../dist-api/index.html ]] || {
  echo "请先构建 8100 页面并准备虚拟环境及 MTConnect Agent，参见采集说明。" >&2; exit 1;
}
"$python" -c 'import asyncua, defusedxml'
[[ -f "$run/sources.json" && -f "$run/credentials.json" ]] || {
  echo "请在 backend 目录先执行 .venv/bin/python -m minimom.mdc init" >&2; exit 1;
}
if ! active minimom-lab-agent; then
  # Preserve the installed device name (standalone SIM-02 or the training VMC-02).
  "$python" -m minimom.mdc agent-config --directory "$run"
fi
start_unit() {
  local unit=$1 directory=$2
  shift 2
  if ! active "$unit"; then
    systemd-run --user --collect --unit="$unit" --working-directory="$directory" \
      --property=Restart=on-failure --property=RestartSec=5 --property=UMask=0077 "$@"
  fi
}
if ! active minimom-factory-v0999 && ss -H -ltn 'sport = :8100' | grep -q .; then
  echo "8100 端口已被其他服务占用，未替换现有服务。" >&2; exit 1
fi
start_unit minimom-factory-v0999 "$root" "$python" -m minimom serve --port 8100 --web
start_unit minimom-lab-agent "$agent_dir" "$agent" run agent.cfg
start_unit minimom-mdc-simulator "$root" "$python" -m minimom.mdc simulate
if ! active minimom-mdc-collector; then
  for ((i=0; i<30; i++)); do
    if curl -fsS --max-time 2 http://127.0.0.1:8100/ >/dev/null 2>&1 && \
      curl -fsS --max-time 2 http://127.0.0.1:5062/probe >/dev/null 2>&1 && \
      ss -H -ltn 'sport = :4853' | grep -q .; then break; fi
    sleep 1
  done
  start_unit minimom-mdc-collector "$root" "$python" -m minimom.mdc collect --origin http://127.0.0.1:8100
fi
if [[ $1 == hold ]]; then
  # A foreground WSL client keeps the distribution alive between browser visits.
  while active minimom-factory-v0999 || active minimom-mdc-collector; do sleep 15; done
fi

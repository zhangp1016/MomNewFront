#!/usr/bin/env bash
# Local, opt-in lab. Nothing is registered for boot. Run with bash, from any directory.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root=$(pwd -P)
run=$root/.local/mdc
python=$root/.venv/bin/python
agent_dir=$run/mtconnect
die() { echo "$*" >&2; exit 1; }
profile=$root/.local/development-8200
requested=auto
if [[ ${1:-} == --dev ]]; then requested=dev; shift; fi

# A dev checkout must never fall back to controlling the demonstration services.
if [[ $requested == dev || -f "$profile" || $root == */MomNewFront-dev/backend ||
      $(git branch --show-current 2>/dev/null || true) == develop ]]; then
  port=8200 agent_port=5162 shdr_port=7972 opc_port=4953
  agent=$root/.local/bin/mtconnect-agent
  units=(minimom-8200-web minimom-8200-agent minimom-8200-simulator minimom-8200-collector)
else
  port=8100 agent_port=5062 shdr_port=7872 opc_port=4853
  agent=${MINIMOM_AGENT_BIN:-"$root/.local/v0999/mtc/usr/bin/agent"}
  units=(minimom-factory-v0999 minimom-lab-agent minimom-mdc-simulator minimom-mdc-collector)
fi
origin=http://127.0.0.1:$port
active() { systemctl --user is-active --quiet "$1.service"; }
listening() { [[ -n "$(ss -H -ltn "sport = :$1")" ]]; }
owns_unit() {
  local unit=$1 expected=$root actual
  if [[ $unit == "${units[1]}" ]]; then expected=$agent_dir; fi
  actual=$(systemctl --user show "$unit.service" --property=WorkingDirectory --value 2>/dev/null || true)
  [[ -z $actual || $actual == "$expected" ]] || die "$unit 属于其他工作目录，已停止操作。"
}
stop_unit() {
  if active "$1"; then systemctl --user stop "$1.service"; fi
}
start_unit() {
  local unit=$1 directory=$2
  shift 2
  if ! active "$unit"; then
    systemd-run --user --collect --unit="$unit" --working-directory="$directory" \
      --property=Restart=on-failure --property=RestartSec=5 --property=UMask=0077 "$@"
  fi
}
action=${1:-status}
case "$action" in
  init)
    [[ $port == 8200 ]] || die "仅支持初始化 8200 开发样板。"
    exec "$python" -m deploy.dev_lab init ;;
  status)
    for unit in "${units[@]}"; do
      printf '%s ' "$unit"
      systemctl --user is-active "$unit.service" || true
    done
    if [[ $port == 8200 && ! -f "$profile" ]]; then die "8200 尚未初始化。"; fi
    "$python" -m minimom.mdc status --directory "$run"
    exit ;;
  stop|start|hold|restart-web) ;;
  *) echo "bash deploy/mdc-lab.sh [--dev] {init|start|hold|status|stop|restart-web}" >&2; exit 2 ;;
esac
for unit in "${units[@]}"; do owns_unit "$unit"; done
if [[ $action == stop ]]; then
  for ((i=3; i>=0; i--)); do stop_unit "${units[i]}"; done
  exit
fi

web_env=()
if [[ $port == 8200 ]]; then
  [[ -f "$profile" && ! -L "$profile" ]] || die "8200 未初始化，请参阅 docs/8200开发与版本管理.md。"
  "$python" -m deploy.dev_lab
  web_env=(--setenv=MINIMOM_ENVIRONMENT=local --setenv=MINIMOM_PUBLIC_ORIGIN="$origin"
    --setenv=MINIMOM_DATABASE_URL="sqlite+aiosqlite:///$root/.local/minimom.sqlite3"
    --setenv=MINIMOM_EXPERIENCE_DIRECTORY="$root/.local/experience"
    --setenv=MINIMOM_MDC_DIRECTORY="$run" --setenv=MINIMOM_UI_BUILD="$(dirname "$root")/dist-api")
fi
[[ -x "$agent" && -x "$python" && -s ../dist-api/index.html ]] || die "请先构建 $port 页面并准备虚拟环境及 MTConnect Agent。"
"$python" -c 'import asyncua, defusedxml'
[[ -f "$run/sources.json" && -f "$run/credentials.json" ]] || die "请先在本工作目录准备独立的模拟采集配置。"
if ! active "${units[1]}"; then
  "$python" -m minimom.mdc agent-config --directory "$run"
fi
if [[ $action == restart-web ]]; then stop_unit "${units[0]}"; fi
if ! active "${units[0]}" && listening "$port"; then die "$port 端口已占用，未替换现有服务。"; fi
if ! active "${units[1]}" && listening "$agent_port"; then die "$agent_port 端口已占用。"; fi
if ! active "${units[2]}" && listening "$shdr_port"; then die "$shdr_port 端口已占用。"; fi
start_unit "${units[0]}" "$root" "${web_env[@]}" "$python" -m minimom serve --port "$port" --web
start_unit "${units[1]}" "$agent_dir" "$agent" run agent.cfg
start_unit "${units[2]}" "$root" "$python" -m minimom.mdc simulate --directory "$run" --shdr-port "$shdr_port"
for ((i=0; i<40; i++)); do
  if curl --noproxy '*' -fs --max-time 2 "$origin/health/ready" >/dev/null &&
     curl --noproxy '*' -fs --max-time 2 "http://127.0.0.1:$agent_port/probe" >/dev/null &&
     listening "$opc_port"; then break; fi
  sleep 1
done
(( i < 40 )) || die "$port 服务或模拟设备未就绪，请核对 status 和日志。"
start_unit "${units[3]}" "$root" "$python" -m minimom.mdc collect --directory "$run" --origin "$origin"
echo "MiniMOM $origin/"
if [[ $action == hold ]]; then
  while active "${units[0]}" || active "${units[3]}"; do sleep 15; done
fi

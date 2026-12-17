# MiniMOM 后端运行说明

适用于 V0.80.0。前端使用 Node.js 22，后端使用 Python 3.12 和 uv。以下命令从 WSL 项目根目录开始执行。使用真实业务数据请看第 2 节。首次试用请从空库开始，预览、浏览器本机演示和业务数据库互相隔离。

## 1　查看界面与联调样例

```bash
npm ci
npm run build:api
cd backend
uv sync --locked
uv run --locked python -m minimom preview --port 8101 --web
```

打开 [联调页面](http://localhost:8101/)，选择「进入联调样例」。订单列表中打开 SO-1216-01，点击「问助手」，问“这单还能发 5 件吗？”，应显示可交 4 件、还差 1 件。追问“MC-17 能接下一批吗？”，应提示采集数据过期。[详细走查](../docs/助手交互与验收.md)

- `preview` 只绑定本地回环地址，强制新建内存库，忽略常规库连接设置。示例业务日期固定为 2026-12-16。重启后原会话失效。此入口允许本机访问者领取相同权限的样例会话，不能用于生产部署。
- `--web` 只托管 `dist-api/index.html` 和 `dist-api/assets/`，会检查纯接口构建标记。更新前端后在项目根目录重跑 `npm run build:api`，刷新浏览器。普通演示与离线包不由后端托管。
- 在本工作区，若 `systemctl --user is-active minimom-front-preview.service` 显示 `active`，可直接打开已有预览，无需再启动。终端前台运行可用 Ctrl+C 退出。临时用户服务可用 `systemctl --user stop minimom-front-preview.service` 关闭。
- [存活检查](http://localhost:8101/health/live)、[基础库就绪](http://localhost:8101/health/ready)、[本地 OpenAPI](http://localhost:8101/openapi.json)。登录后可在同源浏览器核对 [当前身份](http://localhost:8101/api/v1/me) 与 [已接能力](http://localhost:8101/api/v1/capabilities)。基础库就绪仅表示框架可用，实际业务接入查看 `reads`。

## 2　启动常规服务

常规服务默认使用 `backend/.local/minimom.sqlite3`。首次启动前显式迁移。没有预置账号、默认口令或生产数据。以下示例仅用于自己的全新本地开发库，执行前确认没有设置指向其他数据库的 `MINIMOM_DATABASE_URL`。

```bash
npm ci
npm run build:api
cd backend
uv sync --locked
uv run --locked python -m minimom migrate
uv run --locked python -m minimom serve --port 8100 --web
```

打开[本机工作台](http://localhost:8100/)。仅在 `local` 且没有任何车间时显示初始化表单。车间编号 `main`，管理员账号可改，密码 10–128 位。完成后用右上角账号菜单维护人员、工位和密码。生产环境和已有库关闭网页初始化，在受信任的交互终端执行下列命令，按提示输入两次密码。

```bash
cd backend
uv run --locked python -m minimom init-workshop --workshop main --workshop-name 一号机加车间 --login admin
```

早期 `0001` 身份库需要先备份。执行 `migrate` 后，使用原有车间 ID 和名称调用 `init-workshop` 并追加 `--use-existing`。此选项只能为尚无业务工作台的启用车间创建管理员，保留原有身份和授权。旧登录码成员不会自动成为有密码的员工，请先核对人员和历史工位 ID，再按实际情况录入。请勿在空业务库中先用 `create-member` 创建演示账号。

### 兼容原有只读接口

原接口仍可从 [只读界面](http://localhost:8100/?view=readonly) 使用。已登录时会沿用同源会话。一次性码通过 `uv run --locked python -m minimom ticket --user 用户ID --workshop 车间ID` 签发，其中用户 ID 为数据库人员 ID。不要把临时码放进 URL、截图或代码库。只读入口不改变服务端赋予当前会话的权限。

| 命令或选项 | 作用 |
| --- | --- |
| `create-member` | 新建用户与车间的绑定，使用稳定 ID。已有绑定会拒绝覆盖。多个角色动作重复传 `--grant`。 |
| `--station`、`--all-stations` | 不传时无可见工位，可重复指定工位或明确选择全部。文件另需 `documents.read` 和明确指定的 `--file`。 |
| `ticket` | 为现有绑定签发一次性码，使之前未使用的旧码失效。仅在受信任的管理终端执行。 |
| `revoke --user planner01 --workshop ws01` | 注销该绑定的所有会话和未用登录码，不删除用户。 |
| `prune` | 清理已过期的登录码和会话。不会删除审计记录。 |

常规服务默认注册 15 个业务读取操作和 25 类业务提交（含两种文件上传）。接口、数据范围和验收路径见 [V0.80 制造工作台](../docs/V0.80制造工作台.md)。通过代码显式注入 `readers=` 的测试应用继续按独立模块授权，未注册模块返回 503。

## 3　配置与验证

通过进程环境传入配置。命令行工具和服务进程需要指向同一个数据库。不会自动读取前端 `.env.local`。

| 变量 | 默认值与约束 |
| --- | --- |
| `MINIMOM_ENVIRONMENT` | `local` 或 `production`。生产配置只接受 PostgreSQL 和 HTTPS 对外地址，关闭 OpenAPI 浏览入口。 |
| `MINIMOM_PUBLIC_ORIGIN` | `http://localhost:8100`，只写协议、主机和端口，不带路径。开发时还接受同端口 127.0.0.1。本地改端口要和 `--port` 一起调整。 |
| `MINIMOM_DATABASE_URL` | 异步 SQLAlchemy 地址。开发用 `sqlite+aiosqlite`，部署用 `postgresql+asyncpg`。连接凭据由运行环境提供。 |
| `MINIMOM_TICKET_MINUTES`、`MINIMOM_SESSION_MINUTES` | 默认 5 和 480，范围分别为 1–15 和 5–1440 分钟。 |
| `MINIMOM_SERVE_UI` | 默认关闭，传 `--web` 也可显式开启。 |

常规启动只在 127.0.0.1 提供 HTTP。生产部署使用专用系统账号和 PostgreSQL 数据库，通过受保护的服务环境文件设置上表变量。发布包保留 `backend/`、`dist-api/` 和 `docs/minimom-*.openapi.json` 的相对目录。上线前用同一配置执行数据库迁移、管理员初始化和就绪检查，按现场要求配置凭据、网关限流、日志保留和备份策略。不要复制开发机的 `.local`、`.venv` 或演示数据。

同机网关负责 HTTPS，保留外部 Host 和浏览器 Origin，把根路径及其子路径全量转发至 127.0.0.1:8100。网页由应用注入工作台入口标志。上传接口接收 JSON，网关请求体限制建议 16 MiB，原件上限 10 MiB。访问日志应排除查询字符串、Cookie 和正文。参见 [systemd 服务模板](deploy/minimom.service) 与 [网关配置片段](deploy/nginx-location.conf)。

在 `backend/` 内执行。

```bash
uv lock --check
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest -q
uv run --locked alembic check
```

`alembic check` 需要已迁移的目标库。普通测试用临时 SQLite，默认跳过 PostgreSQL 专项。完整测试请给 `MINIMOM_TEST_POSTGRES_URL` 和 `MINIMOM_TEST_FACTORY_URL` 分别配置两个全新独立空库的 `postgresql+asyncpg` 地址。库名以 `minimom_test_` 开头，使用回环地址或私有 Unix 套接字。每次复验均需新库，测试会建表并写入账号和业务记录。

从项目根目录执行 `npm run check:service` 可以用 Playwright 检查 8101 上的预览服务。需要本地可用的 Playwright 和 Chromium，也可通过 `PLAYWRIGHT_MODULE`、`PLAYWRIGHT_EXECUTABLE_PATH` 指向已有安装。`FRONTEND_SERVICE_URL` 可指定其他本机预览端口。测试限定在回环地址，使用独立浏览器上下文。

构建 `dist-api` 后，在 Linux 或 WSL 运行 `npm run check:factory`。脚本使用 `backend/.venv/bin/python` 和临时端口，默认自建临时 SQLite 库，退出时清理。可用 `MINIMOM_UI_TEST_POSTGRES_URL` 指向第三个全新的本机测试库，名称必须以 `minimom_test_ui_` 开头，测试后保留该库。输出界面截图时设置 `FACTORY_SCREENSHOTS=1`。

## 4　备份与恢复

以下从 `backend/` 目录开始。请从受保护的副本恢复到独立新库，核对记录和附件后再选择切换时间。备份含业务数据和账号口令散列，应限制访问、加密存放并保留异机副本。升级旧库前也要用该版本适用的数据库工具备份。回退时使用对应旧代码和升级前的库副本，避免破坏性降级。

### 本机 SQLite

```bash
umask 077
save="$PWD/.local/backups/workshop-$(date +%Y%m%d-%H%M%S).sqlite3"
uv run --locked python -m minimom backup --output "$save"
MINIMOM_DATABASE_URL="sqlite+aiosqlite:///$PWD/.local/restored.sqlite3" \
  uv run --locked python -m minimom restore --input "$save"
```

工具只接受当前迁移版本，使用 SQLite 在线备份 API，校验数据库完整性、外键、每份原件的长度与 SHA-256，移除副本中的会话和登录码。目标路径已存在会拒绝执行。恢复示例不会改变主库配置。确认切换时先停原服务，再让服务指向核验通过的新库。

### 多人 PostgreSQL

用数据库客户端凭据文件或受控环境选择实例。以下 `minimom` 代表源库，`minimom_restore_check` 代表独立新库。请逐条执行，任一命令失败即停止，尤其不要在目标库已存在时继续恢复。

```bash
set -e
umask 077
save="minimom-$(date +%Y%m%d-%H%M%S).dump"
pg_dump -d minimom -Fc --exclude-table-data=public.login_sessions \
  --exclude-table-data=public.login_tickets -f "$save"
createdb minimom_restore_check
pg_restore --exit-on-error --single-transaction --no-owner -d minimom_restore_check "$save"
psql -v ON_ERROR_STOP=1 -d minimom_restore_check -c 'SELECT version_num FROM alembic_version'
psql -v ON_ERROR_STOP=1 -d minimom_restore_check -c 'SELECT count(*), sum(shipped) FROM batches'
psql -v ON_ERROR_STOP=1 -d minimom_restore_check -c "SELECT count(*) FROM file_revisions WHERE size <> octet_length(content) OR sha256 <> encode(sha256(content),'hex')"
```

核对迁移号、批次数和累计交付量，最后一项应返回 0。在隔离环境中使用恢复库执行 `alembic check` 和 `/health/ready`，核对登录、追溯与原件下载。变更到正式地址前需要安排停写窗口，避免切换后遗失备份时间点之后的业务。

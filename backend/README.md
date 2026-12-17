# MiniMOM 后端运行说明

适用于当前仓库 V0.70 之后的框架开发。只读业务前端和 FastAPI 默认同源。前端使用 Node.js 22，后端使用 Python 3.12 和 uv。以下命令在 WSL 的项目根目录开始执行。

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
cd backend
uv sync --locked
uv run --locked python -m minimom migrate
uv run --locked python -m minimom create-member \
  --user planner01 --name 计划员 --workshop ws01 --workshop-name 一号车间 \
  --grant orders.read --grant orders.detail --grant stations.read --station station01
uv run --locked python -m minimom serve --port 8100 --web
```

新开一个 WSL 终端，在 `backend/` 目录签发一次性登录码。

```bash
uv run --locked python -m minimom ticket --user planner01 --workshop ws01
```

打开 [常规服务](http://localhost:8100/)，在密码输入框粘贴终端显示的临时码。不要把临时码放入 URL、截图、工单或代码库。默认 5 分钟到期，兑换后立即失效。该方式用于框架联调，日常员工登录、统一认证和管理员界面留待确认。

| 命令或选项 | 作用 |
| --- | --- |
| `create-member` | 新建用户与车间的绑定，使用稳定 ID。已有绑定会拒绝覆盖。多个角色动作重复传 `--grant`。 |
| `--station`、`--all-stations` | 不传时无可见工位，可重复指定工位或明确选择全部。文件另需 `documents.read` 和明确指定的 `--file`。 |
| `ticket` | 为现有绑定签发一次性码，使之前未使用的旧码失效。仅在受信任的管理终端执行。 |
| `revoke --user planner01 --workshop ws01` | 注销该绑定的所有会话和未用登录码，不删除用户。 |
| `prune` | 清理已过期的登录码和会话。不会删除审计记录。 |

常规服务登录后，已授权但没有实际读取适配器的页面显示「等待业务模块接入」。数据源不会自动切换。可依据 [单模块测试](tests/test_identity.py) 注册适配器，再按 [模块接入方案](../docs/后端框架与接入方案.md) 接真实数据。

## 3　配置与验证

通过进程环境传入配置。命令行工具和服务进程需要指向同一个数据库。不会自动读取前端 `.env.local`。

| 变量 | 默认值与约束 |
| --- | --- |
| `MINIMOM_ENVIRONMENT` | `local` 或 `production`。生产配置只接受 PostgreSQL 和 HTTPS 对外地址，关闭 OpenAPI 浏览入口。 |
| `MINIMOM_PUBLIC_ORIGIN` | `http://localhost:8100`，只写协议、主机和端口，不带路径。开发时还接受同端口 127.0.0.1。本地改端口要和 `--port` 一起调整。 |
| `MINIMOM_DATABASE_URL` | 异步 SQLAlchemy 地址。开发用 `sqlite+aiosqlite`，部署用 `postgresql+asyncpg`。连接凭据由运行环境提供。 |
| `MINIMOM_TICKET_MINUTES`、`MINIMOM_SESSION_MINUTES` | 默认 5 和 480，范围分别为 1–15 和 5–1440 分钟。 |
| `MINIMOM_SERVE_UI` | 默认关闭，传 `--web` 也可显式开启。 |

常规启动命令只在 127.0.0.1 提供 HTTP。部署时由同机网关负责 TLS，保留外部 Host 与 Origin，同源转发 `/api/v1`。不要把访问日志配置为包含查询字符串、Cookie 或正文。发布需保留项目中 `docs/minimom-*.openapi.json` 的相对目录，服务只从中装配读取约定。禁止直接发布源码目录和联调样例。生产开放前仍需根据现场要求确认登录方式、授权管理、限流、日志留存、备份与恢复。

在 `backend/` 内执行。

```bash
uv lock --check
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest -q
uv run --locked alembic check
```

`alembic check` 需要已执行 `migrate` 的目标库。普通测试用临时 SQLite，默认跳过 PostgreSQL 专项。需要复验 PostgreSQL 时，在独立实例创建空白临时库，设置 `MINIMOM_TEST_POSTGRES_URL` 为该库的 `postgresql+asyncpg` 地址，库名必须以 `minimom_test_` 开头。测试会建表和写入测试账号，需每次提供新库。严禁使用业务库。可以使用私有 Unix 套接字。锁文件行为参见 [uv 项目同步说明](https://docs.astral.sh/uv/concepts/projects/sync/)。

从项目根目录执行 `npm run check:service` 可以用 Playwright 检查 8101 上的预览服务。需要本地可用的 Playwright 和 Chromium，也可通过 `PLAYWRIGHT_MODULE`、`PLAYWRIGHT_EXECUTABLE_PATH` 指向已有安装。`FRONTEND_SERVICE_URL` 可指定其他本机预览端口。测试限定在回环地址，使用独立浏览器上下文。

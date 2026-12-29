# MiniMOM 后端运行说明

适用于 V0.99.68 后新增设备维保的工作区。前端使用 Node.js 22，后端使用 Python 3.12 和 uv。以下命令从 WSL 项目根目录开始执行。使用真实业务数据请看第 2 节。已有业务库先读第 4 节。预览、浏览器本机演示和业务数据库互相隔离。

可选的[体验工厂](../docs/星桥精密体验工厂.md)通过 `cd backend && .venv/bin/python -m examples.experience.install` 安装。使用本机默认库时重启网页服务即可。独立目录的缺省位置是 `backend/.local/experience`。安装命令拒绝覆盖。正式运行环境关闭身份快捷入口。不要把体验库、身份文件和本机业务数据库一起分发。

若要将独立体验库的业务数据用于本机五机联调，参见[从备份准备候选副本](../docs/星桥精密体验工厂.md#从两份备份准备候选副本)。已配置的本机在本目录执行 `bash deploy/mdc-lab.sh status` 可检查四项服务和各台机床的采集状态。

在 Windows 使用 WSL 联调时，若关闭最后一个终端后工作台也随用户会话退出，请使用[模拟车间说明](../docs/V0.99.9通用协议采集与模拟车间.md)中的 `bash deploy/mdc-lab.sh hold` 保持运行。此方式仅适用于已配置该实验环境的本机，不注册开机启动项。

当前数据库版本为 `0021_model_library`。新增外观选用状态、企业副本来源和按软件、按版本保存的授权范围。原有模型、文件和布局保持不变，外部接口默认关闭。详见[资源库与工程模型授权](../docs/资源库与工程模型授权.md)。从 `0020_types` 备份或恢复时使用 `--from-types`。迁移业务库和独立体验库时请分别核对连接地址。

`0020_types` 升级增加了全厂设备类型、工位类型、安装规则、工位来源和三种展示模型。已有规格沿用原分类，工位、实物编号、历史布局和外观记录保持原样。详见[设备类型、工位类型与安装规则](../docs/设备类型与工位安装.md)。从 `0019_equipment` 备份或恢复时使用 `--from-equipment`。

`0019_equipment` 新增设备规格的适用工位类型和设备上次暂存点。升级仅依据一致的工位绑定及现行外观补充类型，未确认的设备可继续暂存，首次安装需要规格编辑权限确认。`0018_numbering` 增加工厂资源编号规则和前缀流水两张表。升级保留已有规格、实物和批次编号，规则按需保存。`0017_service` 已包含按设备实物保存的维保记录。第 4 节中的备份及恢复命令，源库为 `0018_numbering` 时用 `--from-numbering`，为 `0017_service` 时用 `--from-service`，为 `0016_commission` 时用 `--from-v09968`。已有独立体验工厂时也要单独备份和迁移该库。升级不会自动添加样例。需要扩充本机模拟车间时，参见[设备全景与双车间体验](../docs/设备全景与双车间体验.md)。

V0.99.68 沿用 `0016_commission`。从 V0.99.62 升级时更新网页和服务即可，无需迁移或重新安装体验数据。操作记录超过工作区摘要范围时，前端使用新接口按当前授权和修订号读取。参见[自适应分页与列表交互](../docs/V0.99.68自适应分页与列表交互.md)。

V0.99.62 新增 `0014_inspection` 工艺检验计划、`0015_shift` 期初凭证与班次核对、`0016_commission` 采集点表核对。旧版本没有启用的检验要求不会追溯生效。详见[版本说明与实测](../docs/V0.99.62生产大屏与客户试用.md)、[试用手册](deploy/trial.md)和[独立安装说明](deploy/pilot.md)。

V0.99.55 沿用 `0013_decisions`。从 V0.99.54 更新前后端后重启网页服务，现有业务表无需迁移。生产大屏使用独立只读接口和可选的大屏专用身份。参见[电视配置与验收](../docs/V0.99.55生产大屏.md)。

V0.99.54 使用 `0013_decisions`。新增全厂试算设置和复盘记录。原订单、任务、工时文件、设备采样和个人问答保留。日历未维护时助手列出缺项，可选用示例工时体验。静默试算与内网模型摘要分析各自默认关闭。详见[生产分析与交付决策](../docs/V0.99.54生产分析与交付决策.md)。

V0.99.39 使用 `0012_assistant`。先 `uv sync --locked` 更新依赖，按第 4 节对旧库演练，分别迁移主库和已有的独立体验库。新增个人偏好、会话、消息、模型服务与加密凭据表。默认本地规则可直接使用。管理和试点说明见[工作台助手](../docs/V0.99.39工作台助手.md)。

V0.99.34 沿用 `0011_production`。从 V0.99.29 更新时，同步更新服务、执行 `npm run build:api` 并重启网页服务即可。工序号与沿用依据保存在既有工艺记录内，存量记录保持原样。新增 `version.upload` 通过 `/uploads` 同时保存准备好的原件与工艺草稿。无新增文件时继续使用 `version.save`。参见[产品档案与批次用版](../docs/V0.99.34产品档案与批次用版.md)。

V0.99.29 需要 `0011_production`。升级前按第 4 节做副本恢复演练。新增只读命令 `python -m minimom verify`，统计表记录并核对批次数量、返工来源、交付净额和库存。返回非零时先核查原始记录。详见[试运行核对单](../docs/V0.99.29试运行核对单.md)。

V0.99.19 将首页车间选择保存在浏览器，登录时读取账号的有效车间和工位授权。设备、任务和资料操作按目标授权判断。当时 V0.99.14 的数据库可直接使用，无需重建或重新初始化。请同步更新前后端，再刷新已有页面。详见[车间视图与业务范围](../docs/V0.99.19车间视图与业务范围.md)。

V0.99.14 的 `0010_product_catalog` 增加全厂产品目录、业务标记、个人收藏与最近查看。8100 工作台使用精简工作区和分页产品查询，原工作区接口继续支持完整读取。详见[产品库分类检索与订单选品](../docs/V0.99.14产品库分类检索与订单选品.md)。

V0.99.9 沿用 `0009_appearances` 和现有单机只读通道。OPC UA 与 MTConnect 适配器、模拟车间初始化、并发测试及诊断见[通用协议采集与模拟车间](../docs/V0.99.9通用协议采集与模拟车间.md)。本机模拟车间需要显式创建，会在 8100 本地工厂生成带 `SIM-` 标识的记录。常规服务不自动创建任何样例。共用虚拟环境时，下面的 `uv sync` 和 `uv run` 均需保留 `--group mdc`，也可同步依赖后直接运行 `.venv/bin/python`。

V0.99.4 在 `0008_devices` 后增加 `0009_appearances`，保留原有工位、外观和场景布局。新增规格品牌、外观选择历史、车间与全景展示文件关联，并为每个工厂补齐四种预置外观。详见[资源台账与三维外观](../docs/V0.99.4资源台账与三维外观.md)。

V0.99.1 在 `0007_workbench` 后增加 `0008_devices`，包含只读通道、采样、监护事件、程序交接和助手调用记录。配置、字段与验收详见[联网试点指南](../docs/V0.99.1设备采集与程序交接.md)。默认未配置采集，未启用外部模型。

V0.99 在 `0006_layouts` 之后增加 `0007_workbench`。保留工位、布局和已登记原件。参见[工作台与企业模型管理](../docs/V0.99工作台与企业模型管理.md)。[车间布局、设备详情和全景](../docs/V0.90车间布局与设备全景.md) 使用当前授权的工作区、原有布局与资源命令和文件接口。业务工作台不加载演示信号，也不提供设备控制接口。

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

打开[本机工作台](http://localhost:8100/)。仅在 `local` 且没有任何工作区时显示初始化表单。默认工厂标识为 `main`，首个车间编号为 `A01`，管理员账号可改，密码 10–128 位。后续用右上角账号菜单维护工厂、车间、人员、工位和密码。生产环境和已有库关闭网页初始化。在受信任的交互终端中初始化新工厂时按提示输入两次密码。同一工厂新增车间请使用「工厂与车间」，重复运行初始化命令会建立相互隔离的业务库范围。

```bash
cd backend
uv run --locked python -m minimom init-workshop --workshop main --factory-name 启航精密制造厂 --workshop-name 一号机加车间 --login admin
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

常规服务注册工作台读取、提交、文件上传和大屏等接口，具体路径见本地服务的 `/openapi.json`。接口、数据范围和验收路径见 [V0.87 车间可视化布局](../docs/V0.87车间可视化布局.md)、[V0.86 多车间协同](../docs/V0.86多车间协同.md) 和 [V0.80 制造工作台](../docs/V0.80制造工作台.md)。通过代码显式注入 `readers=` 的测试应用继续按独立模块授权，未注册模块返回 503。

## 3　配置与验证

通过进程环境传入配置。命令行工具和服务进程需要指向同一个数据库。不会自动读取前端 `.env.local`。

| 变量 | 默认值与约束 |
| --- | --- |
| `MINIMOM_ENVIRONMENT` | `local` 或 `production`。生产配置只接受 PostgreSQL 和 HTTPS 对外地址，关闭 OpenAPI 浏览入口。 |
| `MINIMOM_PUBLIC_ORIGIN` | `http://localhost:8100`，只写协议、主机和端口，不带路径。开发时还接受同端口 127.0.0.1。本地改端口要和 `--port` 一起调整。 |
| `MINIMOM_DATABASE_URL` | 异步 SQLAlchemy 地址。开发用 `sqlite+aiosqlite`，部署用 `postgresql+asyncpg`。连接凭据由运行环境提供。 |
| `MINIMOM_TICKET_MINUTES`、`MINIMOM_SESSION_MINUTES` | 默认 5 和 480，范围分别为 1–15 和 5–1440 分钟。 |
| `MINIMOM_DISPLAY_SESSION_MINUTES` | 留空继承普通会话时长。可为大屏专用身份设置 5–1440 分钟，例如 540 分钟覆盖 8 小时班次与交接。仅对新登录生效。 |
| `MINIMOM_SERVE_UI` | 默认关闭，传 `--web` 也可显式开启。 |
| `MINIMOM_UI_BUILD` | 默认使用项目下的 `dist-api`，可指定独立的纯接口构建目录进行升级预演。 |

常规启动只在 127.0.0.1 提供 HTTP。生产部署使用专用系统账号和 PostgreSQL 数据库，通过受保护的服务环境文件设置上表变量。发布包保留 `backend/`、`dist-api/` 和 `docs/minimom-*.openapi.json` 的相对目录。上线前用同一配置执行数据库迁移、管理员初始化和就绪检查，按现场要求配置凭据、网关限流、日志保留和备份策略。不要复制开发机的 `.local`、`.venv` 或演示数据。

同机网关负责 HTTPS，保留外部 Host 和浏览器 Origin，把根路径及其子路径全量转发至 127.0.0.1:8100。网页由应用注入工作台入口标志。网关请求体上限设为 64 MiB。一般原件和车间展示 GLB 限 10 MiB。较大的工程模型经 `model-originals` 以二进制提交，单件限 64 MiB，元数据在 `X-MiniMOM-Model` 请求头中。批量发布外观时该头只传 `json:<字节数>`，请求体依次放置 UTF-8 元数据（最多 32 KiB）、车间版和可选的全景版。每份 GLB 独立限 10 MiB。访问日志排除该头、Authorization、查询字符串、Cookie 和请求响应正文。采集端必须保留对应的 Origin 和 Authorization 请求头。参见 [systemd 服务模板](deploy/minimom.service) 与 [网关配置片段](deploy/nginx-location.conf)。

在 `backend/` 内执行。

```bash
uv lock --check
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked pytest -q
uv run --locked alembic check
```

`alembic check` 需要已迁移的目标库。普通测试用临时 SQLite，默认跳过 PostgreSQL 专项。完整测试请给 `MINIMOM_TEST_POSTGRES_URL`、`MINIMOM_TEST_FACTORY_URL`、`MINIMOM_TEST_AREAS_URL`、`MINIMOM_TEST_MIGRATION_URL`、`MINIMOM_TEST_CATALOG_URL`、`MINIMOM_TEST_RELEASE_URL` 和 `MINIMOM_TEST_DECISIONS_URL` 分别配置七个全新独立空库的 `postgresql+asyncpg` 地址。库名以 `minimom_test_` 开头，使用回环地址或私有 Unix 套接字。每次复验均需新库，测试会建表并写入账号和业务记录。

`npm run check:products` 验证产品目录、分类管理、筛选、收藏、派生、新建订单、同图号选品及跨客户确认。构建和浏览器要求与下方工作台测试相同。

从项目根目录执行 `npm run check:service` 可以用 Playwright 检查 8101 上的预览服务。需要本地可用的 Playwright 和 Chromium，也可通过 `PLAYWRIGHT_MODULE`、`PLAYWRIGHT_EXECUTABLE_PATH` 指向已有安装。`FRONTEND_SERVICE_URL` 可指定其他本机预览端口。测试限定在回环地址，使用独立浏览器上下文。

构建 `dist-api` 后，可在 Linux 或 WSL 运行 `npm run check:lists`。脚本自建隔离体验库，检查列表高度、筛选、跨页查看、返回定位、操作记录和窄屏交互。脚本依赖 Playwright 及 Chromium。

资源库的[编号与入库指南](../docs/资源编号与入库.md)说明了自动编号、逐件追溯和按批次扣减。`npm run check:intake` 使用临时库验证新建、复用规格、编号规则、连续登记、安装、校准、冲突恢复和 CSV 模板。

`npm run check:equipment` 使用临时工厂验证设备暂存、首次确认类型、移机、卸下和车间布局联动。`npm run check:intake` 验证规格、登记实物和批量导入。

在 Linux 或 WSL 运行 `npm run check:factory`、`npm run check:areas`、`npm run check:layouts`、`npm run check:monitor`、`npm run check:workbench`、`npm run check:devices` 和 `npm run check:resources`，分别覆盖单车间、三车间协同、可视化编辑与 GLB 回显、设备详情与全景、工程模型与订单交付、只读采集与回放、程序交接、监护和助手，以及资源台账、预置外观、单机覆盖、选择性同步与双文件 GLB 展示。脚本使用 `backend/.venv/bin/python` 和临时端口，默认自建临时 SQLite 库，退出时清理。可用 `MINIMOM_UI_TEST_POSTGRES_URL` 为每次运行指定全新的本机测试库，名称必须以 `minimom_test_ui_` 开头，测试后保留该库。输出界面截图时设置 `FACTORY_SCREENSHOTS=1`。

运行 `npm run check:assistant` 验证历史、重查、订单预填、模型配置、单次授权和停用。使用临时数据库、回环模拟服务和自动生成的测试凭据。测试会清空子进程继承的模型配置。运行 `npm run check:decisions` 会在一次性测试工厂核对履约口径、连续追问、插单和分批限制、工时设置、复盘与手机布局。运行 `npm run check:experience` 还可核对共享体验身份、首件追踪和移动端待办。

### 客户试用的独立复验

在项目根目录执行 `npm run build:pilot -- --output /新目录/MiniMOM-V0.99.68-pilot-linux.zip`，构建命令会拒绝覆盖已有目标。使用[安装说明](deploy/pilot.md)检查新库和已初始化的试点库。大屏长测使用 `npm run check:wallboard -- --soak`，缺省运行 480 分钟。可通过 `MINIMOM_BOARD_MINUTES` 设置 1–480 的短时验证。追加 `--interrupt-channels` 可反复停止发送第二路及全部信号，验证只报已知台数、无读数、全部恢复三个阶段。建议至少留 5 分钟完成首轮。只在临时库签发 540 分钟的大屏会话，不影响 8100 常规登录。

参见[现场试用评估](../docs/V0.99.55客户试用评估.md)和[验收记录单](../docs/V0.99.55客户试用验收单.html)。在项目根目录执行 `npm run build:api` 和 `npm run check:wallboard`。大屏脚本会在独立 SQLite 库初始化样例、导入可选的 Procet 包并验证权限、断线、过期和显示尺寸。执行该项时不要指定 `MINIMOM_UI_TEST_POSTGRES_URL`。

下列可选测试在 `backend/` 执行。用 `uv sync --locked --group mdc` 准备开发环境。第一项需要本机 OpenSSL 和独立的全新 PostgreSQL 空库，使用 `MINIMOM_TEST_PILOT_URL` 指定仅供测试的本机 `postgresql+asyncpg` 地址，库名以 `minimom_test_` 开头。未设地址时会跳过。客户端单独信任本次回环 HTTPS 的临时证书。结束后数据库保留演练数据，可另行做异库恢复。每次复验换新库。容量检查需配置 Playwright 和 Chromium。

```bash
.venv/bin/python -m pytest -q -s tests/release_pilot.py
MINIMOM_BROWSER_CAPACITY=1 .venv/bin/python -m pytest -q -s tests/release_capacity.py
.venv/bin/python -m pytest -q -s tests/mdc_capacity.py
```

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

工具默认只接受当前迁移版本，使用 SQLite 在线备份 API，校验数据库完整性、外键、每份原件的长度与 SHA-256，移除副本中的登录会话、登录码和待启用的模型配置。个人问答历史、偏好和已启用模型的加密凭据仍在副本中。主密钥需单独保管。恢复时先核对备份后删除的会话和撤销的密钥。目标路径已存在会拒绝执行。恢复示例不会改变主库配置。确认切换时先停原服务，再让服务指向核验通过的新库。

### V0.99 系列升级到当前版本

下列示例从 V0.99.54 或 V0.99.55 的 `0013_decisions` 演练。该迁移版本使用 `--from-v09955`。已有体验工厂时，将源路径换成 `.local/experience/experience.sqlite3` 再走一遍，勿把主库覆盖到体验库。上线前暂停两库写入，各自留存最新备份，随后在两个源库分别执行迁移和核对。

以下命令在本机默认 SQLite 的独立副本演练，不切换运行中的工厂库。源库版本以 `alembic_version` 为准。若源库为 `0018_numbering`，将两处 `--from-v09955` 换成 `--from-numbering`。若源库为 `0017_service`，将两处 `--from-v09955` 换为 `--from-service`。若为 `0016_commission`，换为 `--from-v09968`。若为 `0012_assistant`，将两处 `--from-v09955` 换为 `--from-v09939`。若为 V0.99.29 至 V0.99.34 的 `0011_production`，换为 `--from-v09934`。若为 `0010_product_catalog`，换为 `--from-v09919`。若源库为 `0009_appearances`，换为 `--from-v0999`。若源库为 `0008_devices`，换为 `--from-v0991`。若为 `0007_workbench`，换为 `--from-v099`。先在后端目录运行 `uv sync --locked`，使用模拟车间时保留 `--group mdc`。

```bash
set -eu
umask 077
release=$(mktemp -d "$PWD/.local/decision-upgrade-XXXXXXXX")
export MINIMOM_DATABASE_URL="sqlite+aiosqlite:///$PWD/.local/minimom.sqlite3"
.venv/bin/python -m minimom backup --from-v09955 --output "$release/source.sqlite3"
(
  export MINIMOM_DATABASE_URL="sqlite+aiosqlite:///$release/trial.sqlite3"
  .venv/bin/python -m minimom restore --from-v09955 --input "$release/source.sqlite3"
  .venv/bin/python -m minimom migrate
  .venv/bin/alembic check
  .venv/bin/python -m minimom verify
  .venv/bin/python -m minimom backup --output "$release/verified.sqlite3"
)
```

核对 `0021_model_library`、业务数据、未分类产品和文件摘要。正式切换先暂停写入，备份最新源库到另一个新文件，再对原库执行 `migrate` 和 `alembic check`。同步更新 `dist-api` 与后端，重新启动并核对 `/health/ready`、登录、业务数据与新增权限。升级保留所有已有选择，旧工位不会按名称自动换型。升级不会开通机床通道、写入演示实物或启用大模型。回退需使用升级前的备份和对应的前后端，保留新库以便核对切换后的新增数据。

恢复已开通采集的新版库时，快照也包含通道密钥摘要。先隔离网关流量，核对备份时间点后发生的撤销、换绑和程序交接，必要时撤销旧通道并重新开通，再允许采集端发送。

### V0.87 至 V0.90 升级到 V0.99.68

旧库版本为 `0006_layouts` 时先演练副本升级。以下示例适用默认 SQLite 路径。

```bash
set -eu
umask 077
release=$(mktemp -d "$PWD/.local/workbench-upgrade-XXXXXXXX")
export MINIMOM_DATABASE_URL="sqlite+aiosqlite:///$PWD/.local/minimom.sqlite3"
uv run --locked python -m minimom backup --from-v090 --output "$release/source.sqlite3"
(
  export MINIMOM_DATABASE_URL="sqlite+aiosqlite:///$release/trial.sqlite3"
  uv run --locked python -m minimom restore --from-v090 --input "$release/source.sqlite3"
  uv run --locked python -m minimom migrate
  uv run --locked alembic check
  uv run --locked python -m minimom backup --output "$release/verified.sqlite3"
)
```

核对版本号、表数据和附件。正式升级时先暂停写入，再用 `--from-v090` 备份到另一个新文件，执行原库迁移和 `alembic check`。同步发布 `dist-api`，重启并核对 `/health/ready`。升级不会推测旧加工程序与工序的关系。技术人员需在新工艺中逐道选定程序，历史批次保留原依据。回退时请保留新版库并用对应旧代码和升级前备份另行恢复。

### V0.86 升级到 V0.99.68

旧库版本为 `0005_handoffs` 时，在 `backend/` 下先用副本验证。以下命令使用默认路径，原服务指定其他 SQLite 文件时，请用实际文件路径。

```bash
set -eu
umask 077
release=$(mktemp -d "$PWD/.local/layout-upgrade-XXXXXXXX")
export MINIMOM_DATABASE_URL="sqlite+aiosqlite:///$PWD/.local/minimom.sqlite3"
uv run --locked python -m minimom backup --from-v086 --output "$release/source.sqlite3"
(
  export MINIMOM_DATABASE_URL="sqlite+aiosqlite:///$release/trial.sqlite3"
  uv run --locked python -m minimom restore --from-v086 --input "$release/source.sqlite3"
  uv run --locked python -m minimom migrate
  uv run --locked alembic check
)
```

核对原工位、车间和模型数。切换时暂停原服务，使用 `--from-v086` 再备份一份最新数据，在原库执行 `migrate` 和 `alembic check`。同步更新前端，启动后检查 `/health/ready`。经 `0006_layouts` 初始化模型目录与布局修订表后继续升级到 `0013_decisions`。需要回退时保留新版库，另用 V0.86 代码恢复升级前备份，避免丢弃新增的业务记录。

### V0.80 升级到 V0.99.68

在受保护的目录预演。以下命令在 `backend/` 运行，假定原服务使用默认本机路径。`--from-v080` 明确要求源为 `0003_inspection`。先复制再迁移，原库保持不变。

```bash
set -eu
umask 077
suffix=$(date +%Y%m%d-%H%M%S)
save="$PWD/.local/backups/v080-$suffix.sqlite3"
trial="$PWD/.local/check-v087-$suffix.sqlite3"
MINIMOM_DATABASE_URL="sqlite+aiosqlite:///$PWD/.local/minimom.sqlite3" uv run --locked python -m minimom backup --from-v080 --output "$save"
(
  export MINIMOM_DATABASE_URL="sqlite+aiosqlite:///$trial"
  uv run --locked python -m minimom restore --from-v080 --input "$save"
  uv run --locked python -m minimom migrate
  uv run --locked alembic check
)
```

核对车间、人员、工位、工艺和历史批次。正式切换前暂停原服务，重新备份最新数据，然后在原库执行 `migrate`、`alembic check`。前端和后端一起更新并检查 `/health/ready`。新版本应为 `0021_model_library`。原 `workshop_id` 保留，一个原工作区对应一家独立工厂和一个车间。独立工厂之间不会自动合并。旧账号可继续使用原密码，浏览器需刷新。需回退时使用 V0.80 代码和升级前备份，先另存升级后产生的业务记录。

### 多人 PostgreSQL

已迁移到 `0021_model_library` 的试点库优先用[试用包内的备份与恢复指令](deploy/pilot.md)。旧版升级可用下述原生命令先恢复独立副本，确认版本，再在副本连接下执行 `.venv/bin/python -m minimom migrate` 和 `.venv/bin/python -m minimom verify`。未核对账号、模型配置和通道前保持外发和采集隔离。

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

该 PostgreSQL 示例排除登录会话与登录码，仍会保留模型配置和加密凭据。恢复演练前隔离采集和模型服务。切换前核对 `assistant_services` 中 `slot='tested'` 的待启用配置、已停用的账号和通道，并按照实际撤销记录处理。核对迁移号、批次数和累计交付量，最后一项应返回 0。在隔离环境中使用恢复库执行 `alembic check` 和 `/health/ready`，核对登录、追溯与原件下载。变更到正式地址前需要安排停写窗口，避免切换后遗失备份时间点之后的业务。

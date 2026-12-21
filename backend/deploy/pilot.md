# MiniMOM 试用安装说明

适用一厂一库的 Linux 试用站点。安装文件含编译后的工作台、Python 应用、数据库迁移、依赖锁定清单及配置示例。需准备 Python 3.12 至 3.14、uv、PostgreSQL、反向代理、受信任的 HTTPS 证书和持久化备份位置。首次安装需要能获取锁定的依赖，离线环境先准备对应系统的 uv 缓存。无需 Node。

## 首次部署

1. 将收到的 ZIP 与独立保存的 SHA-256 核对，解压至全新目录，例如 `/opt/minimom`。使用专用低权限系统用户和独立空库，依赖在 backend 下执行 `uv sync --locked --no-dev`。数据库角色只管理本试点库。应用和反向代理位于同机，业务端口只监听回环。
2. 准备应用用户可读的私有环境文件 `/etc/minimom/service.env`。设置 `MINIMOM_ENVIRONMENT=production`、`MINIMOM_PUBLIC_ORIGIN=https://实际完整域名`、`MINIMOM_DATABASE_URL=postgresql+asyncpg://用户@数据库主机/新库名`、`MINIMOM_SERVE_UI=true`、`MINIMOM_AI_MODE=off`、`MINIMOM_AI_ALLOW_EXTERNAL=false`。使用受保护的数据库认证配置，避免在命令行或工单里出现口令。不要指定体验工厂、模拟采集或外发服务。管理终端与服务使用相同环境。
3. 在 backend 目录用 `.venv/bin/python -m minimom migrate` 创建表。用 `.venv/bin/python -m minimom preflight --fresh` 核对包、配置与初始数据。只对新厂执行 `.venv/bin/python -m minimom init-workshop --workshop main --factory-name 工厂名称 --workshop-name 一车间 --login admin`，按提示设置独立密码。已有工厂跳过初始化。
4. 执行 `.venv/bin/python -m minimom preflight`，确认全部通过。核对 deploy 中服务文件路径和 HTTPS 站点代理段，设置正确的证书链、Host、请求限制和登录频率限制。启动服务后验证外部地址的 `/health/ready`、登录、密码变更、员工禁用、越权拦截和退出。使用一台独立终端验证，只读电视使用大屏专用账号。
5. 选一个产品，用批准的资料复核版本、加工工位与量检要求。先走一批并与原台账核对。生产包不提供快捷登录、体验样例和机床私有模型。

## 备份与恢复

在隔离的 PostgreSQL 站点使用与服务器兼容的 pg_dump 和 pg_restore。给命令设置相同的单一主机、角色、端口与独立库名，数据库地址必须指定 host 或 Unix socket 目录。使用与服务匹配的 TLS 配置。备份含全部原件、业务记录、个人会话历史、加密模型配置和令牌摘要。密钥单独保管。目录权限 0700，每次用新文件名，校验值分开留存。按约定周期另存加密异机副本。

- 执行 `.venv/bin/python -m minimom pg-backup --output /受保护目录/日期.dump`。备份排除登录会话和一次性登录票据。请保存命令返回的 sha256。
- 由现有监控系统执行 `.venv/bin/python -m minimom ops-check --directory /受保护目录`，非零退出触发值班处理。默认检查该目录可用空间不少于 2 GiB、最近非空 .dump 在 36 小时内，以及对外 HTTPS 域名可验证、证书剩余不少于 21 天和就绪接口正常。独立检查数据库所在磁盘。备份时间不能证明可恢复，仍需演练。
- 升级或替换前停写、停止网关、隔离外发，保存最新备份、原应用和配置。先使用同版本安装包与可信备份。在隔离网络上新建专用空库，切到该空库的连接配置并核对目标地址，执行 `.venv/bin/python -m minimom pg-restore --input /受保护目录/日期.dump --target 核对后的新库名 --sha256 独立保存的校验值`。该命令拒绝非空库，清理恢复库中待启用的模型服务，核对旧登录会话、原件和业务数量。任何一步失败都不要启用恢复库。
- 核对停用人员、设备通道、程序交接、模型配置、主动撤销和订单净交付。按批准清单重新开放所需功能，先核对人员、图版和原件，再放开写入。保留原库至验收。切换后如已有新记录，停写对账补齐后再回退。演练要记录备份点、停机时长、恢复差异、责任人与回退决定。

## 电视与交接

- 从工厂根地址的 `/?screen=production` 进入大屏。单独创建「大屏专用」身份，按需选车间和工位。显示范围按服务端授权。到期后重新登录。把常驻电视放在受控位置，实际轮班时检查浏览器、电源与锁屏行为。
- `MINIMOM_SESSION_MINUTES` 缺省为 480。电视使用的 `MINIMOM_DISPLAY_SESSION_MINUTES` 未设置时继承该值。如需覆盖 8 小时工作及交接，可单独设为 540。取值范围是 5 至 1440 分钟，只在大屏专用账号新登录时生效。普通员工按原时长退出。大屏 3 秒刷新不延长登录有效期，参见 [OWASP 会话时限说明](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)。
- 现场试用流程、班次与交付的统计口径、弱网处理和首周签收见 [试用手册](trial.md)。本版提供预检与告警检查命令，定期执行和通知接收人由试点单位配置。明确值班电话和原账接管办法。

## 可选的单机只读采集

先和设备、网络及信息管理负责人确认机型、控制器版本、开放协议、只读账号、可读点、最短轮询间隔与允许的连接路径。先核对一台，使用独立采集节点。采集端无需业务数据库账号。机器侧只读，网络上限制采集端到机床或 Agent 及工作台的必要连接。参考 [NIST 工业控制环境指南](https://csrc.nist.gov/pubs/sp/800/82/r3/final)。本包不提供厂商专有协议、控制指令、真实停机联锁或加工仿真。

1. 在资源库登记实物并安装到生产工位。在工作台开通只读通道，单独交接一次性通道密钥。在「采集诊断」下载 OPC UA 或 MTConnect 点位模板。模板中的地址是占位值。核对工厂、工位、实物与通道 ID，勿复制为另一台机床的身份。
2. 在采集节点解压同一交付包。进入 `backend` 执行 `uv sync --locked --no-dev --group mdc`。另建采集服务专用目录，例如 `/var/lib/minimom-mdc`，归采集账号独占。使用私有运行目录，目录权限 0700，文件权限 0600。不要将运行目录放在 Web 或代码目录下。生产模式不接受模拟点表，禁止将模拟读数作为现场样本。
3. 将模板保存为该目录下的 `sources.json`。它是设备对象数组，要求名称和通道各自唯一，`simulated` 为 `false`。用设备厂确认的地址替换 `endpoint`，核对 `points`。OPC UA 可用完整 NodeId 或命名空间 URI 和字符串点名。MTConnect 使用可唯一识别的设备名及 DataItem 标识。配置 `states`、`modes` 枚举映射及 `scale` 正倍率。状态必填，转速单位 r/min，负载 %，进给速度 mm/min，功率 kW。优先确认原始单位，模板倍率只能作为示例。按控制器允许值设 `period`，范围 0.25 至 60 秒。确认源端时间戳语义后按需设置 `max_age`，避免把长时间不变的静态点误判成断线。
4. 对需要凭据的来源，在该行指定 `authRef`，例如 `cnc01`。在 `secure/cnc01/` 存放认证材料，`secure` 及子目录也由采集账号独占。地址中不可携带账号、口令、查询参数或密钥。证书、密钥和私有配置文件应为采集用户拥有的普通文件。
   - MTConnect 首选 HTTPS。使用 `authRef` 时提供 `ca.pem`。按需成对提供 `client.pem` 和 `client-key.pem`，或在 `user.json` 填写 `username` 和 `password` 两项。仅系统信任库且无需凭证时可省略 `authRef`。明文 HTTP 不能附带凭据。见 [HTTPX TLS 配置](https://www.python-httpx.org/advanced/ssl/)。
   - OPC UA 使用 `authRef` 时，放入经现场确认的 `server.der`、`client.der` 和 `client-key.pem`，可另放 `user.json`。需要服务端信任客户端证书，核对有效期、主机标识、应用 URI 及双方支持的 Basic256Sha256 签名加密。无 `authRef` 的 OPC UA 按未加密来源处理。现场要求保护时禁止以取消认证的方式变通。参见 [OPC UA 应用认证](https://reference.opcfoundation.org/specs/OPC-10000-2/4.10) 和 [asyncua 客户端接口](https://opcua-asyncio.readthedocs.io/en/latest/api/asyncua.client.html)。
5. 在采集节点先单独运行点表检查，`--name` 与配置中 `name` 一致。输出文件须为新文件。检查只读两次连续有效观测，不需要 MOM 通道密钥，不向业务库上报。报告包含点标识、时间和可核对读数，按内部资料保管。程序、刀号、报警等文本不写入点位报告。
6. 两次读数与面板对照通过后，再在同一私有目录准备 `credentials.json`，以通道 ID 为键、单机密钥为值。按下方命令启动一个采集进程。按工厂可信 CA 配置工作台 HTTPS 连接，确认时钟同步。谨慎检查通道状态与设备 ID，避免交叉接入。核对收发、缓存及重连计数。切换站点时另建目录并单独核对积压队列。

```bash
umask 077
mdc=/var/lib/minimom-mdc
.venv/bin/python -m minimom.mdc check --directory "$mdc" --name cnc01 --report "$mdc/check-001.json"
# 核对通过并准备通道凭据后，再在采集节点启动。地址替换为实际工作台域名。
.venv/bin/python -m minimom.mdc collect --directory "$mdc" --origin https://mom.example.invalid
# 在另一个终端查看本采集节点运行状态
.venv/bin/python -m minimom.mdc status --directory "$mdc"
```

工作台内由有设备配置权限的人员选择「采集诊断 → 核对点位」。对照同一时刻的面板，从固定帧核对状态、模式、主轴转速、负载、进给、功率及计数。执行状态必核，未核点留空。当前信号需有效，原帧须在 5 分钟内且映射一致。留存序号、时间、原值、单位、输送延迟、核对人和依据。参照窗口最多 15 分钟、120 帧。发现偏差时停用相关判断，复核比例、枚举及数据源后重测。换机、改点表或换通道后重新核对。记录描述本次读数，无法替代控制器认证和安全验收。

## 交付边界

试用包不附带操作系统、Python、PostgreSQL、uv 缓存、HTTPS 证书、授权文件及系统账号。使用 [uv 的锁定同步](https://docs.astral.sh/uv/concepts/projects/sync/)，同步采集环境时保留 `--group mdc`。数据库备份、恢复与认证分别参见 PostgreSQL 的 [pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html)、[pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html) 及 [密码文件](https://www.postgresql.org/docs/18/libpq-pgpass.html)。只恢复来源可信且校验一致的备份，生产站点与恢复演练环境隔离。

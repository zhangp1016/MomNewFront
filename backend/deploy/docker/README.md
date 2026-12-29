# MiniMOM 本机 Docker 试用版

当前试用站点使用 Docker Desktop 的 Ubuntu 集成。在 Windows 启动 Docker Desktop 后打开 [工作台](http://172.27.121.178:8443/) 或 [生产大屏](http://172.27.121.178:8443/?screen=production)。同网段同事可以直接使用这两个 HTTP 链接，无需安装证书。本机也可以打开 [本机入口](http://localhost:8443/)，浏览器会自动跳转到内网地址。开发站点 5173、8100 继续独立运行。

## 当前试用版本

- Compose 项目为 `minimom-trial`。2026-12-25 更新到双路采集版 `minimom-trial:0.99.68-228333d29fc2`，仍使用 `0021_model_library`。版本号未变，以发行包的 SHA-256 区分构建。
- 运行目录为 Ubuntu 的 `~/.local/share/minimom-trial`。Docker Desktop 使用这里的 Compose 配置和密钥，不挂载开发源码。仓库中的模板改动不会直接改变运行站点。
- 管理员为 `admin`。另有计划 `plan`、工艺 `tech`、车工 `turn`、铣工 `mill` 和质检 `qa`。开放内网时已重置这 6 个试用账号并撤销旧会话，初始随机密码已失效。共用密码仅用于虚构样例试用，正式使用前应分配独立密码。
- 业务数据来自 8100 主库「星桥精密」的一次性快照，工作区修订号为 `1398`。切换时有 2 个车间、64 张订单（含 1 张已取消）、26 个产品、182 个任务、15 个工位（14 个启用）、13 台设备实物、316 份文件，其中包含 37 份工程模型和 10 份展示模型。此后两边独立写入，日常更新代码时保留 Docker 库。
- 迁入的 3,900,734 条采样截至 2026-12-25 08:58:07（北京时间）。Docker 于当天 09:44:10 开始实时接收同一套模拟器的数据。两者之间的历史未补录。未迁入开发环境登录会话、一次性票据、个人助手对话或模型凭据。试用账号沿用 Docker 原口令。
- HTTP 以明文传输密码、会话和业务数据，仅限受信任的内网和样例数据。请勿暴露到公网，勿分发 `secrets/`、备份或旧证书包。
- PostgreSQL 17 当前外部卷为 `minimom-trial-pg17-8100-20261225t005716z`，由运行目录的 `compose.override.yaml` 指定。原来的 `minimom-trial-pg17` 保留用于回退。请保留两个卷及运行目录。备份和数据卷都在本机，正式使用前建议另存一份到受保护的其他存储。

## 机床实时采集

WSL 的一套模拟器和采集器服务 10 台机床，含 9 路 OPC UA 和 1 路 MTConnect。每秒读取一次，采集器保留原始采样时间、序号和模拟来源标记，分别发往 8100 与 Docker。两路各自确认、重试和记录积压。8100 使用本地 SQLite，Docker 使用自己的 PostgreSQL。两边的订单、报工、账号、设备绑定及监护处置各自维护。Docker 不启动第二套模拟器，也不提供远程模拟控制。

在 Ubuntu 项目根目录查看状态。顶层的 `sent`、`pending`、`outputError` 对应 8100，`docker` 下的同名字段对应 Docker。

```bash
bash backend/deploy/mdc-lab.sh status
```

- 如果 Windows 重启后模拟器未启动，在 Ubuntu 项目根目录执行 `bash backend/deploy/mdc-lab.sh start`。如需保持 WSL 前台会话，使用 `hold`。仅启动 Docker Desktop 不会启动这些 WSL 用户服务。
- 短时断网会在采集器的 `outbox.db` 暂存待发数据。恢复后按通道补发，超过 24 小时的待发样本会被隔离。若某一路返回 401 或 403，该路会停止发送。核对通道授权、点表和目标地址，修复后执行 `systemctl --user restart minimom-mdc-collector.service`。不要清空待发队列。
- Docker 上报入口为 `http://127.0.0.1:18101/api/v1/device-observations`，仅供本机采集器发送 POST。浏览器继续使用 8443。没有为 18101 创建局域网入站规则。
- 保留运行目录的 `Caddyfile.http`、`compose.override.yaml` 中的 `MINIMOM_TRIAL_SIMULATOR_PORT: "18101"` 和网关端口 `127.0.0.1:18101:18101`。此选项仅在 `lan_trial` 有效，默认关闭。接收前检查独立通道密钥、现有设备安装关系和已登记的模拟点表。生产环境保留原限制。
- 采集器的 Docker 专用密钥在 Ubuntu 项目下 `backend/.local/mdc/trial-output.json`，仅当前用户可读写。请单独保护该文件，勿提交、放入镜像或分发给客户端。8100 的原密钥文件独立保留。数据库备份只含通道密钥摘要，恢复后须确保与对应的采集器配置配套。

## 这次迁移的备份

运行目录的 `backups/update-8100-20261225T005716Z-0Pf1kJ/` 保存了旧库停写后的 `prior-final.dump`、新库启用前的 `verified-8100.dump`、校验值和两套配置。旧配置为 `.env` 与 `compose.override.yaml`，新配置为 `new.env` 与 `new.override.yaml`。切回旧版前先暂停写入并备份当前库，成对恢复旧配置，核对镜像与卷名再启动。旧卷不含切换后的新增数据。

## 局域网访问

运行目录里的 `compose.override.yaml` 基于 `compose.http.yaml`，额外指定了迁移后的数据卷。升级时保留此文件中 `volumes.pgdata.name` 的值。试用站点显式启用 `lan_trial` 模式。网关加载 `Caddyfile.http`，不挂载证书，仅绑定回环地址和指定的 WLAN 地址。应用严格校验内网来源。正式部署的 `production` 模式仍要求 HTTPS。

Windows 入站规则 `MiniMOM-Trial-8443-WLAN` 限定 WLAN 网卡、来源网段 `172.27.120.0/23`、本机 IP、Docker 进程和 TCP 8443。数据库和后端均未映射宿主机端口。在 Ubuntu 运行目录执行以下命令查看当前地址。

```bash
cd ~/.local/share/minimom-trial
docker compose exec -T app printenv MINIMOM_PUBLIC_ORIGIN
```

当前地址来自 DHCP。换网或 IP 变化后，更新 `.env` 中的 `SITE_HOST`、`LAN_IP` 和防火墙范围，保留 `BIND_IP=127.0.0.1`。运行 `docker compose up -d --wait` 后核对新地址。若需暂停访问，在运行目录执行 `docker compose stop proxy`，这也会暂时关闭本机 Docker 入口。

## 日常检查和备份

在 Ubuntu 项目根目录执行。构建使用 Node 22、Python 3.12、uv、后台现有的 `backend/.venv` 和本地前端依赖。

```bash
bash backend/deploy/docker/trial.sh status
bash backend/deploy/docker/trial.sh backup
```

备份输出到运行目录下的 `backups/`，含 PostgreSQL 自定义格式文件、SHA-256、当时的镜像配置及启用的数据卷覆盖配置。排除会话和一次性票据。定期校验并在独立空库演练恢复。不会自动删除旧备份。

如需手动启停，在 Ubuntu 执行以下命令。停止不会清空数据。

```bash
cd ~/.local/share/minimom-trial
docker compose stop
docker compose up -d --wait
curl --noproxy '*' -fsSL --proto-redir '=http' http://localhost:8443/health/ready
```

## 下一次发布

1. 在项目根目录执行 `bash backend/deploy/docker/trial.sh build`。命令只构建镜像并保存独立发行包，不改动运行镜像。核对输出标签、包清单和数据库版本，先在隔离副本验证新迁移。若只改动了 Dockerfile 或入口脚本，请另选新的构建标识，脚本默认复用相同发行包的旧镜像。
2. 确认用户已保存工作并暂停写入。在运行目录执行 `docker compose stop proxy app`，保持数据库运行。在项目根目录再次执行 `bash backend/deploy/docker/trial.sh backup`。核对备份后再切换镜像。
3. 在运行目录只更新 `.env` 的 `APP_IMAGE`，保留旧配置、密钥和存储卷。在同一个运行目录依次执行下方命令，每步成功后才继续。

```bash
docker compose run --rm -T --no-deps app migrate
docker compose run --rm -T --no-deps app preflight
docker compose up -d --wait
curl --noproxy '*' -fsSL --proto-redir '=http' http://localhost:8443/health/ready
```

4. 核对原账号、订单数量、附件和大屏。升级不要重新初始化工厂，不要运行 `seed.py`。预检不通过时保持停写，查明原因。仅在数据库与旧程序兼容时直接切回旧镜像。否则在新的独立数据库中恢复已验证的备份，核对后切换，保留现库以便对账。

## 文件用途

`compose.yaml`、`Caddyfile` 和 `init-db.sh` 是首次部署时复制到受保护运行目录的模板。首次初始化使用了独立的数据库密码和管理员密码。只有在新建空卷时 PostgreSQL 才运行建库脚本。`seed.py` 仅用于首次空库初始化，通过标准输入接收随机账号，样例素材临时只读挂载，初始化成功后移除容器。日常运行与升级无需这些素材。

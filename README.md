# 塔科夫工具箱

独立运行的中文网页资料手册。一个可执行文件内置 Vue 3 界面、13 张二维图、8 张卫星图、68 张楼层覆盖图、24 张独立参考图（合计 113 张地图图片）、360 个中文地标和 62 条邪教圈配方。Go 服务将个人记录和公开资料缓存保存在本机 SQLite 中，可单机使用，也可以在可信局域网中用手机或平板打开。

也可以部署[纯静态版](#纯静态版)或 [Cloudflare Workers + D1 云端同步版](#cloudflare-workers--d1-多设备云端同步)。三种版本可以通过 v1 JSON 备份互迁。下文的本机启动参数、SQLite 缓存和公开资料 HTTP 接口适用于 Go 单体版。

## 快速开始

已有本机平台的可执行文件时，只需复制该文件。以下示例在存放可执行文件的目录中运行，Windows 使用 `tarkov-toolbox.exe`。

```sh
./tarkov-toolbox --open
```

默认地址为 [http://127.0.0.1:8080](http://127.0.0.1:8080)。不传 `--open` 时自行打开地址。按 Ctrl+C 可正常停止服务。

需要用同一网络内的手机访问时，建议启用访问令牌。以下示例适用于 Bash 和 Zsh，输入令牌后按回车。

```sh
read -rs TOOLBOX_TOKEN
./tarkov-toolbox --lan --token "$TOOLBOX_TOKEN"
unset TOOLBOX_TOKEN
```

从终端打印的地址中，选取手机可达的局域网 IPv4 地址。首次访问在网页输入令牌，退出入口位于“设置与数据”。登录会话最多保留 24 小时，服务重启后需重新登录。程序不会打印令牌，请勿把令牌写入网址。命令行参数可能被同一主机上的其他用户看到。

**同一个服务实例共享一份个人数据。** 默认使用普通 HTTP，令牌限制访问，传输内容仍为明文。只在可信网络启用局域网访问，不要直接暴露到公网。若不设置令牌，能连接服务的人都能查看和更改数据。

| 参数 | 默认值 | 用途 |
| --- | --- | --- |
| `--addr` | `127.0.0.1:8080` | 绑定地址和端口。指定具体 IP 时保留该绑定 |
| `--lan` | 关闭 | 未指定 IP 时监听 `0.0.0.0`。可配合 `--addr :9090` 修改端口 |
| `--token` | 空 | 保护数据接口。支持登录会话或 `X-Access-Token` 请求头 |
| `--db` | 用户配置目录下的 `tarkov-toolbox/tarkov-toolbox.db` | 可指定其他可写路径 |
| `--open` | 关闭 | 用系统默认浏览器打开页面 |

配置目录由 Go 的 `os.UserConfigDir()` 决定。通常为 macOS 的 `~/Library/Application Support`、Windows 的 `%AppData%` 或 Linux 的 `$XDG_CONFIG_HOME`（默认 `~/.config`）。无法确定时使用 `./data/tarkov-toolbox.db`。需要将数据放在指定位置时可运行 `./tarkov-toolbox --db ./data/tarkov-toolbox.db`。

## 八个工具

| 页面 | 功能 |
| --- | --- |
| 地图 | 切换二维图、卫星图、3D 地图或独立详图，搜索点位和地标。滚轮或双指缩放，拖动平移。可添加、编辑、删除自定义标记 |
| 市场 | 中英文名称和简称搜索，按跳蚤价格、24 小时均价、每格价值、商人报价排序。展开查看报价或加入备忘录 |
| 任务 | 按商人、地图、状态和关键字筛选。查看前置树、后续任务、目标、钥匙、奖励和 Wiki 图文攻略。点击配图可放大，点击地图名可跳到对应地图。状态可手动切换，自动补全默认关闭 |
| 清单 | 汇总未完成任务和未建成设施的物品需求。可填写已拥有数量、设置设施等级，或按来源勾选完成 |
| 藏身处利润 | 按设施、等级或物品筛选，查看原料来源、工具、手续费、出售渠道、净利润和每小时利润 |
| 邪教圈 | 按投入、奖励或时长检索内置配方，查看限制和随机奖励组 |
| 备忘录 | 文字自动保存，最多 4,000 字符。每种模式最多 100 种物品，每种 1–9,999 件，重复添加会累加 |
| 设置与数据 | 切换模式、刷新缓存、查看访问地址、退出登录、导出和导入 JSON 备份 |

PVP、PVE、赛季服分别保存任务、设施、库存、来源完成状态和物品备忘。文字备忘、地图设置和自定义标记共用。

### 查看地图与搜索定位

- **二维图与卫星图**　可按类别显示撤离点、转移点、门锁、开关、任务区域和自定义标记。点位数字表示附近的点位数量，彩色圆点表示混合类别。点开可查看详情。放大到 160% 后，空间足够时会显示单个撤离点、转移点、自定义标记和高亮任务的名称。
- **中文地标**　默认开启。概览显示核心区域，放大到 135% 增加主要建筑，220% 起增加房间与细分地点，相近标签自动避让。输入中文、英文或俗称，如海关的“大红厂”“堡垒”、储备站的“黑马”、海岸线的“疗养院”。搜索覆盖当前地图，跨楼层的同一地标优先显示当前层。选择地标会开启地标层、切换楼层并居中放大。在 3D 图中选择地标会跳转到二维图。
- **清晰增强与楼层聚焦**　清晰增强默认关闭，开启后单独调亮二维或卫星底图并增强对比度。切换到非地面楼层时底图变暗、楼层提亮，点击“聚焦楼层”即可把有效区域移到中央并缩放。手机顶部可直接切换底图和楼层，更多开关在“图层”中。
- **3D 地图与子视图**　13 张地图都有独立参考图入口。海关、塔科夫街区、立交桥、灯塔、海岸线、储备站、森林、中心区提供立体渲染图。工厂、迷宫、破冰船和码头提供高清标注图，实验室提供中文三层等距图。合计 16 张立体图、7 张标注图、1 张等距图，包含多语言主图及宿舍楼、商场内部、疗养院、地下掩体、火车站等详图。部分中文版本较早，版本差异可在图层面板查看。
- **标注范围**　3D 和参考图是可平移、缩放的静态整图，自带图例，不能旋转视角。每个子视图单独保存自定义标记。公开点位和中文地标按二维图、卫星图各自的投影显示，任务定位链接优先打开二维图的对应楼层。

### 继续上次的地图

服务在 SQLite 中记住上次使用的模式、地图和桌面设置栏的展开状态。每张地图分别保存底图、楼层或子视图、中文地标、清晰增强、六类点位的显示开关、选中的任务区域、缩放与中心位置。切换底图样式会打开该样式的默认视图，切换投影或独立整图会居中恢复到 100%，同一底图内切换透明楼层则沿用当前视口。切换地图后再回来，原来的视图仍会保留。“重置视图”只把当前地图恢复为 100% 并居中。标记只在创建时选择的地图、底图样式与楼层显示，编辑名称、备注和颜色会保留原坐标与创建时间。

地图操作停止约 400 毫秒后自动保存。若提示未保存，可在服务恢复后点击“重试”。打开或刷新同一服务的页面即可读取最新设置，已打开的页面不会被另一台设备强制切图。不同字段会合并，同一字段以最后保存的值为准。首次升级时，如果数据库还没有地图设置，会尝试迁移当前浏览器保存的旧模式与地图。

- `GET /api/config` 返回地图及离线地标。样式键为 `2d`、`satellite`、`3d`。按 `defaultLayerId` 选择默认层，二维和卫星图使用 `image` 叠加楼层 `overlay`，参考图使用当前 `layers[].image`。能力标志为 `supportsMarkers`、`supportsLandmarks`、`supportsPins`。地标按 `landmarks["地图ID/样式/楼层ID"]` 分组，同一 ID 可出现在多个楼层或投影中。
- `GET /api/state` 返回上次模式的进度、共享标记和 `settings`。传入 `?mode=pve` 等参数只读取指定模式的进度，不改变上次模式。
- `PUT /api/settings` 接收不超过 32 KiB 的 JSON。只需发送变化的字段。顶层支持 `mode`、`mapId`、`panelHidden` 和按地图 ID 索引的 `maps`。每张地图支持成对的 `style` 与 `layerId`、按类别开关的 `visible`、`showLandmarks`（默认 `true`）、`enhanceMap`（默认 `false`）、`taskId` 和 `viewport`。例如，储备站中文主图的选择为 `{"maps":{"reserve":{"style":"3d","layerId":"3d-zh"}}}`。缩放 `scale` 范围为 0.65–12，`offsetX` 和 `offsetY` 分别以缩放后的图宽和图高为单位，范围为 −0.5 至 0.5。这样在不同屏幕上仍能对准同一位置。

## 数据与计算

- 自带的地图和配方无需联网。市场、任务、公开点位、物品清单与制作数据首次加载需要访问 [tarkov.dev 的 JSON 服务](https://json.tarkov.dev/)。按 `regular`、`pve` 和 `pvp-season` 分模式读取，商人资料共用 `regular`。中文缺失时使用英文。各资源独立缓存 12 小时，同时最多发出两个请求。临时故障最多尝试四次，刷新会用 ETag 校验已有内容。上游不可用时会提示使用旧缓存或资料缺失。
- 跳蚤价优先采用正数最低报价，缺失时用 24 小时均价。商人报价按卢布比较。每格价值按跳蚤价和商人最高收购价中的高者除以占用格数计算。
- 制作成本取可用购买价中的较低值，工具不计入成本。出售净收入取商人收购总价和跳蚤扣费后收入中的较高值。缺少必要价格时显示“—”。估算未计入燃料、个人技能、商人解锁条件或价格波动。
- 同一任务重复要求同一物品时取最大数量，保留 FIR 要求，跳过可选目标。任选物品按一组计算，避免重复累加。缺口最低为零。FIR 物品的估价仅供参考。自动补全仅处理允许“完成”状态的前置关系。
- 地图点位取自公开地图与任务目标区域。底图、楼层和撤离条件可能与当前版本有差异。没有对应卫星素材时，卫星图选项不可用。

### 任务攻略（Wiki）

仅在打开任务详情时读取该任务的攻略。服务通过公开 MediaWiki API 优先查找[中文 Wiki](https://escapefromtarkov.fandom.com/zh/)，页面缺失、访问失败或没有有效攻略时自动回退到[英文 Wiki](https://escapefromtarkov.fandom.com/)。可点“查看攻略”跳到正文，点配图查看原图。Wiki 攻略可能与当前版本不同，请以游戏内任务为准。

- `GET /api/tasks/{taskId}/guide?mode=regular` 按模式和任务在 SQLite 缓存 24 小时。过期后下次打开才更新，失败时保留旧攻略并显示提示。“刷新攻略”使用 `&refresh=1`，只更新当前任务。启动、打开列表和刷新公共资料都不会预取攻略。
- 配图按需通过 `GET /api/wiki/image?url=...` 加载，按地址独立缓存 24 小时。只接收指定 Wiki 域名的 HTTPS 位图，单张最多 8 MiB，不跟随重定向。两种接口都受 `--token` 保护，缓存不进入个人备份。
- 攻略内容来自 Escape from Tarkov Wiki，遵循 [CC BY-NC-SA 4.0 许可协议](https://creativecommons.org/licenses/by-nc-sa/4.0/)。原文及贡献者记录可从攻略内的“Wiki 原文”查看，单独署名的素材以来源页为准。

### 资料加载失败时

- 先打开服务地址下的 `/api/config`。返回地图清单说明本机服务可达。启用令牌时，请先在同一地址登录。浏览器应从工具箱提供的地址打开页面，跨站写入会被拒绝。
- 市场、任务、设施、制作利润和公开点位共用 `GET /api/catalog?mode=regular`。手动刷新使用 `POST /api/refresh?mode=regular`。检查 `missing`、`stale` 和 `issues` 可区分缺失、沿用旧缓存及具体失败原因。设置页也会列出这些信息。
- 首次下载或手动刷新时，单次请求最长 60 秒，整批最长 120 秒。页面重新加载或切换模式不会中断已开始的公开缓存更新。服务停止时会取消下载。
- 若提示无法连接上游，在**运行 Go 服务的机器**检查 [公开资源目录](https://json.tarkov.dev/endpoints) 是否可达。需要代理时，在启动服务的终端设置 `HTTPS_PROXY`，并核对 `NO_PROXY`。程序不会更改系统代理或关闭 TLS 验证。

## 备份与恢复

在“设置与数据”中先导出 JSON，再在目标实例导入。备份包含所有模式的个人记录、文字备忘、地图设置与地图标记，不包含访问令牌或公开资料缓存。**导入会整体替换个人记录**，校验不通过或写入中断会保留原数据。旧版备份缺少 `settings` 时会保留目标实例已有的地图设置。备份含个人笔记，请妥善保管。

程序化访问可使用 `GET /api/backup/export` 和 `POST /api/backup/import`。导入使用 `Content-Type: application/json`，上限 16 MiB。启用令牌后，除 `POST /api/auth/login` 外的 `/api/` 接口需要请求头或有效的 HttpOnly 会话 Cookie。

## 从源码构建

前端使用 Vue 3 + TypeScript + Vite + UnoCSS。页面和共享组件使用 `<script setup lang="ts">`，主题色、字体、响应式断点和常用样式集中在 `web/uno.config.ts`。Vite 将构建结果写入 `internal/app/webdist`，Go 通过 `//go:embed` 把页面、脚本和样式打进同一个可执行文件。

需要 Go 1.26、Node.js 24、npm 和支持 POSIX 命令的 Make 环境。首次构建需要下载依赖。运行成品无需安装这些工具或单独安装数据库。

```sh
make test build
./bin/tarkov-toolbox --open
```

| 命令 | 作用 |
| --- | --- |
| `make build-web` | 按锁文件安装依赖，用 `vue-tsc --noEmit` 检查单文件组件和 TypeScript，再由 Vite 构建 |
| `make build` | 构建前端并以 `CGO_ENABLED=0` 编译单个可执行文件到 `bin/` |
| `make test` | 构建前端，离线验证 API 客户端、开发代理、地图交互逻辑、数据筛选和 Go 服务，并运行 `go vet ./...` |
| `make dev` | 构建内置界面并启动本地 Go 服务。可传 `ARGS="--db ./data/dev.db"` |
| `make clean` | 删除本项目的可执行文件及生成的网页资源，保留个人数据库 |

不使用 Make 时，在项目根目录执行下列命令。Windows PowerShell 可先设置 `$env:CGO_ENABLED = "0"`，再运行相同的 npm 和 Go 命令，输出文件名加 `.exe`。

```sh
cd web
npm ci
npm run build
npm test
cd ..
export CGO_ENABLED=0
go test ./...
go build -trimpath -ldflags="-s -w" -o tarkov-toolbox ./cmd/tarkov-toolbox
```

### 前端热更新开发

首次开发先在项目根目录运行 `npm --prefix web ci` 安装前端依赖。之后执行 `cd web && npm run dev`，打开 Vite 输出的地址（默认 `http://127.0.0.1:5173/`）。

`npm run dev` 会先检查 `127.0.0.1:8080`。已有服务时直接复用，端口空闲时自动编译并启动 Go 后端，等接口就绪后再启动 Vite。无需提前构建前端。按 Ctrl+C 或退出 Vite 时，只会停止本次自动启动的后端，并清理临时可执行文件。

- 用 `TOOLBOX_PORT=9090 npm run dev` 同时更改后端和代理端口（PowerShell 先设置 `$env:TOOLBOX_PORT = "9090"`）。Vite 参数可通过 `npm run dev -- --port 5174` 传入。
- 用 `npm run dev:web` 单独启动 Vite。若开发页提示无法连接 Go 服务，可在项目根目录运行 `make dev` 或已构建的 `./bin/tarkov-toolbox`，然后点击“重试”。

除开发端口检查 `GET /api/dev-status` 外，Vite 将 `/api` 和 `/maps` 转发到同一台机器的 Go 服务，保留浏览器请求的 Host（`changeOrigin: false`），以便 Go 校验同源写入。代理连接被拒绝时返回带启动提示的 HTTP 502。可以运行 `npm run typecheck` 单独检查类型。修改界面后重新执行 `make build`，新界面才会进入可执行文件。自动化测试用模拟公开数据，无需访问第三方服务。

## 使用边界与署名

本项目是独立的非官方资料手册，只使用内置资料、公开数据和用户手动录入的内容，与游戏没有交互。资料可能过时，工具的使用仍应遵守游戏官方的现行规则。项目不代表官方认可，也不作风险保证。

部分二维地图来自 [The Hideout](https://github.com/the-hideout/tarkov-dev-svg-maps)，23 张独立参考图来自 [RE3MR](https://reemr.se/)，这些地图适用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)。[实验室中文等距图](https://escapefromtarkov.fandom.com/zh/wiki/File:The_Lab_Map_Chinese.png)的单图授权未明确，分发前请核实。303 条地标坐标来自 [tarkov.dev 的 maps.json](https://github.com/the-hideout/tarkov-dev/blob/c8d6b092b3d5ce984eada66be4f48d8e52358668/src/data/maps.json)（MIT）。地图、配方和软件依赖的来源及许可详见 [第三方声明](THIRD_PARTY_NOTICES.md)。

## 纯静态版

在仓库根目录运行 `make build-static`，或在 `web` 目录运行 `npm ci && npm run build:static`。将生成的 `web/dist` 交给静态托管服务即可。开发时在 `web` 运行 `npm run dev:static`。这两种用法都无需 Go 或 D1。

个人数据仅保存在当前浏览器、当前站点的 `localStorage` 中。清除网站数据或更换域名、浏览器、设备前请先导出 JSON。纯静态部署请直接发布 `build:static` 生成的目录。

## Cloudflare Workers + D1 多设备云端同步

同一个 D1 数据库保存一份共享的个人资料，适合个人在多台设备间使用。**未启用令牌时，任何能访问站点的人都能读写、导出和替换整份资料。** 公网使用建议先设置访问令牌，再绑定真实数据。

- [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/) 提供网页、地图和离线 JSON。`/api/*` 优先交给 Worker，其他导航使用单页应用回退。
- Worker 只处理鉴权、个人记录和 v1 备份。`GET /api/config` 返回 `protected`、`storage: "d1"` 和当前站点地址，前端鉴权成功后再从 `/data/` 合并地图与地标。没有绑定 `DB` 时，接口返回 HTTP 503，页面不会自动切换到本机数据。
- 云端版和纯静态版都由浏览器匿名访问 json.tarkov.dev 和 Wiki，分别使用 IndexedDB 缓存 12 小时和 24 小时。跨域或网络限制可能影响公开资料。清单、任务前置和互斥关系由浏览器结合当前进度计算，相关任务一次性写入 D1。Worker 不下载或解析公开数据集。
- 修改会写入云端。其他设备打开或刷新页面，或在“设置与数据”点击“立即同步云端”，即可读到最新状态。该按钮先保存未提交的备忘和地图设置。不同条目独立保存，地图设置按字段合并，同一条目的冲突以最后一次写入为准。已打开的页面不会实时推送更新。

### 1. 在 Cloudflare 设置数据库和访问保护

在 Cloudflare Dashboard 的 **Storage & Databases → D1 SQL Database** 创建或选择专用数据库，记下 Database ID（UUID）和库名。Fork 后使用自己账号的数据库，无需把 ID 写入 `wrangler.jsonc`。默认 Worker 名称为 `tarkov-tools`，如需改名，请同步修改 `wrangler.jsonc` 中的 `name`。

在 **Workers & Pages → 你的 Worker → Settings** 分别设置运行时和构建时配置。已有站点请先保存并核对这些值，再推送改动。

| 位置 | 配置项 | 值 |
| --- | --- | --- |
| Variables and Secrets | `TOOLBOX_TOKEN`（类型选 Secret） | 自己生成的高强度访问令牌，公网部署前设置 |
| Build → Build variables and secrets | `D1_DATABASE_ID` | 自己的 Database ID，必填 |
| Build → Build variables and secrets | `D1_DATABASE_NAME` | 数据库名称，默认 `tarkov-tools`，使用其他名称时填写 |
| Build → Build configuration | Root directory | 仓库根目录 |
| Build → Build configuration | Build command | `node ./web/scripts/build-cf.mjs` |
| Build → Build configuration | Deploy command | `npx wrangler deploy` |

[构建变量](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/#build-variables-and-secrets)仅供构建和部署使用。`TOOLBOX_TOKEN` 应保存为 [Worker 运行时 Secret](https://developers.cloudflare.com/workers/configuration/secrets/)，不要放入构建变量、Git、`VITE_*` 或网址。也可以在已登录的终端执行 `npx wrangler secret put TOOLBOX_TOKEN` 并按提示输入。设置 Secret 会发布新版本。登录会话使用签名 HttpOnly Cookie，有效期 24 小时。退出会清除当前浏览器的 Cookie，更换 Secret 可使此前签发的会话失效。程序访问可使用 `X-Access-Token`。写入请求中的 `Origin` 和 `Sec-Fetch-Site` 必须符合同源要求。

### 2. 构建、部署和验证

**Build command 不能留空。** 根配置没有 `build.command`，单独运行 `npx wrangler deploy` 不会构建前端或注入 D1。干净的工作区会缺少 `web/dist`，已有产物则可能发布旧前端或丢失 `DB` 绑定。其他 CI 也要在同一工作区依次执行上表的两条命令。

构建脚本在缺少依赖时运行 `npm ci`，再在 `web` 运行 `npm run build:cf`，生成含地图、离线数据和 `_headers` 的 `web/dist`。脚本根据 `D1_DATABASE_ID` 生成 [Wrangler 重定向配置](https://developers.cloudflare.com/workers/wrangler/configuration/#generated-wrangler-configuration)，将数据库绑定到 `DB`。生成的 `.wrangler/deploy/` 已被 Git 忽略。每次构建先清除旧重定向，非法 UUID 会中止构建。未提供 ID 时，本地只构建前端，Workers Builds 会停止发布。

在仓库根目录使用 Node.js 24 和 Wrangler 4。若要本地验证，先在当前终端设置环境变量，再执行构建和干跑。

```sh
export D1_DATABASE_ID='<自己的 D1 Database ID>'
# export D1_DATABASE_NAME='my-database'  # 库名不是 tarkov-tools 时设置
node ./web/scripts/build-cf.mjs && npx wrangler deploy --dry-run
```

确认输出包含 `Using redirected Wrangler configuration` 和对应库名的 `env.DB`。本地也可用 `make build-cf` 构建。需要从本机发布时，先用 `npx wrangler whoami` 核对账号，再执行 `make deploy-cf`，它会重新构建并检查绑定配置后部署。

首版 `migrations/0001_init.sql` 建立四张个人数据表。Worker 首次使用数据库时也会幂等建表，保留已有记录。要跟踪迁移版本或应用后续[数据库迁移](https://developers.cloudflare.com/d1/reference/migrations/)，先用目标库的环境变量构建，核对账号和库名，再显式指定生成配置。D1 迁移命令不会自动跟随部署重定向。

```sh
npx wrangler d1 migrations apply DB --remote --config .wrangler/deploy/wrangler.json
```

在 **Settings → Domains & Routes** 确认站点地址或配置[自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)。在未登录的浏览器通过 HTTPS 打开站点，应先看到令牌输入页。登录后确认设置页显示“已登录 · 令牌保护已启用”和“Cloudflare D1 云端同步”，再用两台设备同步一条测试备忘。

### 3. 迁移已有数据

先在目标站点导出云端备份。若当前浏览器曾在同一来源使用纯静态版，设置页会检测 `tarkov-toolbox:v1`。点击“将本机旧数据导入云端 D1”并确认后，会整体替换云端记录，保留本机原数据。不同域名、浏览器或 Go 版之间请使用“导出 JSON”和“导入备份”。

导入前会校验整个文件，写入在一次 [D1 批处理事务](https://developers.cloudflare.com/d1/worker-api/d1-database/) 内完成。旧版备份没有 `settings` 时保留云端设置，缺少 `profile` 时补入默认角色。导入上限为 16 MiB。大批量导入仍受 [D1 平台限制](https://developers.cloudflare.com/d1/platform/limits/) 和账户用量约束。

### 4. 本地调试

仅在本地调试时无需线上 ID。复制根目录的 `wrangler.jsonc` 为 Git 已忽略的 `wrangler.local.jsonc`，在副本的 `"assets"` 字段前添加以下绑定。

```jsonc
"d1_databases": [{ "binding": "DB", "database_name": "tarkov-tools-local" }],
```

在仓库根目录构建并使用独立的本地模拟库。以下命令不会写入线上 D1。

```sh
D1_DATABASE_ID='' node ./web/scripts/build-cf.mjs
npx wrangler d1 migrations apply DB --local --config wrangler.local.jsonc
npx wrangler dev --local --config wrangler.local.jsonc
```

打开 `http://127.0.0.1:8787` 测试完整构建。需要前端热更新时，另开终端在 `web` 运行 `npm run dev:cf`，使用 Vite 输出的地址。Vite 本地提供地图和 JSON，保留浏览器 Host 将 `/api` 代理到 `127.0.0.1:8787`。可在根目录未入库的 `.dev.vars` 设置仅供本地使用的 `TOOLBOX_TOKEN`。

`npm --prefix web run typecheck` 会检查 Vue 和 Worker 类型。`npm --prefix web test` 使用 Node 内置 SQLite 验证 SQL 和事务，并在安装了 Go 时启动临时的 Go SQLite 服务验证备份互通。原有 `npm --prefix web run build` 仍生成 Go 内嵌资源。

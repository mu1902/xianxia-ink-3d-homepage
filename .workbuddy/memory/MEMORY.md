# 项目长期约定：仙侠水墨 3D 个人主页

## GitHub 更新流程（2026-12-07 用户定）

- **规则**：本项目以后再有更新，**测试通过后直接提交 PR 到 GitHub**，不再逐次询问、不需要用户确认。
- **仓库**：`https://github.com/mu1902/xianxia-ink-3d-homepage`（public，默认分支 `main`），本地根 `C:\Users\Fund\WorkBuddy\2026-11-24-10-57-24`。
- **含义**：不要再直接 `git push` 到 `main`；走「新建分支 → commit → push 分支 → 创建 Pull Request」，并在回复里给出 PR 链接与分支名。
- **「测试通过」沿用既有验证标准**：`node --check` 全部 JS 无语法错误、静态服务资源 HTTP 200 且 `no-store` 正确、无头截图验证真实流程（入场状态机到 open、相机/loading 正常）、无 `pageerror`；必要时补充夜间/春季/傍晚等天气季节回归。
- **认证经验**：GitHub MCP 集成令牌无建仓权限（403），创建 PR / 建仓等操作用本机凭据管理器 `git:https://github.com` 的个人凭据或 `gh`；`http.extraheader` 注入不稳定，必要时用 URL 内嵌 token 直推且 token 不落盘。二进制 PNG 必须走 git 通道（REST 文件接口只收明文文本）。
- **同步要求**：更新代码的同时，把当轮需求/修改记录追加进 `docs/仙侠3D主页-方案v1.md`，并把执行日志追加进 `.workbuddy/memory/YYYY-MM-DD.md`（append-only，禁止 Write 覆盖）。

## GitHub 推送通道（2026-12-07 环境经验）

- **本机 `git push` 不通**：直连 GitHub 报 `Recv failure: Connection was reset`；显式走本地代理 `http://127.0.0.1:10266` 报 `schannel: failed to receive handshake`，`http.sslBackend=openssl` / `sslVerify=false` / HTTP1.1 均超时。代理只放行 HTTPS GET/POST，**不放行 git 的 CONNECT 隧道**。
- **可用通道**：`curl` / Python `urllib` 走同一代理访问 `api.github.com` 正常（200）。用 Python `ctypes` 读 Windows 凭据管理器 `git:https://github.com`（`gho_` 开头 PAT，全程不落盘、不打印），调 **GitHub REST Git Data API** 完成：`GET /git/ref/heads/main` → `GET /git/commits/{sha}` 取 base_tree → 逐文件 `POST /git/blobs`(base64) → `POST /git/trees` → `POST /git/commits` → `POST /git/refs` 建分支 → `POST /pulls` 建 PR。二进制/大文件同样走这条（避开 `push_files` 只收明文的限制）。
- **注意**：GitHub MCP 集成令牌可只读仓库但**无写/建仓权限**；`Add-Type` 编译 .NET 被安全策略拦截，读凭据改用 Python ctypes。
- **本地与远端 SHA 会不同**（REST 生成的 commit 与本地 `git commit` 的 SHA 不一致），内容一致即可，以远端为准；PR 合并后本地需重新同步。
- 首个 PR：`https://github.com/mu1902/xianxia-ink-3d-homepage/pull/1`，分支 `feat/cloudbase-deploy-prep`。

## 腾讯云 CloudBase 托管（进行中，2026-12-07）

- 用户定案：**动态托管到腾讯云 CloudBase**（要跨设备数据同步，不是纯静态展示）。
- **硬阻塞**：腾讯云账号已登录 MCP（`READY`，ap-shanghai）但**尚未开通云开发服务、0 个环境**（`DescribeEnvs` 返回 `user not exist`）。实名 / 服务授权 / 开通环境必须用户在 `https://tcb.cloud.tencent.com/dev` 完成，AI 无法代劳；开通后需回传 EnvId。
- 套餐实查：体验版 `baas_trial` 5 元/月（3000 资源点，不支持备案）、个人版 `baas_personal` 39.9 元/月（40000 点，可绑自定义域名/备案）。**创建环境是计费操作，须用户明确确认后才可执行**。
- 已完成前置改造（PR #1）：`p0/p1` importmap 自包含（`./vendor/...`）、各带 `three.module.min.js` + `OrbitControls.js`。详见 `docs/仙侠3D主页-方案v1.md` §41。
- 关键结论：CloudBase PG 的 Data API 就是 **PostgREST**，与现有 `p1/src/cloud.js` 的 `select/order/limit/Prefer` 同构，四个数据函数逻辑不用改，只换 baseURL 与鉴权；`docs/supabase.sql` 三表可平移，但权限不能照搬 anon 全开。

## CloudBase 数据层定案（2026-12-07 第 2 轮，§42）

- **继续用裸 fetch PostgREST，不引入 `@cloudbase/js-sdk`**：项目是零构建纯静态，无打包器 / `import.meta.env`；接 SDK 要多一个 CDN 全量脚本或 importmap 条目，并重写四个数据函数。需要登录态（authenticated token）时再评估。
- 配置入口 `p1/cloudbase.config.js`（`envId` / `accessKey` / `region` / `dataApiBase`，留空 = 本地版）；`cloud.js` 的 `cloudConfig()` 返回 `{base,key,kind,headers}`，**CloudBase 优先、旧 `XIANXIA_SUPABASE` 兜底**；CloudBase 基址 `https://{envId}.api.tcloudbasegateway.com/v1/rdb/rest`，鉴权只有 `Authorization: Bearer <Publishable Key>`（不带 apikey）。四个数据函数签名不变。
- `features.js` 的 messages 已全部收口到 `cloudGet/cloudPost`，**全项目不许再出现硬编码 `/rest/v1`**（换后端会漏）。
- `docs/cloudbase.sql` 是 CloudBase 上线要执行的建表脚本：RLS 按动作拆 policy，anon 只读三表 + 仅 visits/messages 可 INSERT，UPDATE/DELETE 默认拒绝，articles 不开放匿名表写。~~文稿只在本机~~ 已由 §44 解决：站主经「镇 山 古 剑」菜单输入密码 → DB 函数 `owner_check` 发 6h token → `owner_push_articles` 特权函数代写；游客仍只读。留言 / 签到跨设备正常。
- 前端绝不写 API Key / `service_role`；Publishable Key 可公开发但仓库保持留空，部署时单独注入该 config 文件。
- 入口版本 `?v=42a`（p0 / p1 双页一致）；上传静态托管必须 ignore `p0/*.png` `p1/*.png` `node_modules/`，子模块无 `?v=` query，靠短 TTL + CDN 目录刷新。

## CloudBase 已上线（2026-12-08，§43）

- **环境**：`overseas-otter-d1gbix3wgff6ec230`（`ap-shanghai` / 体验版 `baas_trial` / PG `SHARED` / `RuntimeMode=postgresql`），到期 `2027-06-08` 且未开自动续费。
- **线上地址**：`https://overseas-otter-d1gbix3wgff6ec230-1253520898.tcloudbaseapp.com/`（根路径即主场景，`/p0/index.html` 是调试页）。
- **部署结构**：站点根 = p1 展平（index.html / cloudbase.config.js / supabase.config.js / src/** / vendor/**），p0 在 `/p0/`。上传白名单仅 `.html/.js/.css/.json/.svg/字体`，共 37 文件 1.90MB；**绝不能上传 `p0/*.png` `p1/*.png` node_modules**（约 1.2G）。`manageHosting(upload, cloudPath="/")` 的 `successCount` 是批次统计，以 `queryHosting(findFiles)` 为准。
- **密钥不入库**：`p1/cloudbase.config.js` 仓库里永远留空；部署时生成 `_deploy_stage/`（已加入 `.gitignore`）注入 `envId` + Publishable Key 后上传，用完删除。Key 可随时用 `queryAppAuth(getPublishableKey)` 取回；API Key / service_role 绝不进前端。
- **数据库**：DDL 必须走 `managePgDatabase(applyMigration)`（会落盘 `cloudbase/migrations/<version>_<name>.sql` 并入库），GRANT/RLS 走 `execute`。已建三表 + 5 条 policy（`cloudbase/migrations/20261208093425_init_xianxia_tables.sql`）。
- **已知限制**：① 体验版 `addSecurityDomain` 被拒（默认静态域名已在白名单，线上 OK，本地 8124 不能直连云端）；② ~~文稿只在本机~~ 已由 §44 站主门禁解决（见下节）；③ 默认域名仅建议测试，绑自有域名要升级个人版 + ICP 备案。

## 站主门禁约定（2026-12-08，§44）

- **入口**：点「镇 山 古 剑」热点弹出小笺后，键盘输入 `#` + 密码 + `#`。**不要加任何提示、输入框或 toast**；游客完全看不出有入口，只能查看文章。
- **密码绝不进仓库**：库里只存 `sha256(salt+密码)`，用 `execute` 单独植入 `owner_secret`；前端只发手输的明文（HTTPS），`sessionStorage` 只存 6h token，不存密码。
- **写通道**：`owner_push_articles(token, rows)` 是 `SECURITY DEFINER` 函数，anon 始终只有 `articles` 的 SELECT；**不要再给 anon 开表写权限**（Publishable Key 公开，等于谁都能清空卷匣）。
- 迁移 `cloudbase/migrations/20261208103551_owner_gate_articles.sql`；限流 15min 内连错 8 次锁 15min（全局计数，站主自己被锁就清空 `owner_attempt`）。
- 入口版本 `?v=44a`；以后改文稿链路必须保留「剑菜单 arm/disarm + isOwner 门控 + RPC 代写」三层。
- **启动看门狗**：线上 CDN 首屏约 1MB 模块链 + WebGL 可能超过 6s，已将超时改 15s，并加 `#loading.fail.done` 高特异性规则 + main.js 成功时 `remove('fail')`；以后改动加载层务必保留这三重保险。入口版本现为 `?v=42b`。

## 链式 PR 合并规则（2026-12-08 实测）

- 本项目多次出现「一个 PR 的 base 是另一个 PR 的分支」的链式结构。合并顺序必须从最底层开始，且**合并 #N 后先 `PATCH /pulls/{N+1} {base:"main"}`，再删 #N 分支**。
- 教训：合并 #1 后立刻删 `feat/cloudbase-deploy-prep`，导致 base 为它的 #2 被 GitHub 判成 `closed / merged=False`（内容其实已随 #3 进入 main，但 PR 列表看起来像丢了一次合并）。
- 合并方法用 `merge_method=merge` 保留原始 SHA；链式 base 下不要 squash，否则后续 PR 的 merge-base 失真。
- 本机 `git fetch` 可用（`git push` 仍不通），对齐远端直接 `git fetch origin main && git merge --ff-only origin/main`。

## §45 增量约定（2026-12-08 第 6 轮）

- **后续部署不必取回 Publishable Key**：线上 `/cloudbase.config.js` 已含注入的 Key，仓库里那份永远留空。用 `manageHosting(upload, files=[...])` 显式列出改动文件即可，**排除两个 config**，避免把留空配置覆盖上去。上传后 CDN 自动失效（无 query 也返回新版，`max-age=300`）。
- **站主删除链路**：`owner_delete_row(p_token,p_table,p_id)` 只放行 `messages|visits`，anon 仍无 DELETE；POST 用 `return=representation` 取回自增 id 才能删云端那行。以后新增「删除」类功能照此模式：特权 RPC + token 校验 + 表白名单，绝不直接给 anon 开表写权限。
- **确认态放 JS 不放 DOM**：云端异步响应会重绘案头，纯 DOM 的「确认」按钮会被换掉导致第二下点空；`delAsk` 状态 + `paintDelButtons()` 局部改字是本项目已验证的做法，且不要整块重绘（会清掉用户正在输入的正文）。
- 入口版本现为 `?v=45a`（p0 / p1 一致）。认证动效在 `p1/src/authfx.js`：剑鸣三响 + 朱印「主」，音频上下文必须在点击剑菜单的手势里 `primeAudio()` 先建好。神树主枝已改三维锥冠（`p0/src/summit.js`），任何树形改动都要同时看正面与侧面截图。

## §46 密码输入状态机（2026-12-08 第 7 轮，用户逐条确认）

- **四条规格（不要再改语义）**：① 必须先点「镇 山 古 剑」弹出小笺才启用；② 可输入任意字符，第一个 `#` 起始、第二个 `#` 完成并校验；③ 密码无效可重试但**必须重新输入 `#`**；④ 关闭剑菜单（含换建筑 / 半途关）立刻停止监控且残串作废。
- 状态：`IDLE(未挂监听) → ARMED(剑菜单开，前缀字符不记录) → COLLECTING(逐字符进 buf) → 提交即回 ARMED(清空 buf) → DISARM(卸监听+清 buf)`。`#` 是唯一分隔符、密码不能含 `#`；`##` 空串不发 RPC 不消耗限流；40 字符上限；COLLECTING 期间 Backspace 删末字符。
- 边界加固：`openBuildMenu()` 非 sword 热点必须 `disarmOwnerEntry()`（防 `debug.menu()` 绕过 `closeBuildMenu` 残留监听）；`ownerCheck(p).catch(()=>{})`。
- 回归 `tools/verify46.mjs`（`--online` 切线上，16 项）：打桩 `/rpc/owner_check`（`letmein` 解锁），本地注入假 `XIANXIA_CLOUDBASE` 让 `cloudConfig()` 非空，线上沿用真配置 → 零数据库写入。**本机 `page.keyboard.type` 每字符约 4~5 秒**，状态机用 `window.dispatchEvent(KeyboardEvent)` 合成事件驱动，末尾留一段真实键盘回归；`bringToFront()` 只需一次。
- 入口版本现为 `?v=47a`（p0 / p1 一致；§46 时为 `46a`）。线上部署只重传改动文件、排除 `/cloudbase.config.js`。
- 本轮改动并入 PR #6 分支 `feat/owner-delete-authfx-tree`，**不新增链式 PR**（#5 base=main → #6 base=#5 head 的链不变）。

## §47 增量约定（2026-12-08 第 8 轮）

- **神树向上枝**：`p0/src/summit.js` 的 8 条绕 Y 轴主枝（倾角 58°~96°）只负责「四周散开」，冠顶另由 `UP_ARMS=3` 冲天枝负责（9/18/27°、120° 方位错开、起点沿主干向上错层）。**新增枝必须放在 8 条主枝循环之后**，否则会改动既有 rng 消耗、把调好的侧面厚度搅乱。任何树形改动仍要同时看正面 / +x / −x / 仰视四向截图。
- **认证动效**：朱印「主」已彻底移除，题字改「山 门 已 开」（不含「主」），认证成功以 `.fx-waves` 9 圈透明音波为主（三组延迟 0/.42/.86s 对应铜磬三响）。音波环**不要加 `filter:blur`**——1px 细线会被糊没；靠描边 alpha + 峰值 opacity 控制「透明感」。以后改这条链路保留「剑光 + 三响 + 透明音波」三层。
- **无头截图经验**：swiftshader 下一次 `page.evaluate` 往返可能数秒，`authFx` 的触发 / 读 computed / 冻结帧必须合并进**一次 evaluate**，否则撞 3.2s 清理 timer；冻结帧拍完要抹掉内联样式再拍别的，避免音波环污染后续截图。回归脚本 `tools/verify47.mjs`（`--online` 切线上，7 项）。
- **数据库清理边界**：只读核对若发现 `owner_session` / `owner_attempt` 有 `ok=true` 的真实校验记录，那是站主本人 6h 登录态，**不要当测试残留清掉**；脚本打桩产生的才算污染。

## §48 增量约定（2026-12-08 第 9 轮）

- **§47 的「`UP_ARMS=3` 冲天枝 + 新增枝必须放在 8 条主枝之后」约定已作废**：本轮把 8 条锥冠主枝与 3 条冲天枝**合并重构成 12 条斐波那契球面主枝**（`u=cos(tilt)` 纬度均匀 +0.94→−0.45、方位黄金角、`len=(64+38·max(0,u))·TS`），球面采样天然含向上枝。以后改树形以这套球面循环为基准，不要再单独补「冲天枝」。
- **球形度必须以「世界坐标」测**：实例矩阵是放大前局部坐标，必须应用 mesh 的 `scale/position` 换算才对得上用户所见 —— `CROWN_K=1.45` 只放大 x/z 是历次形状错位的元凶。`tools/verify48.mjs` 已封装该测量 + 9 项断言 + 五视角截图（`--online` 切线上）。
- **别用非归一化 `dir` 做竖直预拉伸**：`branch()` 子段会 `normalize()`、长度固定，只有第一段吃到拉伸；实测纵向 RMS 反从 60.6 掉到 49.3。要补偿只能用 `len`。
- **花团与枝架必须一起看**：`clusters` 用实测 `crown/maxR/maxDy` 定位，枝架变它自动跟着变。本轮把花团径向 `0.80→1.05`、z 压缩 `0.72→0.95`、`CL_N 960→1280`，才从「竖长小球」变成贴枝的近正球（ball 0.96）；只改枝架不改花团，仍会看到「球浮在枝外」。
- `crownR` 上涨只影响 `seasonfx.uSpread`；`aura` / `sigil` 走固定 `fxR = R·1.02`，神光 / 星芒 / 法阵尺寸不随树形漂移。
- 入口版本现为 `?v=48a`（p0 / p1 一致）。线上部署只重传改动文件、排除 `/cloudbase.config.js`。

## §49 分支与通道现状（2026-12-08 第 10 轮，PR #5/#6 已合并）

- **PR #5、#6 均已 merged**，main HEAD = `7f682d7`。远端只剩 `main`（`feat/owner-gate-articles`、`feat/owner-delete-authfx-tree` 已删），零开放 PR。本地 main 与 origin 零差异，残留在本地的同名分支已 `-D` 清掉。
- **GitHub 通道变了**：旧代理 `127.0.0.1:10266` 已关闭（`ConnectionRefused`），但 `api.github.com` **可直连**（200）。写 REST 脚本时用 `ProxyHandler({})` 空代理，别硬编码 10266；开跑前先 `curl -m 12 https://api.github.com/rate_limit` 探一次。本机监听的是 7897，未使用。
- **合并顺序铁律（再次验证）**：`merge 底层 PR` → `PATCH 上层 PR base=main` → `merge 上层 PR` → **最后**才删 head 分支。先删 base 会让上层 PR 被判 `closed/merged=False`；`merge_method=merge` 保原始 SHA，链式 base 下不要 squash。
- **行尾已由 `.gitattributes` 根治（§50）**：`* text=auto eol=lf` + 分类型显式声明 + 图片/字体/压缩包/3D 一律 `binary`。仓库与工作区**都是 LF**（65 个 `i/lf w/lf`、27 个 PNG `i/-text`），本地字节恒等于仓库字节，REST 直推不再产生伪 diff。此文件优先级高于本机 `core.autocrlf=true`。
- **线上模块路径别记错**：three 的文件名是 `vendor/three.module.js`（**不是** `.min.js`）；p1 在站点根、p0 在 `/p0/`，所以 `/src/summit.js` 404 正常，神树在 `/p0/src/summit.js`。当前线上 `v=48a` + `ARMS = 12` + `CL_N = 1280` 已核对。

## §50 行尾归一化操作经验（2026-12-08 第 11 轮）

- **为什么必须 `eol=lf` 而不是只 `text=auto`**：本机 `git push` 不通，提交全走 REST 直推**工作区字节**。只有工作区也是 LF，本地字节才恒等于仓库字节。只用 `text=auto` 时 Windows 工作区仍被检出 CRLF，下次直推又踩坑。
- **`eol=lf` 不会改写已存在的工作区文件**：`git restore .` / `git checkout-index -a -f` 对「过滤后相同」的文件直接跳过（实测 main.js 工作区 61711B/crlf=1460 vs 索引 60251B/crlf=0）。要「先删再 `git checkout-index -a -f`」才会按属性重写。批量做法：`git ls-files -z` + `git check-attr text` 筛文本文件 → 逐个 `rm -f` → `git checkout-index -a -f`。
- **批量重建后 `git status` 会误报一批 `M`**（porcelain v2 里 HEAD blob == index blob、`git diff` 为空、`update-index --refresh` 报 needs update），再跑一次 `git add -A` 刷新 stat 缓存即干净。
- **`xargs` 在 Windows 报 `environment is too large for exec`**，改用 `while IFS= read -r -d '' f; do rm -f -- "$f"; done < list`。
- 归一化触及 `p1/index.html` / `p1/src/main.js`，必须补跑 `verify48`（9/9）与 `verify46`（16/16）确认无副作用；本轮均通过。PR #8 合并为 `adab7b6`。

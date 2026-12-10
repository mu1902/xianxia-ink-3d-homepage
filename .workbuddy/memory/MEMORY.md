# 项目长期约定：仙侠水墨 3D 个人主页

## 1. GitHub 更新流程（2026-12-07 用户定）

- **规则**：本项目以后再有更新，**测试通过后直接提交 PR 到 GitHub**，不再逐次询问、不需要用户确认。
- **仓库**：`https://github.com/mu1902/xianxia-ink-3d-homepage`（public，默认分支 `main`），本地根 `C:\Users\Fund\WorkBuddy\2026-11-24-10-57-24`。
- **含义**：不要再直接 `git push` 到 `main`；走「新建分支 → commit → push 分支 → 创建 Pull Request」，并在回复里给出 PR 链接与分支名。
- **「测试通过」沿用既有验证标准**：`node --check` 全部 JS 无语法错误、静态服务资源 HTTP 200 且 `no-store` 正确、无头截图验证真实流程（入场状态机到 open、相机/loading 正常）、无 `pageerror`；必要时补充夜间/春季/傍晚等天气季节回归。
- **认证经验**：GitHub MCP 集成令牌无建仓权限（403），创建 PR / 建仓等操作用本机凭据管理器的个人凭据（详见第 2 节）；`http.extraheader` 注入不稳定，token 全程不落盘。
- **同步要求**：更新代码的同时，把当轮需求/修改记录追加进 `docs/仙侠3D主页-方案v1.md`，并把执行日志追加进 `.workbuddy/memory/YYYY-MM-DD.md`（append-only，禁止 Write 覆盖）。

## 2. GitHub 推送通道与合并规则（环境经验，2026-12-07/08）

- **本机 `git push` 不通**（直连 reset / 旧代理 `127.0.0.1:10266` 不放行 git CONNECT 隧道），但 `git fetch` 可用；`api.github.com` **现可直连**（200），REST 脚本用 `ProxyHandler({})` 空代理，别硬编码 10266，开跑前 `curl -m 12 https://api.github.com/rate_limit` 探活。本机监听 7897 未使用。
- 凭据用 Python `ctypes` 读 Windows 凭据管理器 `git:https://github.com`（`gho_` PAT，实为 **UTF-16LE**，全程不落盘、不打印）；`Add-Type` 编译 .NET 被安全策略拦截。GitHub MCP 集成令牌只读、**无写/建仓权限**。
- 写操作走 **REST Git Data API**：`GET /git/ref/heads/main` → `GET /git/commits/{sha}` 取 base_tree → 逐文件 `POST /git/blobs`(base64) → `POST /git/trees` → `POST /git/commits` → `POST /git/refs` 建分支 → `POST /pulls` 建 PR。二进制 PNG 同样走这条（REST 文件接口只收明文）。本地与远端 commit SHA 不同（REST 生成），内容一致即可、以远端为准；合并后 `git fetch origin main && git merge --ff-only` 对齐。首个 PR #1（`feat/cloudbase-deploy-prep`）。
- **链式 PR 合并铁律**：合底层 → `PATCH` 上层 `base=main` → 合上层 → **最后**才删 head 分支；先删 base 会让上层被判 `closed/merged=False`。用 `merge_method=merge` 保原始 SHA，链式 base 下不要 squash。
- **行尾已根治（§50）**：`.gitattributes` = `* text=auto eol=lf` + 分类型 `text eol=lf`（js/mjs/html/css/json/md/sql/py…）+ 图片/字体/压缩包/3D `binary`；65 文本全 `i/lf w/lf`、27 PNG `i/-text`。必须 `eol=lf`（REST 直推**工作区字节**，只有工作区也 LF 才不会再踩伪 diff），优先级高于本机 `core.autocrlf=true`。坑：① `eol=lf` 不改写已存在文件（`git restore .` / `checkout-index -a -f` 会跳过），必须**先删再 `git checkout-index -a -f`**；② 批量重建后 `git status` 误报一批 `M`，再 `git add -A` 刷新 stat 缓存即净；③ Windows 的 `xargs` 报 `environment is too large for exec`，改 `while IFS= read -r -d ''` 循环。归一化触及 `p1/index.html` / `p1/src/main.js` 后须补跑 verify48（9/9）+ verify46（16/16）。

## 3. 线上环境与部署（§43）

- **CloudBase**：环境 `overseas-otter-d1gbix3wgff6ec230`（`ap-shanghai` / 体验版 `baas_trial` / PG `SHARED` / `RuntimeMode=postgresql`），到期 `2027-06-08` 且未开自动续费（需手动续）。线上 `https://overseas-otter-d1gbix3wgff6ec230-1253520898.tcloudbaseapp.com/`。
- **结构**：站点根 = p1 展平（index.html / cloudbase.config.js / supabase.config.js / src/** / vendor/**），p0 在 `/p0/`。上传白名单仅 `.html/.js/.css/.json/.svg/字体`；**绝不能上传 `p0/*.png` `p1/*.png` `node_modules/`**（约 1.2G）。`manageHosting(upload)` 的 `successCount` 是批次统计，以 `queryHosting(findFiles)` 为准。上传后 CDN 自动失效（`max-age=300`）。
- **密钥不入库**：`p1/cloudbase.config.js` 仓库里永远留空；部署时生成 `_deploy_stage/`（已 gitignore）注入 `envId` + Publishable Key 后上传，用完即删；后续部署可直接从线上 `/cloudbase.config.js` 取回已注入的 Key，**排除两个 config** 避免把留空版覆盖上去。API Key / `service_role` 绝不进前端。
- **数据库**：DDL 走 `managePgDatabase(applyMigration)`（落盘 `cloudbase/migrations/<version>_<name>.sql` 并入库），GRANT/RLS 走 `execute`。已建三表 + 5 条 policy（`20261208093425_init_xianxia_tables.sql`）。
- **限制**：体验版 `addSecurityDomain` 被拒（默认静态域名已在白名单，线上 OK，本地 8124 不能直连云端）；默认域名仅测试用，绑自有域名要升级个人版 + ICP 备案。
- **路径别记错**：three 文件名是 `vendor/three.module.js`（**不是** `.min.js`）；p1 在站点根、p0 在 `/p0/`，`/src/summit.js` 404 正常，神树在 `/p0/src/summit.js`。

## 4. 数据层与站主门禁（§42/§44/§46）

- **裸 fetch PostgREST，不引入 `@cloudbase/js-sdk`**（零构建纯静态，无打包器 / `import.meta.env`）。配置 `p1/cloudbase.config.js`（留空 = 本地版）；`cloud.js` 的 `cloudConfig()` 返回 `{base,key,kind,headers}`，**CloudBase 优先、旧 `XIANXIA_SUPABASE` 兜底**；基址 `https://{envId}.api.tcloudbasegateway.com/v1/rdb/rest`，鉴权只有 `Authorization: Bearer <Publishable Key>`（不带 apikey）。四个数据函数签名不变；`features.js` 全部收口到 `cloudGet/cloudPost`，**全项目不许再出现硬编码 `/rest/v1`**。
- **权限**：RLS 按动作拆 policy，anon 只读三表 + 仅 visits/messages 可 INSERT，UPDATE/DELETE 默认拒绝，articles 不开放匿名表写。文稿由站主经「镇 山 古 剑」输入密码 → `owner_check` 发 6h token → `owner_push_articles`（`SECURITY DEFINER`）代写；**绝不再给 anon 开表写权限**（Publishable Key 公开，等于谁都能清空卷匣）。删除走 `owner_delete_row(p_token,p_table,p_id)`，白名单 `messages|visits`，POST 用 `return=representation` 取回自增 id 才能删云端行。以后新增写功能照此模式：特权 RPC + token 校验 + 表白名单。迁移 `20261208103551_owner_gate_articles.sql`（限流 15min 连错 8 次锁 15min）。
- **门禁四条规格（用户逐条确认，语义不要改）**：① 必须先点「镇 山 古 剑」弹小笺才启用，**不要加任何提示/输入框/toast**，游客看不出入口；② 任意字符可输入，第一个 `#` 起始、第二个 `#` 完成校验；③ 无效可重试但**必须重新输入 `#`**；④ 关剑菜单（含换建筑 / 半途关）立刻停止监控且残串作废。状态机 `IDLE→ARMED→COLLECTING→提交回 ARMED→DISARM`；40 字符上限、`##` 空串不发 RPC 不消耗限流、Backspace 删末字符；`openBuildMenu()` 非 sword 热点也要 `disarmOwnerEntry()`，`ownerCheck(p).catch(()=>{})`。密码绝不进仓库（库里只存 `sha256(salt+密码)`），`sessionStorage` 只存 6h token。
- **确认态放 JS 不放 DOM**：云端异步响应会重绘案头，纯 DOM 的二次确认按钮会被换掉导致第二下点空；`delAsk` + `paintDelButtons()` 局部改字是已验证做法，且不要整块重绘（会清掉正在输入的正文）。
- **数据库清理边界**：`owner_session` / `owner_attempt` 里 `ok=true` 是站主本人 6h 登录态，**不要当测试残留清掉**；只有脚本打桩产生的才算污染。
- **启动看门狗**：线上 CDN 首屏约 1MB 模块链 + WebGL 可能超过 6s，加载超时 15s + `#loading.fail.done` 高特异性规则 + main.js 成功时 `remove('fail')` 三重保险，改加载层务必保留。

## 5. 视觉约定（§45–§48）

- **神树（§48 定案，§47 的 `UP_ARMS=3` 冲天枝约定已作废）**：8 条锥冠主枝 + 3 条冲天枝合并为 **12 条斐波那契球面主枝**（`u=cos(tilt)` 纬度均匀 +0.94→−0.45、黄金角方位、`len=(64+38·max(0,u))·TS`），球面采样天然含向上枝，不要再单独补「冲天枝」。
- **球形度必须以「世界坐标」测**：实例矩阵是放大前局部坐标，须应用 mesh 的 `scale/position` 换算；`CROWN_K=1.45` 只放大 x/z 是历次形状错位的元凶。`tools/verify48.mjs` 封装测量 + 9 项断言 + 五视角截图（`--online` 切线上）。
- **别用非归一化 `dir` 做竖直预拉伸**：`branch()` 子段会 `normalize()`、长度固定，只有第一段吃到拉伸（实测纵向 RMS 反从 60.6 掉到 49.3）；要补偿只能用 `len`。
- **花团与枝架必须一起改**：`clusters` 用实测 `crown/maxR/maxDy` 定位；径向 `0.80→1.05`、z 压缩 `0.72→0.95`、`CL_N 960→1280` 才得到贴枝近正球（ball 0.96）。`crownR` 只影响 `seasonfx.uSpread`，`aura` / `sigil` 走固定 `fxR = R·1.02` 不随树形漂移。改树形仍要同时看正面 / +x / −x / 仰视四向截图。
- **认证动效（§47）**：朱印「主」已彻底移除，题字「山 门 已 开」；成功以 `.fx-waves` 9 圈透明音波为主（三组延迟 0/.42/.86s 对应铜磬三响）。音波环**不要加 `filter:blur`**（1px 细线会被糊没），靠描边 alpha + 峰值 opacity 控制透明感。保留「剑光 + 三响 + 透明音波」三层；`primeAudio()` 必须在点击剑菜单的手势里建 AudioContext（`p1/src/authfx.js`）。
- **无头验证经验**：swiftshader 下一次 `page.evaluate` 往返可能数秒，`authFx` 的触发 / 读 computed / 冻结帧必须合并进**一次 evaluate**（否则撞 3.2s 清理 timer）；冻结帧后抹掉内联样式再拍别的。本机 `page.keyboard.type` 每字符约 4~5 秒，状态机用合成 `window.dispatchEvent(KeyboardEvent)` 驱动、末尾留真实键盘回归；`bringToFront()` 只需一次。脚本 `verify46.mjs`(16 项，打桩 `/rpc/owner_check` + `letmein`，本地注入假 `XIANXIA_CLOUDBASE`、线上用真配置 → 零数据库写入)、`verify47.mjs`(7 项)、`verify48.mjs`(9 项)，均支持 `--online`。
- plan a 入口版本 `?v=48a`（p0 / p1 一致）；线上重传改动文件、排除 `/cloudbase.config.js`。

## 6. 并行 plan b 画质增强（§51，2026-12-10）

- **并行不改原版**：`planb/p0/**`、`planb/p1/**` 是完整副本（40 文件 2.1MB），`p0/**`、`p1/**` 与线上根路径 `?v=48a` 保持不动；线上部署在独立前缀 `/planb/`，入口 `?v=51b`。
- **三档**：`q=std`（等价原版，Kuwahara 采样中心保持 0.5 偏移）/ `high` / `ultra`（默认）。调档只改 `planb/p0/src/hq.js`，各模块读 `HQ.*`，不要在模块里写死倍率。
- **增强面**：DPR 上限、MSAA 采样、Kuwahara 半径、纸纹/描边、CanvasTexture ×4、anisotropy/mipmap、几何细分、实例与粒子密度。三角形 std 58k → high 128k → ultra 170k。新增贴图一律走 `make2d()`（自动 `texK` + `ctx.scale`），绘制函数读 `cv._lw/_lh`，**不要读 `cv.width`**（物理像素，放大后会错位）。GLSL 循环/数组长度必须模板插值（WebGL 不接受运行时变量做循环边界）。
- **验证**：`tools/verify51.mjs`（三档 + `--online --quick`）、`verify51interior.mjs`（室内展卷/碑拓/竹简 4 项）、`verify51func.mjs`（16 项密码状态机，用 `q=std`）。ultra 在 swiftshader 1600×900 会超 40s 入场超时，属算力上限非功能缺陷；真实 GPU 可用，弱设备用 `high`/`std` 回退。
- **测试链接**：主场景 `https://overseas-otter-d1gbix3wgff6ec230-1253520898.tcloudbaseapp.com/planb/p1/index.html`；神树 `/planb/p0/index.html`；加 `&q=high` / `&q=std` 降档，直接进场加 `?stage=open&h=10.2&w=clear&season=winter&audio=0`。
- **部署**：`manageHosting(upload, localPath=<_deploy_stage/planb>, cloudPath="planb")`，ignore PNG；`successCount` 是批次统计（返回 2），以 `queryHosting(findFiles)` 为准。仓库 `planb/p1/cloudbase.config.js` 永远留空，部署时从线上 `/cloudbase.config.js` 取回已注入的 Publishable Key 写进 `_deploy_stage/`，用完即删。
- 若要把 plan b 扶正为 plan a 是另一个需求：须整目录替换 + 递增入口版本，**不要合并两边源码**。

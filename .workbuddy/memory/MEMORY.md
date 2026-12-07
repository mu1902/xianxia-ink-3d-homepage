# 项目长期约定：仙侠水墨 3D 个人主页

## GitHub 更新流程（2026-12-07 用户定）

- **规则**：本项目以后再有更新，**测试通过后直接提交 PR 到 GitHub**，不再逐次询问、不需要用户确认。
- **仓库**：`https://github.com/mu1902/xianxia-ink-3d-homepage`（public，默认分支 `main`），本地根 `C:\Users\Fund\WorkBuddy\2026-11-24-10-57-24`。
- **含义**：不要再直接 `git push` 到 `main`；走「新建分支 → commit → push 分支 → 创建 Pull Request」，并在回复里给出 PR 链接与分支名。
- **「测试通过」沿用既有验证标准**：`node --check` 全部 JS 无语法错误、静态服务资源 HTTP 200 且 `no-store` 正确、无头截图验证真实流程（入场状态机到 open、相机/loading 正常）、无 `pageerror`；必要时补充夜间/春季/傍晚等天气季节回归。
- **认证经验**：GitHub MCP 集成令牌无建仓权限（403），创建 PR / 建仓等操作用本机凭据管理器 `git:https://github.com` 的个人凭据或 `gh`；`http.extraheader` 注入不稳定，必要时用 URL 内嵌 token 直推且 token 不落盘。二进制 PNG 必须走 git 通道（REST 文件接口只收明文文本）。
- **同步要求**：更新代码的同时，把当轮需求/修改记录追加进 `docs/仙侠3D主页-方案v1.md`，并把执行日志追加进 `.workbuddy/memory/YYYY-MM-DD.md`（append-only，禁止 Write 覆盖）。

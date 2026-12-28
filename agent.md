# agent.md

本文档面向参与开发或与本仓库协作的 AI Coding Agent 与开发者，概括 **local-review** 当前已实现的架构、功能、API 契约与构建验证规范。更多细则请参考 [CLAUDE.md](CLAUDE.md)、[internal/CLAUDE.md](internal/CLAUDE.md) 与 [web/CLAUDE.md](web/CLAUDE.md)。

## 项目定位

`local-review` 是一个基于 Go 后端（内嵌 React 前端）的本地 Git 代码审查工具，支持两种构建形态：

- **CLI / Web 服务端**：单二进制 `local-review`（入口 [main.go](main.go) / `cmd/cli/`），默认监听 `http://127.0.0.1:7777`。
- **Wails v2 桌面端**：`local-review-desktop`（入口 [desktop_main.go](desktop_main.go) / `cmd/desktop/`，构建配置 [wails.json](wails.json)），内置目录选择与本地代理。

支持直接选择**单个 Git 仓库根目录**，或包含多个 Git 仓库的**父目录**（见 `internal/workspace/workspace.go`）。

## 当前核心功能

### 1. 差异比较模式
- **分支模式（`branch`）**：默认基于 `merge-base(base, head)` 计算差异，支持 `from`（指定某提交起，含该提交）、`uncommitted`（工作区）与 `unstaged`（暂存区/未暂存）。
- **提交对比模式（`commit`）**：在顶栏切换 `Branches` / `Commits` 后，提供独立的分支选择器（`commitBranch`）用于拉取提交列表，并直接对任意两个 commit 执行精确比较（默认 `commits[1] -> commits[0]`）。
  - 后端接口：`GET /api/diff?repo=<name>&base=<sha>&head=<sha>&exact=true`
  - 行为：`exact=true` 时校验 `base` 与 `head`，跳过 `merge-base`、`ParentSHA` 以及工作区/暂存区参数，直接执行 `repo.Diff(base, head)`。

### 2. 协作模式隔离（`agent` / `team`）
系统通过持久化设置 `collab_mode`（SQLite `settings` 表，默认 `"agent"`）控制两种协作模式，前端存储在 `web/src/collabMode.ts`（`localStorage` 键 `lr.collabMode`），切换时与后端同步：

- **接口契约**：
  - `GET /api/settings/collab-mode` → `{"mode": "agent" | "team"}`
  - `POST /api/settings/collab-mode` Body `{"mode": "agent" | "team"}` → `{"mode": "agent" | "team"}`（非法值返回 `400`）
- **`agent` 模式（默认）**：
  - 面向个人开发者 + AI Coding Agent。
  - **严格不读写、不监听仓库内的 `.local-review/`**，所有评审、评论、回复均仅保存在本机 SQLite（`~/.local-review/`）。
  - 顶栏展示 **Agent prompts** 按钮，导出弹窗保留附带 Agent 回复指令的选项，评论/摘要输入框与状态筛选使用面向 Agent 的文案。
- **`team` 模式（员工对员工协同）**：
  - 启用 `internal/reposync`：评审、评论、回复、总评会以**一条记录一个 JSON 文件**的格式写入目标仓库的 `.local-review/`，跟随 Git 提交/拉取共享。
  - 顶栏隐藏 **Agent prompts** 按钮，显示 `Git sync · .local-review/` 提示徽标；评论/摘要输入框与状态筛选切换为面向团队/同事的文案；导出弹窗关闭 Agent 回复指令。
  - 从 `team` 切回 `agent` 时仅停止读写和监听，**不会删除**仓库中已有的 `.local-review/` 文件。

### 3. 仓库内 Git 跟踪存储（`internal/reposync`）
仅在 `team` 模式下启用，目录结构如下：

```text
<repo>/.local-review/
  reviews/
    <review-uid>/
      meta.json                           # 不含 repo_path 与 reviewed_files
      comments/
        <comment-uid>.json                # 删除时保留 deleted: true tombstone
      replies/
        <comment-uid>_<reply-uid>.json    # 删除时保留 deleted: true tombstone
```

- **跨机稳定性**：`reviews`、`comments`、`replies` 在 SQLite 中保留本地 `int64 id`，并新增标准库 UUID v4 字段 `uid` 作为跨机同步键（`internal/store/uid.go`）。
- **个人状态隔离**：`reviewed_files`（个人已读勾选状态）**始终只存本机 SQLite**，绝不写入 `.local-review/`。
- **作者身份**：未指定作者或 `"reviewer"` 时默认取 `git config user.name`（`internal/git/user.go`），为空时回退 `"reviewer"`；显式传入的 Agent 作者（如 `"agent"`、`"<focus>-review-agent"`）原样保留。
- **Diff 与监听过滤**：`internal/git/diff.go` 与 `internal/git/fingerprint.go` 已自动排除 `.local-review/`，避免评审文件污染业务代码 diff。
- **实时同步**：`internal/api/watch.go` 在 `team` 模式下通过 `reposync.Fingerprint` 检测 `.local-review/` 变动（如 `git pull`），自动调用 `reposync.SyncFromRepo` 并发送 `meta` SSE 事件刷新前端。
- **`.gitignore` 提示**：如果目标仓库忽略了 `**/*.json`，需在其 `.gitignore` 末尾添加例外规则：
  ```gitignore
  !.local-review/
  !.local-review/**
  !.local-review/**/*.json
  ```

### 4. 评论锚点追踪机制
采用**双层混合定位**（由后端每次读取实时派生，不持久化陈旧状态）：

1. **主机制：Git Diff Hunk 行映射（`internal/review/anchor.go`）**
   - 适用于 `head` 侧、`start_line > 0` 且存在 `commit_sha`（且 `commit_sha != headSHA`）的评论。
   - 通过 `git diff <commit_sha> <headSHA>` 与 `git.MapOldLine` 追踪行号范围并识别文件重命名（rename）。上方增删行时自动平移并标为 `moved`；评论范围内任意一行被改动或删除则标为 `outdated`。
2. **兜底机制：Snippet 精确匹配（`internal/review/snippet.go`）**
   - 用于 `worktree`/`index` 评论、无 `commit_sha`、二进制文件或 diff 失败时。
   - 仅当原始 `snippet` 在全文件**唯一匹配（1 处）**时重定位为 `moved`，否则标为 `outdated`。
3. **文件级评论（`start_line: 0`）**：直接挂载到文件，不存在行号偏移问题。

### 5. 多语言 Agent 提示词
- `web/src/prompts.ts` 提供 `en`、`zh-CN`、`ja` 三语言内置提示词模板（`promptTemplateFor(kind, locale)` / `getAgentPrompts(locale)`），保留原有英文 `AGENT_PROMPTS` 导出。
- 完整保留 `curl` 命令、JSON 字段名、`type` 枚举、`{{origin}}`/`{{reviewId}}`/`{{headRef}}`/`{{baseRef}}`/`{{author}}` 占位符、`git diff {{baseRef}}...{{headRef}}` 以及导出锚点 `"Addressing these comments"`。
- `zh-CN` 与 `ja` 提示词会明确指示 Agent 使用对应语言撰写评论和回复。
- `AgentPromptsModal` 优先使用用户在 `lr.agentPromptsByRepo` 中手动保存的自定义模板；点击 **Reset** 恢复为当前界面语言的内置模板。

## 目录结构速览

| 路径 | 职责 |
| :--- | :--- |
| [main.go](main.go) / `cmd/cli/` | CLI / Web 服务端入口 |
| [desktop_main.go](desktop_main.go) / `cmd/desktop/` | Wails v2 桌面端入口（需 `-tags desktop`） |
| `internal/git/` | 封装 `git` 调用、diff/指纹（排除 `.local-review/`）、`UserName()` |
| `internal/store/` | SQLite 持久化（`reviews`/`comments`/`replies`/`reviewed_files`/`settings` 及 `uid` 支持） |
| `internal/reposync/` | `.local-review/` JSON 原子写入、软删除 tombstone、幂等同步与指纹 |
| `internal/workspace/` | 单仓库/多仓库目录边界与路径安全校验 |
| `internal/review/` | 派生锚点状态、`DiffCache`、片段匹配与已审文件哈希校验 |
| `internal/api/` | HTTP 路由、同源写保护、`collab_mode` 设置与门控、SSE 与轮询监听 |
| `internal/export/` | 评审 Markdown 导出（Agent 与团队交接共用） |
| `internal/config/`、`internal/desktop/`、`internal/server/` | 桌面端配置、Wails 生命周期与内置 HTTP 服务封装 |
| `web/src/` | React 18 + TypeScript + React Compiler + Vite 前端 |
| `build/` | Wails 跨平台打包资源（图标、manifest、`.desktop`、`Info.plist`） |
| `.github/workflows/desktop-release.yml` | 跨平台桌面端与安装包发布工作流（Windows NSIS / macOS `.dmg` / Linux `.deb`） |

## 常用构建与验证命令

### 前端检查与构建
```sh
bun install --cwd web
bun run --cwd web build
bun run --cwd web lint
bun run --cwd web test
bun scripts/compilercheck.ts --check
```

### 后端构建与测试
```sh
go build -o local-review.exe .
go vet $(go list ./... | grep -v /web/node_modules/)
go test ./internal/store/... ./internal/reposync/... ./internal/git/... ./internal/api/... ./internal/export/...
```

### Wails 桌面端与 Windows 安装包
```sh
# 仅构建桌面端可执行文件（先确保 web/dist 已构建）
wails build -tags desktop -s -skipbindings

# 构建 Windows NSIS 安装包（需先安装 NSIS / makensis）
wails build -tags desktop -s -skipbindings -nsis
```

## Agent 协作 API 速查

| 方法与路径 | 说明 |
| :--- | :--- |
| `GET /api/repos` | 列出工作区内的 Git 仓库 |
| `GET /api/diff?repo=&base=&head=&exact=true` | 精确 commit ↔ commit 对比 |
| `GET /api/commits?repo=&ref=&base=&limit=` | 获取提交列表 |
| `GET / POST /api/settings/collab-mode` | 读取/切换 `agent` 或 `team` 协作模式 |
| `POST /api/reviews/{id}/export.md?instructions=true` | 导出带 Agent 回复指令的 Markdown |
| `GET /api/reviews/{id}/comments?author=<author>` | 按作者筛选评论与回复（如 `security-review-agent`） |
| `POST /api/reviews/{id}/comments` | 新增评论（显式 `author` 原样保留） |
| `POST /api/comments/{id}/replies` | 回复评论 |
| `POST /api/comments/{id}/resolved` | 标记线程已解决/未解决 |

## 开发注意事项

- **测试隔离**：切勿针对默认端口 `7777` 或默认数据目录 `~/.local-review/` 运行写入测试；请使用非常用端口与临时 `-data-dir`。
- **构建顺序**：修改前端后必须先执行 `bun run --cwd web build`，再执行 `go build` 或 `wails build -tags desktop -s -skipbindings`。
- **Wails `-skipbindings`**：由于根目录同时存在 CLI `main.go`，构建桌面端时务必带上 `-tags desktop -skipbindings`，避免 bindings 生成阶段误启动 CLI 服务占用 `7777` 端口。
- **提交规范**：遵循 `CLAUDE.md`，提交标题使用祈使句描述对用户可见的变化；如本地环境禁用 GPG，使用 `git commit --no-gpg-sign`。
- **不要提交编译产物**：`local-review.exe`、`build/bin/` 与 `web/dist/*`（保留 `.gitkeep`）不应提交到仓库。

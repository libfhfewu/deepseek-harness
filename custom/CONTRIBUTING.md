# WuLi Agent 团队协作与发布规范

本项目基于 **DeepSeek Harness** 进行零侵入二次开发，所有自研代码统一收口在 `custom/` 目录。为保证多人协作时不互相覆盖、线上版本可追溯可回滚，所有成员遵循以下流程。

---

## 一、分支与远端管理

| 分支 / 远端 | 用途 | 规则 |
| :--- | :--- | :--- |
| `upstream/master` | 官方 DeepSeek Harness 主干 | 只读参考，**禁止向 `upstream` 误提自研部署配置** |
| `origin/master` | 本仓库对官方 `upstream/master` 的镜像 | 只用于同步官方更新，不直接提交 `custom/` 业务代码 |
| `origin/develop` | 团队自研代码（`custom/`）集成主干 | **受保护分支，禁止直推**，只接受 PR 合入 |
| `feat/*`、`fix/*`、`chore/*` | 个人功能 / 修复 / 配置分支 | 从 `develop` 拉出，合入后删除 |
| `wuli-v*`（Git Tag） | 生产发布版本（如 `wuli-v0.1.0`） | 由维护者在 `develop` 上打标并触发 CD 自动部署 |

同步官方上游更新：

```bash
git fetch upstream
git checkout master && git merge --ff-only upstream/master
git push origin master
# 需要升级底座时，再在 develop 上开分支评估 merge master 并跑全量测试
```

---

## 二、日常开发流程（PR + Code Review + CI）

1. **拉取最新 `develop` 并创建任务分支**：
   ```bash
   git checkout develop && git pull origin develop
   git checkout -b feat/你的功能名
   ```
2. **明确改动范围与零侵入红线**：
   - 不修改上游 `packages/`、`apps/`、`docs/` 及根目录 `.gitignore`（自研忽略项写入 `custom/.gitignore`）。
   - 不提交 `.env`、API 密钥、`data/`、`*.sqlite*`、`.dsh-dev/`、`node_modules/`、`mobile/dist/`。
3. **前后端协作约定**：
   - **网页端前端**：`custom/plugins/wuli/client.js`、`custom/plugins/{studio,canvas}/src/web-ui.css`、`custom/plugins/kb/src/web-ui.ts`。
   - **网页端后端**：`custom/plugins/*/src/{index,web-api,engine,store,types}.ts`。
   - **跨端网关（`relay`）**：`custom/relay/src/`。改动接口时必须**向后兼容**已发布的小程序版本。
   - **小程序端**：`custom/mobile/`，独立于服务器，单独打包提审。
   - 前后端联调前先确认请求/响应 JSON 字段；数据库（SQLite）新增表或字段必须写在启动初始化的**幂等迁移**逻辑里。
4. **本地自测后提 PR → `develop`**：
   - PR 标题说明改动类型（如 `feat(studio): ...` / `fix(relay): ...`）。
   - PR 必须通过 `.github/workflows/wuli-ci-deploy.yml` 中的 **`test` CI 检查**，并经至少 **1 人 Code Review** 后合并。

---

## 三、生产发布与回滚（GitHub Actions CD）

**多人协作期间，禁止任何人手动登录服务器改代码或从个人电脑 `scp` 覆盖服务器。**

### 1. 一次性配置 GitHub Secrets

在仓库 **Settings → Secrets and variables → Actions** 中添加：

- `SERVER_HOST`：腾讯云服务器 IP 或域名（如 `106.53.82.58`）
- `SERVER_USER`：SSH 用户名（如 `root`）
- `SERVER_SSH_KEY`：部署专用 SSH 私钥（对应公钥加入服务器 `~/.ssh/authorized_keys`）
- `SERVER_DIR`：可选，默认 `/www/wwwroot/dsh-workspace`

同时建议在 **Settings → Branches** 为 `develop` 开启分支保护（勾选 Require a pull request before merging、Require status checks: `自研插件与中继测试`）。

### 2. 正式发版（打 Tag 自动上线）

```bash
git checkout develop && git pull origin develop
git tag wuli-v0.1.0
git push origin wuli-v0.1.0
```

GitHub Actions 会自动：
1. 重跑全量单元测试与语法检查；
2. 按白名单打包服务端代码并做敏感文件扫描；
3. 自动对比上一个 `wuli-v*` 标签：涉及 `Dockerfile`、`entrypoint.sh`、`package*.json` 时执行 `docker compose up -d --build`，否则仅 `up -d` + `restart dsh relay`；
4. 自动等待并校验 `http://127.0.0.1:3090/health`。

### 3. 版本回滚

线上出现问题时，在 **GitHub → Actions → WuLi CI & Deploy** 找到上一个正常的 `wuli-v*` 标签执行 **Re-run all jobs**（或通过 `workflow_dispatch` 选定旧版本重新发布）。

### 4. 小程序端发版

`custom/mobile/` 不随服务器自动发布，需在本地确认对应 `relay` 后端版本已上线后，再打包提交微信审核：

```bash
cd custom/mobile && npm run build:mp-weixin
```

### 5. 应急兜底

仅在 GitHub Actions 不可用或断网应急时，由负责人使用 [deploy.ps1](./scripts/deploy.ps1)（务必先跑 `-DryRun` 确认清单，且发布后及时补齐对应 Git Tag）。

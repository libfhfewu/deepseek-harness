# WuLi 账号密码登录与多用户隔离网关

零外部依赖的独立前置认证与反向代理网关，直接复用 `custom/relay/src/store.ts`（共享同一份 `relay.sqlite`），实现 **网页版、桌面端与微信小程序统一使用同一个账号**。

## 解决什么问题

1. **三端统一账号源**：网页端/桌面端通过本网关 `/auth/*` 登录，小程序通过 Relay `/api/auth/*` 登录，双方读写同一份 `relay.sqlite`（`relay_users` / `relay_user_sessions` / `relay_audit_logs`）。管理员在 `/auth/admin` 禁用或重置密码后，三端会话会同步立即失效；旧版 `relay.sqlite` 启动时自动迁移补齐 `role` / `disabled` / `upstream_url` / `updated_at` 并将最早注册账号设为 `admin`。
2. **纯净账号密码登录**：提供 `/auth/login` 登录页与 `/auth/admin` 管理员用户管理页，**零「使用 DeepSeek 账号登录」字样**（同时 `custom/cordis.patch.yml` 已禁用上游 `ui-settings-account`、`ui-account-notifications`、`deepseek-account`、`llm-deepseek-account`、`deepseek-chat-import`）。
3. **真正的多用户隔离**：
   - 上游 `dsh` 本身是单租户本地工作站模型，共用同一 `DSH_HOME` 无法物理隔离聊天记录、文件与模型密钥。
   - 本网关支持在 `/auth/admin` 中为不同用户绑定各自独立的后端工作区地址（如 `alice` → `http://dsh-alice:3080`，`bob` → `http://dsh-bob:3080`），实现 **100% 物理级用户隔离**；同时反代前会剥离客户端伪造的 `X-WuLi-*` 头再注入验签后的身份头。
4. **安全设计**：
   - 首位注册自动成为 `admin`，之后默认关闭自助注册（`AUTH_ALLOW_REGISTER` / `RELAY_ALLOW_REGISTER` 建议保持一致）；
   - `HttpOnly; SameSite=Lax`（HTTPS 下自动加 `Secure`）会话 Cookie，数据库仅存令牌 SHA-256 摘要；
   - 双进程共享 `relay.sqlite` 开启 `WAL` 与 `busy_timeout = 3000`；
   - 支持 HTTP、SSE 流式输出与 WebSocket (`upgrade`) 全量反代。

## 环境变量

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `AUTH_GATEWAY_PORT` | `3088` | 网关监听端口 |
| `AUTH_DEFAULT_UPSTREAM` | `http://127.0.0.1:3080` | 用户未单独绑定时的默认上游 |
| `AUTH_UPSTREAM_TOKEN_FILE` | 空 | 可选，读取 `entrypoint.sh` 自动写入的上游 `dsh` 启动令牌，免除二次 `401` 弹窗 |
| `AUTH_UPSTREAM_TOKEN` | 空 | 可选，固定上游 `dsh` 启动令牌（优先使用 `AUTH_UPSTREAM_TOKEN_FILE`） |
| `AUTH_UPSTREAM_HOST_FILE` | 空 | 可选，读取 `entrypoint.sh` 写入的上游 `bindHost:port`，避免 Docker 服务名触发 `403 forbidden` |
| `AUTH_UPSTREAM_HOST` | 空 | 可选，显式指定发往默认上游的 `Host` 头（优先使用 `AUTH_UPSTREAM_HOST_FILE`） |
| `AUTH_DB_PATH` | `RELAY_DB_PATH` 或 `custom/.dsh-dev/relay/relay.sqlite` | 与 Relay 共享的 SQLite 路径 |
| `AUTH_ALLOW_REGISTER` | `false` | 除首位管理员外网页端是否允许自助注册 |
| `RELAY_ALLOW_REGISTER` | 代码默认 `true`（Compose 默认随 `AUTH_ALLOW_REGISTER` 为 `false`） | 小程序 `/api/auth/register` 是否允许除首位管理员外自助注册 |
| `AUTH_COOKIE_SECURE` | `false` | 是否强制给 Cookie 加 `Secure` |

## 启动命令

```bash
node --import tsx/esm custom/auth-gateway/src/main.ts
```

## Nginx 接入提示

将原本反代 `http://127.0.0.1:3080` 的 `proxy_pass` 改为 `http://127.0.0.1:3088`（保留 `Host` / `X-Forwarded-Proto` / `Upgrade` / `Connection`），即可在不暴露上游端口的前提下统一走账号密码登录入口。

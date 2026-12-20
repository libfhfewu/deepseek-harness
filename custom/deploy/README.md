# 腾讯云 CentOS 7.6（3 核 4G）Docker 部署指南

CentOS 7.6 默认 `glibc 2.17`，无法原生运行 Node 24/26。本套件基于 **`node:26-bookworm-slim` Docker 容器 + 官方预构建 `@deepseek-ai/dsh`**，彻底避开 glibc 限制和 4G 内存全仓编译 OOM 问题。

---

## 一、服务器一次性环境准备（CentOS 7.6）

1. **安装 Docker（使用国内镜像源，如已安装可跳过）**：
   ```bash
   sudo yum install -y yum-utils
   sudo yum-config-manager --add-repo https://mirrors.aliyun.com/docker-ce/linux/centos/docker-ce.repo
   sudo yum install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
   sudo systemctl enable --now docker
   ```

2. **拉取你的 GitHub 仓库**：
   ```bash
   git clone <你的GitHub仓库地址> /opt/dsh-workspace
   cd /opt/dsh-workspace/custom/deploy
   ```

3. **准备生产环境变量 `.env`**：
   ```bash
   cp .env.example .env
   vim .env
   ```
   至少填入：
   - `DEEPSEEK_API_KEY`（如果不打算用扫码/网页账号登录）
   - `DSH_PUBLIC_URL=https://你的域名/`
   - `DSH_TRUSTED_HOST=你的域名`

---

## 二、首次构建并启动

```bash
cd /opt/dsh-workspace/custom/deploy
docker compose up -d --build
```

查看启动日志，拿到首次访问的带 Token URL：
```bash
docker compose logs -f dsh
```
你会看到类似输出：
```text
dsh kb: https://你的域名/kb
dsh web: https://你的域名/?token=xxxxxx
```
> 首次打开浏览器访问带 `?token=...` 的地址会自动种下登录 Cookie，之后直接访问 `https://你的域名/` 即可。

---

## 三、配置宿主机 Nginx 反向代理（HTTPS + WebSocket）

1. 参考 [nginx.conf.example](./nginx.conf.example) 复制到 `/etc/nginx/conf.d/dsh.conf`。
2. 替换 `ai.example.com` 和你的 SSL 证书路径（腾讯云可免费申请一年期 SSL 证书）。
3. 重载 Nginx：
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```

---

## 四、后续日常发版（一键规范部署）

无需手动区分前后端文件或挑包，直接使用白名单部署脚本 [deploy.ps1](../scripts/deploy.ps1)：

```powershell
# 1. 仅本地打包并预览文件清单（不上传，适合发版前检查）
.\custom\scripts\deploy.ps1 -DryRun

# 2. 日常更新（UI / 插件逻辑 / skills / relay）：自动打包 → 上传 → 解压 → 重启容器
.\custom\scripts\deploy.ps1

# 3. 涉及依赖 package.json / Dockerfile / entrypoint.sh 变更时重建镜像
.\custom\scripts\deploy.ps1 -Build
```

脚本仅按白名单同步 `cordis.patch.yml`、`skills/`、`plugins/`、`relay/`、`mcp-servers/`、`deploy/`，并强制校验排除 `node_modules/`、`data/`、`.env`、`.dsh-dev/`、`mobile/`、`*.sqlite*` 与测试文件，不会覆盖线上数据或密钥。

> 如需覆盖默认地址或目录，可传入 `-ServerHost`、`-User`、`-RemoteDir` 参数；若未来在服务器改用 GitHub 直连，也可在 `/www/wwwroot/dsh-workspace` 执行 `git pull` 后再 `docker compose restart dsh relay`。

---

## 五、数据持久化与备份

所有线上数据全部存在宿主机的 `/opt/dsh-workspace/custom/deploy/data/dsh-home/`：
- `kb/kb.sqlite` 与 `kb/uploads/`（知识库全部数据与上传原文件）
- `sessions/`（全部对话记录）
- `memory.jsonl`（长期记忆）
- `.credentials.yaml`（凭据配置）

定期打包备份 `data/dsh-home/` 目录即可完整保留全部业务数据。

> 提示：如果在无头 Linux 容器内使用 `playwright` MCP，可后续在 `cordis.patch.yml` 中按需补充 `--headless` 参数或安装 Chromium 依赖；其余功能（知识库、Memory、Context7、Skills、FFmpeg）均已开箱即用。

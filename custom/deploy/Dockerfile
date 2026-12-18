# 基于 Node 26 (Debian Bookworm, glibc 2.36)，彻底绕开 CentOS 7.6 glibc 2.17 限制
FROM node:26-bookworm-slim

ARG NPM_REGISTRY=https://registry.npmmirror.com

# 安装基础工具与 ffmpeg（同时为 Phase 3 视频创作做好准备）
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 配置 npm 镜像源（国内腾讯云服务器加速）
RUN npm config set registry "${NPM_REGISTRY}"

# 1. 全局安装官方预构建的 @deepseek-ai/dsh 与 tsx（确保容器内可无缝加载含 TS 参数属性的自研 .ts 插件）
RUN npm install -g @deepseek-ai/dsh tsx

# 2. 预装自研插件与 MCP 依赖（后续仅修改 custom/ 代码时无需重建镜像）
COPY custom/plugins/kb/package.json /app/custom/plugins/kb/package.json
RUN cd /app/custom/plugins/kb && npm install --no-audit --no-fund --omit=dev

COPY custom/mcp-servers/package.json /app/custom/mcp-servers/package.json
RUN cd /app/custom/mcp-servers && npm install --no-audit --no-fund --omit=dev

# 3. 拷贝容器启动脚本
COPY custom/deploy/entrypoint.sh /usr/local/bin/dsh-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/dsh-entrypoint.sh && chmod +x /usr/local/bin/dsh-entrypoint.sh

ENV NODE_ENV=production
ENV DSH_HOME=/data/dsh-home

EXPOSE 3080

ENTRYPOINT ["/usr/local/bin/dsh-entrypoint.sh"]

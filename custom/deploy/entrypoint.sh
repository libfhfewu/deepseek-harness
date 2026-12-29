#!/usr/bin/env bash
set -euo pipefail

DSH_HOME="${DSH_HOME:-/data/dsh-home}"
DSH_PORT="${DSH_PORT:-3080}"
PATCH_TEMPLATE="/app/custom/cordis.patch.yml"
TARGET_PATCH="${DSH_HOME}/cordis.patch.yml"

mkdir -p \
  "${DSH_HOME}/kb" \
  "${DSH_HOME}/assets/files" \
  "${DSH_HOME}/studio" \
  "${DSH_HOME}/canvas" \
  "${DSH_HOME}/bridge" \
  "${DSH_HOME}/rsi" \
  "${DSH_HOME}/user-skills"

# 将开发态占位符与隔离目录映射为容器内生产路径：
# 1. __REPO_ROOT__/custom/.dsh-dev -> ${DSH_HOME}（确保 kb/assets/studio/canvas/memory.jsonl 落在持久化卷）
# 2. __REPO_ROOT__/custom/.user-skills -> ${DSH_HOME}/user-skills（确保用户在技能中心新建的技能持久化不丢失）
# 3. __REPO_ROOT__ -> /app
if [ -f "${PATCH_TEMPLATE}" ]; then
  sed \
    -e "s|__REPO_ROOT__/custom/\.dsh-dev|${DSH_HOME}|g" \
    -e "s|__REPO_ROOT__/custom/\.user-skills|${DSH_HOME}/user-skills|g" \
    -e "s|__REPO_ROOT__|/app|g" \
    "${PATCH_TEMPLATE}" > "${TARGET_PATCH}"
  echo "[dsh-deploy] 已生成生产配置: ${TARGET_PATCH}"
fi

# 将全局 @deepseek-ai/dsh 的 node_modules 链接到 /app/node_modules，
# 让自研插件（/app/custom/plugins/*/src/index.ts）能直接解析 @deepseek-ai/cordis 等宿主包
DSH_NODE_MODULES="$(npm root -g)/@deepseek-ai/dsh/node_modules"
if [ -d "${DSH_NODE_MODULES}" ] && [ ! -e /app/node_modules ]; then
  ln -sfn "${DSH_NODE_MODULES}" /app/node_modules
fi

# 启用 tsx/esm 加载器（使用全局安装绝对路径，避免 Node ESM 不查全局 node_modules）
TSX_ESM="$(npm root -g)/tsx/dist/esm/index.mjs"
if [ -f "${TSX_ESM}" ] && [[ " ${NODE_OPTIONS:-} " != *"tsx"* ]]; then
  export NODE_OPTIONS="${NODE_OPTIONS:+${NODE_OPTIONS} }--import file://${TSX_ESM}"
fi

# 新版 dsh 禁止 --host 0.0.0.0，默认绑定容器具体的内网 IPv4 地址（同时兼容 Docker 端口映射）
DSH_HOST="${DSH_HOST:-$(hostname -i 2>/dev/null | awk '{print $1}')}"
if [ -z "${DSH_HOST}" ] || [ "${DSH_HOST}" = "0.0.0.0" ]; then
  DSH_HOST="127.0.0.1"
fi

ARGS=(web --no-open --host "${DSH_HOST}" --port "${DSH_PORT}")

if [ -n "${DSH_PUBLIC_URL:-}" ]; then
  ARGS+=(--public-url "${DSH_PUBLIC_URL}")
fi

if [ -n "${DSH_TRUSTED_HOST:-}" ]; then
  ARGS+=(--trusted-host "${DSH_TRUSTED_HOST}")
fi

# 若配置了 DSH_UPSTREAM_HOST_FILE，原子写入 dsh 实际绑定的 host:port，
# 供 auth-gateway 在反代时发送上游 Host 围栏信任的 authority（避免 Docker 服务名触发 403 forbidden）。
if [ -n "${DSH_UPSTREAM_HOST_FILE:-}" ]; then
  mkdir -p "$(dirname "${DSH_UPSTREAM_HOST_FILE}")"
  (
    umask 077
    printf '%s:%s' "${DSH_HOST}" "${DSH_PORT}" > "${DSH_UPSTREAM_HOST_FILE}.tmp"
    mv -f "${DSH_UPSTREAM_HOST_FILE}.tmp" "${DSH_UPSTREAM_HOST_FILE}"
  )
fi

# 若配置了 DSH_LAUNCH_TOKEN_FILE，则在保留 dsh 为 PID 1 的前提下原子提取启动令牌，
# 供 auth-gateway 自动代持上游 Cookie，消除用户账号密码登录后的二次 401 弹窗。
if [ -n "${DSH_LAUNCH_TOKEN_FILE:-}" ]; then
  mkdir -p "$(dirname "${DSH_LAUNCH_TOKEN_FILE}")"
  rm -f "${DSH_LAUNCH_TOKEN_FILE}"
  exec > >(while IFS= read -r line; do
    printf '%s\n' "${line}"
    if [[ "${line}" =~ [\?\&]token=([A-Za-z0-9_-]+) ]]; then
      (
        umask 077
        printf '%s' "${BASH_REMATCH[1]}" > "${DSH_LAUNCH_TOKEN_FILE}.tmp"
        mv -f "${DSH_LAUNCH_TOKEN_FILE}.tmp" "${DSH_LAUNCH_TOKEN_FILE}"
      )
    fi
  done) 2>&1
fi

echo "[dsh-deploy] 启动命令: dsh ${ARGS[*]}"
exec dsh "${ARGS[@]}"

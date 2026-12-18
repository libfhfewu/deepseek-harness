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

# 启用 tsx/esm 加载器，兼容自研 .ts 插件中的 TypeScript 构造函数参数属性等语法
if [[ " ${NODE_OPTIONS:-} " != *"tsx/esm"* ]]; then
  export NODE_OPTIONS="${NODE_OPTIONS:+${NODE_OPTIONS} }--import tsx/esm"
fi

ARGS=(web --no-open --host 0.0.0.0 --port "${DSH_PORT}")

if [ -n "${DSH_PUBLIC_URL:-}" ]; then
  ARGS+=(--public-url "${DSH_PUBLIC_URL}")
fi

if [ -n "${DSH_TRUSTED_HOST:-}" ]; then
  ARGS+=(--trusted-host "${DSH_TRUSTED_HOST}")
fi

echo "[dsh-deploy] 启动命令: dsh ${ARGS[*]}"
exec dsh "${ARGS[@]}"

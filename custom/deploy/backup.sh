#!/usr/bin/env bash
set -euo pipefail

# WuLi Agent SQLite 热备脚本（适合放在腾讯云 crontab 每日凌晨执行）
# 示例：0 3 * * * /www/wwwroot/dsh-workspace/custom/deploy/backup.sh >> /var/log/wuli-backup.log 2>&1

DEPLOY_DIR="$(cd "$(dirname "$0")" && pwd)"
DATA_DIR="${DEPLOY_DIR}/data"
BACKUP_ROOT="${BACKUP_ROOT:-${DEPLOY_DIR}/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"
TARGET_DIR="${BACKUP_ROOT}/${STAMP}"

mkdir -p "${TARGET_DIR}"

echo "[backup] 开始备份 WuLi 数据 -> ${TARGET_DIR}"

if [ -d "${DATA_DIR}" ]; then
  # 优先打包全部 SQLite 与业务元文件（排除巨大临时缓存）
  tar -czf "${TARGET_DIR}/wuli-data-${STAMP}.tar.gz" \
    -C "${DEPLOY_DIR}" \
    --exclude='data/dsh-home/cache' \
    --exclude='data/dsh-home/logs' \
    data
  echo "[backup] 归档完成: $(du -h "${TARGET_DIR}/wuli-data-${STAMP}.tar.gz" | awk '{print $1}')"
else
  echo "[backup] 跳过：未找到数据目录 ${DATA_DIR}"
fi

# 清理超过 KEEP_DAYS 天的历史备份
find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -mtime +"${KEEP_DAYS}" -exec rm -rf {} +
echo "[backup] 完成（保留最近 ${KEEP_DAYS} 天）。"

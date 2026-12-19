<script setup lang="ts">
import { onLaunch } from '@dcloudio/uni-app'
import { getTheme, setTheme } from './utils/theme'

onLaunch(() => {
  setTheme(getTheme())
})
</script>

<style>
/* 全局语义变量：默认曜石深色，根节点加 .theme-light 切为温润浅色 */
page {
  --bg: #080a0f;
  --surface: #141823;
  --surface-2: rgba(255, 255, 255, 0.05);
  --border: rgba(255, 255, 255, 0.08);
  --border-hi: rgba(255, 255, 255, 0.16);
  --text: #f3f6fc;
  --text-2: #b4bed1;
  --muted: #7f8ba1;
  --accent: #34d399;
  --accent-2: #60a5fa;
  --accent-ink: #041d15;
  --accent-soft: rgba(52, 211, 153, 0.14);
  --sky: #38bdf8;
  --sky-soft: rgba(56, 189, 248, 0.14);
  --indigo: #818cf8;
  --indigo-soft: rgba(129, 140, 248, 0.14);
  --amber: #fbbf24;
  --amber-soft: rgba(251, 191, 36, 0.13);
  --rose: #fb7185;
  --rose-soft: rgba(251, 113, 133, 0.13);
  --emerald: #34d399;
  --emerald-soft: rgba(52, 211, 153, 0.13);

  background-color: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  font-size: 28rpx;
}

.theme-light {
  --bg: #f6f7fb;
  --surface: #ffffff;
  --surface-2: rgba(15, 23, 42, 0.04);
  --border: rgba(15, 23, 42, 0.08);
  --border-hi: rgba(15, 23, 42, 0.14);
  --text: #0f172a;
  --text-2: #334155;
  --muted: #64748b;
  --accent: #0d9488;
  --accent-2: #2563eb;
  --accent-ink: #ffffff;
  --accent-soft: rgba(13, 148, 136, 0.11);
  --sky: #0284c7;
  --sky-soft: rgba(2, 132, 199, 0.1);
  --indigo: #4f46e5;
  --indigo-soft: rgba(79, 70, 229, 0.1);
  --amber: #b45309;
  --amber-soft: rgba(245, 158, 11, 0.12);
  --rose: #e11d48;
  --rose-soft: rgba(225, 29, 72, 0.1);
  --emerald: #059669;
  --emerald-soft: rgba(16, 185, 129, 0.11);
}

.shell {
  min-height: 100vh;
  background-color: var(--bg);
  color: var(--text);
  box-sizing: border-box;
}

.glass-card {
  background: var(--surface);
  border: 1rpx solid var(--border);
  border-radius: 36rpx;
  padding: 28rpx;
  margin-bottom: 24rpx;
}

.hero-card {
  background: linear-gradient(135deg, rgba(52, 211, 153, 0.15) 0%, rgba(96, 165, 250, 0.09) 55%, rgba(129, 140, 248, 0.12) 100%), var(--surface);
  border: 1rpx solid var(--border-hi);
  border-radius: 40rpx;
  padding: 32rpx;
  margin-bottom: 24rpx;
}

.btn-primary {
  background: var(--accent);
  color: var(--accent-ink);
  font-weight: 600;
  border-radius: 22rpx;
  font-size: 28rpx;
  border: none;
}

.btn-ghost {
  background: var(--surface-2);
  color: var(--text);
  border: 1rpx solid var(--border);
  border-radius: 22rpx;
  font-size: 26rpx;
}

.btn-danger {
  background: var(--rose-soft);
  color: var(--rose);
  border: 1rpx solid rgba(251, 113, 133, 0.28);
  border-radius: 22rpx;
  font-size: 26rpx;
}

.muted {
  color: var(--muted);
  font-size: 24rpx;
}

.row-between {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
</style>

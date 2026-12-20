<script setup lang="ts">
import { onLaunch } from '@dcloudio/uni-app'
import { getTheme, setTheme } from './utils/theme'

onLaunch(() => {
  setTheme(getTheme())
})
</script>

<style>
/* 默认：温润暖白纸感 + 森林墨绿（参考 Apple Things / Kinfolk 极简编辑风） */
page {
  --bg: #F5F4F0;
  --surface: #FFFFFF;
  --surface-muted: #EEEDE8;
  --line: rgba(28, 25, 23, 0.07);
  --text: #1C1917;
  --text-2: #57534E;
  --muted: #9C968E;
  --accent: #1F4E46;
  --accent-soft: #E8F0ED;
  --accent-ink: #FFFFFF;
  --warn: #9A5B13;
  --warn-soft: #FBF3E4;
  --danger: #A63A3A;
  --danger-soft: #F9EBEB;
  --ok: #25604D;
  --ok-soft: #E7F1EC;
  --shadow: 0 8rpx 28rpx rgba(28, 25, 23, 0.045);

  background-color: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
  font-size: 28rpx;
}

.theme-dark {
  --bg: #171717;
  --surface: #222220;
  --surface-muted: #2C2C29;
  --line: rgba(255, 255, 255, 0.07);
  --text: #F2F0EC;
  --text-2: #B8B3AA;
  --muted: #847F77;
  --accent: #7EB5A6;
  --accent-soft: rgba(126, 181, 166, 0.16);
  --accent-ink: #12211D;
  --warn: #E2B366;
  --warn-soft: rgba(226, 179, 102, 0.14);
  --danger: #E08A8A;
  --danger-soft: rgba(224, 138, 138, 0.14);
  --ok: #7EB5A6;
  --ok-soft: rgba(126, 181, 166, 0.14);
  --shadow: 0 10rpx 30rpx rgba(0, 0, 0, 0.25);
}

.shell {
  min-height: 100vh;
  background-color: var(--bg);
  color: var(--text);
  box-sizing: border-box;
}

.paper-card {
  background: var(--surface);
  border-radius: 28rpx;
  padding: 28rpx 30rpx;
  margin-bottom: 24rpx;
  box-shadow: var(--shadow);
}

.group-card {
  background: var(--surface);
  border-radius: 28rpx;
  padding: 6rpx 28rpx;
  margin-bottom: 24rpx;
  box-shadow: var(--shadow);
}

.btn-accent {
  background: var(--accent);
  color: var(--accent-ink);
  font-weight: 500;
  border-radius: 20rpx;
  font-size: 28rpx;
  line-height: 82rpx;
  height: 82rpx;
  border: none;
}

.btn-soft {
  background: var(--surface-muted);
  color: var(--text);
  font-weight: 500;
  border-radius: 20rpx;
  font-size: 26rpx;
  line-height: 76rpx;
  height: 76rpx;
  border: none;
}

.btn-danger-soft {
  background: var(--danger-soft);
  color: var(--danger);
  font-weight: 500;
  border-radius: 20rpx;
  font-size: 26rpx;
  line-height: 76rpx;
  height: 76rpx;
  border: none;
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

.modal-mask {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.42);
  display: flex;
  align-items: flex-end;
  justify-content: center;
  z-index: 99;
}

.modal-sheet {
  width: 100%;
  background: var(--surface);
  border-radius: 36rpx 36rpx 0 0;
  padding: 32rpx 32rpx calc(36rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  max-height: 82vh;
  overflow-y: auto;
}

.modal-title {
  font-size: 32rpx;
  font-weight: 600;
  color: var(--text);
}

.form-label {
  display: block;
  font-size: 24rpx;
  color: var(--text-2);
  margin: 20rpx 0 10rpx;
  font-weight: 500;
}

.form-input {
  width: 100%;
  background: var(--surface-muted);
  border-radius: 18rpx;
  padding: 18rpx 22rpx;
  font-size: 27rpx;
  color: var(--text);
  box-sizing: border-box;
}

.form-textarea {
  width: 100%;
  min-height: 160rpx;
  background: var(--surface-muted);
  border-radius: 18rpx;
  padding: 18rpx 22rpx;
  font-size: 27rpx;
  color: var(--text);
  line-height: 1.55;
  box-sizing: border-box;
}
</style>

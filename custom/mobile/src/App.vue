<script setup lang="ts">
import { onLaunch } from '@dcloudio/uni-app'
import { getTheme, setTheme } from './utils/theme'

onLaunch(() => {
  setTheme(getTheme())
})
</script>

<style>
/* 默认：温润暖白纸感 + 森林墨绿 + 琥珀金点缀 */
page {
  --bg: #F5F3EE;
  --bg-glow: rgba(27, 77, 67, 0.08);
  --surface: #FFFFFF;
  --surface-elevated: #FCFBF8;
  --surface-muted: #EDEAE2;
  --line: rgba(28, 25, 23, 0.065);
  --line-strong: rgba(28, 25, 23, 0.13);
  --text: #1A1816;
  --text-2: #57524C;
  --muted: #938C82;
  --accent: #1B4D43;
  --accent-2: #2E7364;
  --accent-soft: #E5F0EC;
  --accent-ink: #FFFFFF;
  --hero-grad: linear-gradient(135deg, #163E36 0%, #245F53 55%, #377D6D 100%);
  --gold: #C8963E;
  --gold-soft: #FBF3E2;
  --warn: #A35D0E;
  --warn-soft: #FBF2E1;
  --danger: #B43838;
  --danger-soft: #FCECEC;
  --ok: #1E644A;
  --ok-soft: #E5F3EC;
  --blue: #2563A6;
  --blue-soft: #E9F1FA;
  --purple: #644A9A;
  --purple-soft: #F1ECF9;
  --shadow-xs: 0 3rpx 10rpx rgba(28, 25, 23, 0.035);
  --shadow: 0 10rpx 32rpx rgba(28, 25, 23, 0.06);
  --shadow-lg: 0 18rpx 48rpx rgba(27, 77, 67, 0.16);
  --radius-sm: 18rpx;
  --radius-md: 24rpx;
  --radius-lg: 32rpx;

  background-color: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
  font-size: 28rpx;
  -webkit-font-smoothing: antialiased;
}

/* 极光晴岚：通透现代科技风 */
.theme-aurora {
  --bg: #F2F6FC;
  --bg-glow: rgba(37, 99, 235, 0.10);
  --surface: #FFFFFF;
  --surface-elevated: #F8FAFE;
  --surface-muted: #E8EEF7;
  --line: rgba(15, 23, 42, 0.065);
  --line-strong: rgba(15, 23, 42, 0.13);
  --text: #0F172A;
  --text-2: #475569;
  --muted: #7B879B;
  --accent: #2563EB;
  --accent-2: #0EA5A4;
  --accent-soft: #E6F0FE;
  --accent-ink: #FFFFFF;
  --hero-grad: linear-gradient(135deg, #1E3A8A 0%, #2563EB 52%, #0EA5A4 100%);
  --gold: #D97706;
  --gold-soft: #FEF3C7;
  --warn: #B45309;
  --warn-soft: #FEF3C7;
  --danger: #DC2626;
  --danger-soft: #FEE2E2;
  --ok: #0F766E;
  --ok-soft: #CCFBF1;
  --blue: #1D4ED8;
  --blue-soft: #DBEAFE;
  --purple: #6D28D9;
  --purple-soft: #EDE9FE;
  --shadow: 0 10rpx 32rpx rgba(37, 99, 235, 0.07);
  --shadow-lg: 0 18rpx 48rpx rgba(37, 99, 235, 0.18);
}

/* 曜石暗色：深邃质感暗黑模式 */
.theme-dark {
  --bg: #111312;
  --bg-glow: rgba(126, 181, 166, 0.12);
  --surface: #1B1E1D;
  --surface-elevated: #222624;
  --surface-muted: #282D2B;
  --line: rgba(255, 255, 255, 0.07);
  --line-strong: rgba(255, 255, 255, 0.13);
  --text: #F2F0EC;
  --text-2: #C0BBB2;
  --muted: #848884;
  --accent: #7EB5A6;
  --accent-2: #A0CCC0;
  --accent-soft: rgba(126, 181, 166, 0.16);
  --accent-ink: #0F1E1A;
  --hero-grad: linear-gradient(135deg, #1B2C28 0%, #244039 55%, #2E5249 100%);
  --gold: #E6BE73;
  --gold-soft: rgba(230, 190, 115, 0.14);
  --warn: #E2B366;
  --warn-soft: rgba(226, 179, 102, 0.15);
  --danger: #EC9393;
  --danger-soft: rgba(236, 147, 147, 0.16);
  --ok: #7EB5A6;
  --ok-soft: rgba(126, 181, 166, 0.16);
  --blue: #89B8F0;
  --blue-soft: rgba(137, 184, 240, 0.15);
  --purple: #B8A3E8;
  --purple-soft: rgba(184, 163, 232, 0.15);
  --shadow-xs: 0 3rpx 10rpx rgba(0, 0, 0, 0.26);
  --shadow: 0 12rpx 34rpx rgba(0, 0, 0, 0.34);
  --shadow-lg: 0 20rpx 52rpx rgba(0, 0, 0, 0.48);
}

.shell {
  min-height: 100vh;
  background-color: var(--bg);
  color: var(--text);
  box-sizing: border-box;
}

.paper-card {
  background: var(--surface);
  border-radius: var(--radius-lg);
  padding: 28rpx 30rpx;
  margin-bottom: 22rpx;
  box-shadow: var(--shadow);
  border: 1rpx solid var(--line);
}

.group-card {
  background: var(--surface);
  border-radius: var(--radius-lg);
  padding: 6rpx 28rpx;
  margin-bottom: 22rpx;
  box-shadow: var(--shadow);
  border: 1rpx solid var(--line);
}

.btn-accent {
  background: linear-gradient(135deg, var(--accent), var(--accent-2));
  color: var(--accent-ink);
  font-weight: 600;
  border-radius: 22rpx;
  font-size: 28rpx;
  line-height: 84rpx;
  height: 84rpx;
  border: none;
  box-shadow: 0 8rpx 22rpx rgba(27, 77, 67, 0.20);
}

.btn-accent::after,
.btn-soft::after,
.btn-danger-soft::after {
  border: none;
}

.btn-soft {
  background: var(--surface-muted);
  color: var(--text);
  font-weight: 500;
  border-radius: 20rpx;
  font-size: 26rpx;
  line-height: 78rpx;
  height: 78rpx;
  border: none;
}

.btn-danger-soft {
  background: var(--danger-soft);
  color: var(--danger);
  font-weight: 500;
  border-radius: 20rpx;
  font-size: 26rpx;
  line-height: 78rpx;
  height: 78rpx;
  border: none;
}

.tap-fade {
  opacity: 0.78;
  transform: scale(0.98);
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
  background: rgba(15, 18, 17, 0.48);
  backdrop-filter: blur(6px);
  display: flex;
  align-items: flex-end;
  justify-content: center;
  z-index: 9999;
}

.modal-sheet {
  width: 100%;
  background: var(--surface);
  border-radius: 38rpx 38rpx 0 0;
  padding: 24rpx 32rpx calc(44rpx + env(safe-area-inset-bottom) + var(--window-bottom, 0px));
  box-sizing: border-box;
  max-height: 78vh;
  overflow-y: auto;
  box-shadow: var(--shadow-lg);
}

.sheet-handle {
  width: 72rpx;
  height: 8rpx;
  border-radius: 999rpx;
  background: var(--line-strong);
  margin: 0 auto 22rpx;
}

.modal-title {
  font-size: 32rpx;
  font-weight: 700;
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
  height: 84rpx;
  line-height: 84rpx;
  background: var(--surface-muted);
  border-radius: 20rpx;
  padding: 0 24rpx;
  font-size: 27rpx;
  color: var(--text);
  box-sizing: border-box;
}

.form-textarea {
  width: 100%;
  min-height: 168rpx;
  background: var(--surface-muted);
  border-radius: 20rpx;
  padding: 18rpx 24rpx;
  font-size: 27rpx;
  color: var(--text);
  line-height: 1.58;
  box-sizing: border-box;
}
</style>

# WuLi Mobile（uni-app Vue 3）

基于 **uni-app (Vue 3 + TypeScript)** 的跨端联动移动端工程，支持编译为：
- **微信小程序**（`mp-weixin`）
- **H5**
- **iOS / Android App**（用 HBuilderX 导入发行）

## 页面结构
1. `src/pages/index/index.vue`：遥控台首页（设备在线状态、快捷指令、快速下发、最近任务）
2. `src/pages/bind/bind.vue`：设备绑定页（配置云端 Relay 地址、6 位配对码绑定本机）
3. `src/pages/task/task.vue`：任务详情与远程审批页（实时时间线、允许/拒绝审批弹窗）
4. `src/pages/assets/assets.vue`：产物中心（汇总视频/音频/图片/文档链接）

## 快速启动
```bash
cd custom/mobile
npm install

# 1. 编译微信小程序（产物在 dist/dev/mp-weixin，用微信开发者工具导入）
npm run dev:mp-weixin

# 2. 本地 H5 调试
npm run dev:h5
```

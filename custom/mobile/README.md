# WuLi Mobile（uni-app Vue 3）

面向**个人 AI 工作台**的跨端移动端工程（基于 **uni-app Vue 3 + TypeScript**），支持编译为 **微信小程序**、**H5** 与 **iOS / Android App**。

## 页面结构（4 个核心 Tab + 2 个二级页）
1. `src/pages/home/home.vue`：**工作台**（极光 Hero 概览卡、待审批置顶确认、6 大能力宫格、最近动态）
2. `src/pages/index/index.vue`：**对话**（通用 AI 助理与电脑遥控、工具状态胶囊、内嵌远程审批、知识库开关与快捷技能条）
3. `src/pages/kb/kb.vue`：**资料**（知识库文档检索与跨会话长期记忆切换）
4. `src/pages/bind/bind.vue`：**我的**（已绑定电脑状态与能力标签、最近产出物汇总、`uni.scanCode` 扫码绑定、Relay 地址与双主题切换）
5. `src/pages/task/task.vue`：任务详情与实时事件时间线
6. `src/pages/assets/assets.vue`：全部产出物分类筛选

## 双主题
通过 `src/utils/theme.ts` 支持 **曜石深色（默认） / 温润浅色** 一键切换并本地持久化。

## 快速启动
```bash
cd custom/mobile
npm install

# 1. 编译微信小程序（用微信开发者工具导入 dist/dev/mp-weixin）
npm run dev:mp-weixin

# 2. 本地 H5 调试
npm run dev:h5
```

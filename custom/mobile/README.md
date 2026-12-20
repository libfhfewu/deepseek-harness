# WuLi Mobile（uni-app Vue 3）

面向大众用户的 **AI 协同工作台** 跨端移动端工程（基于 **uni-app Vue 3 + TypeScript**），支持编译为 **微信小程序**、**H5** 与 **iOS / Android App**。

## 页面结构（4 个核心 Tab + 4 个二级页）
1. `src/pages/home/home.vue`：**工作台**（实时设备状态、新用户 3 步引导、4 项核心概览、待确认审批置顶、常用能力宫格、推荐场景横滑卡片、最近动态）
2. `src/pages/index/index.vue`：**对话**（任务分类筛选、空状态引导模板、多模式切换、草稿自动保存、追问/收藏/重试/复制、内嵌远程审批与产物直览）
3. `src/pages/kb/kb.vue`：**资料**（知识库检索历史与热门词、结果展开/复制/引用；可增删改、分类筛选并引用到对话的长期记忆）
4. `src/pages/bind/bind.vue`：**我的**（个人工作台统计、扫码/配对码绑定、功能与帮助入口、默认模式与自动轮询设置、临时缓存清理、服务地址测速与双主题切换）
5. `src/pages/templates/templates.vue`：**场景与指令中心**（6 大场景分类内置模板、搜索、收藏、自定义新建/编辑/删除与一键使用）
6. `src/pages/guide/guide.vue`：**使用指南**（3 步快速开始、核心能力速览、可折叠 FAQ）
7. `src/pages/task/task.vue`：**任务详情**（中文状态与类型、收藏、复制完整记录、继续追问、图片预览、执行时间轴色标与时间戳）
8. `src/pages/assets/assets.vue`：**产出归档**（关键词搜索、分类数量角标、图片直览、跳转来源任务与链接复制）

## 共享工具层
- `src/utils/format.ts`：统一中文枚举映射、相对/精确时间、事件色标与剪贴板提示
- `src/utils/storage.ts`：场景模板、自定义指令、长期记忆、检索历史、收藏夹、草稿与偏好设置本地持久化
- `src/utils/theme.ts`：温润暖白纸感（默认）/ 炭灰深色双主题切换与持久化

## 快速启动
```bash
cd custom/mobile
npm install

# 1. 编译微信小程序（用微信开发者工具导入 dist/dev/mp-weixin 或 dist/build/mp-weixin）
npm run dev:mp-weixin
npm run build:mp-weixin

# 2. 本地 H5 调试与构建
npm run dev:h5
npm run build:h5
```

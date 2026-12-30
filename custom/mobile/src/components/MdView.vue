<template>
  <view class="md-root">
    <view v-for="(block, bIdx) in blocks" :key="bIdx" class="md-block">
      <!-- 标题 -->
      <view v-if="block.type === 'heading'" :class="['md-h', `md-h${block.level}`]">
        <template v-for="(seg, sIdx) in block.inlines" :key="sIdx">
          <text v-if="seg.kind === 'code'" class="md-inline-code">{{ seg.text }}</text>
          <text v-else-if="seg.kind === 'link'" class="md-link" @click.stop="onLink(seg.url)">{{ seg.text }}</text>
          <text v-else class="md-h-text">{{ seg.text }}</text>
        </template>
      </view>

      <!-- 代码块 / Diff 块 -->
      <view v-else-if="block.type === 'code'" class="md-code-card" @click.stop>
        <view class="md-code-head">
          <text class="md-code-lang">{{ block.lang || (isDiffCode(block.lang, block.code) ? 'diff' : 'code') }}</text>
          <text class="md-code-copy" @click="copyCode(block.code)">复制代码</text>
        </view>
        <scroll-view scroll-x class="md-code-scroll">
          <view v-if="isDiffCode(block.lang, block.code)" class="md-diff-body">
            <text
              v-for="(dline, dIdx) in parseDiff(block.code)"
              :key="dIdx"
              :class="['md-diff-line', `diff-${dline.kind}`]"
              selectable
            >{{ dline.text || ' ' }}</text>
          </view>
          <text v-else class="md-code-text" selectable>{{ block.code }}</text>
        </scroll-view>
      </view>

      <!-- 引用块 -->
      <view v-else-if="block.type === 'quote'" class="md-quote">
        <template v-for="(seg, sIdx) in block.inlines" :key="sIdx">
          <text v-if="seg.kind === 'bold'" class="md-bold">{{ seg.text }}</text>
          <text v-else-if="seg.kind === 'italic'" class="md-italic">{{ seg.text }}</text>
          <text v-else-if="seg.kind === 'code'" class="md-inline-code">{{ seg.text }}</text>
          <text v-else-if="seg.kind === 'link'" class="md-link" @click.stop="onLink(seg.url)">{{ seg.text }}</text>
          <text v-else>{{ seg.text }}</text>
        </template>
      </view>

      <!-- 列表 -->
      <view v-else-if="block.type === 'list'" class="md-list">
        <view v-for="(item, lIdx) in block.items" :key="lIdx" class="md-li">
          <text class="md-li-mark">{{ block.ordered ? `${item.index}.` : '•' }}</text>
          <view class="md-li-body">
            <template v-for="(seg, sIdx) in item.inlines" :key="sIdx">
              <text v-if="seg.kind === 'bold'" class="md-bold">{{ seg.text }}</text>
              <text v-else-if="seg.kind === 'italic'" class="md-italic">{{ seg.text }}</text>
              <text v-else-if="seg.kind === 'code'" class="md-inline-code">{{ seg.text }}</text>
              <text v-else-if="seg.kind === 'link'" class="md-link" @click.stop="onLink(seg.url)">{{ seg.text }}</text>
              <text v-else>{{ seg.text }}</text>
            </template>
          </view>
        </view>
      </view>

      <!-- 分隔线 -->
      <view v-else-if="block.type === 'hr'" class="md-hr" />

      <!-- 段落 -->
      <view v-else class="md-p">
        <template v-for="(seg, sIdx) in block.inlines" :key="sIdx">
          <text v-if="seg.kind === 'bold'" class="md-bold">{{ seg.text }}</text>
          <text v-else-if="seg.kind === 'italic'" class="md-italic">{{ seg.text }}</text>
          <text v-else-if="seg.kind === 'code'" class="md-inline-code">{{ seg.text }}</text>
          <text v-else-if="seg.kind === 'link'" class="md-link" @click.stop="onLink(seg.url)">{{ seg.text }}</text>
          <text v-else>{{ seg.text }}</text>
        </template>
      </view>
    </view>

    <!-- 流式吐字脉冲光标 -->
    <view v-if="streaming" class="md-cursor" />
  </view>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { looksLikeDiff, parseDiffLines } from '../utils/diff'
import { copyTextWithToast } from '../utils/format'
import { parseMarkdown } from '../utils/markdown'

const props = defineProps<{
  content: string
  streaming?: boolean
}>()

const blocks = computed(() => parseMarkdown(props.content || ''))

function isDiffCode(lang: string, code: string): boolean {
  return lang.toLowerCase() === 'diff' || looksLikeDiff(code)
}

function parseDiff(code: string) {
  return parseDiffLines(code)
}

function copyCode(code: string) {
  copyTextWithToast(code, '已复制代码')
}

function onLink(url?: string) {
  if (!url) return
  copyTextWithToast(url, '已复制链接')
}
</script>

<style scoped>
.md-root {
  color: var(--text);
  font-size: 27rpx;
  line-height: 1.68;
  word-break: break-word;
}
.md-block { margin-bottom: 12rpx; }
.md-block:last-child { margin-bottom: 0; }
.md-p { color: var(--text); white-space: pre-wrap; }
.md-h { margin-top: 16rpx; margin-bottom: 8rpx; line-height: 1.38; }
.md-h1 .md-h-text { font-size: 34rpx; font-weight: 700; color: var(--text); }
.md-h2 .md-h-text { font-size: 31rpx; font-weight: 700; color: var(--text); }
.md-h3 .md-h-text { font-size: 29rpx; font-weight: 600; color: var(--text); }
.md-h4 .md-h-text { font-size: 27rpx; font-weight: 600; color: var(--text-2); }
.md-bold { font-weight: 700; color: var(--text); }
.md-italic { font-style: italic; color: var(--text-2); }
.md-link { color: var(--accent); text-decoration: underline; }
.md-inline-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 24rpx;
  background: var(--surface-muted);
  color: var(--accent);
  padding: 2rpx 10rpx;
  border-radius: 8rpx;
  margin: 0 2rpx;
}
.md-quote {
  border-left: 6rpx solid var(--accent);
  background: var(--accent-soft);
  padding: 12rpx 18rpx;
  border-radius: 0 14rpx 14rpx 0;
  color: var(--text-2);
  font-size: 25rpx;
  white-space: pre-wrap;
}
.md-list { display: flex; flex-direction: column; gap: 8rpx; }
.md-li { display: flex; align-items: flex-start; gap: 10rpx; }
.md-li-mark { color: var(--accent); font-weight: 600; flex-shrink: 0; min-width: 24rpx; line-height: 1.68; }
.md-li-body { flex: 1; min-width: 0; white-space: pre-wrap; }
.md-hr { height: 1rpx; background: var(--line); margin: 16rpx 0; }
.md-code-card {
  background: #1B1E1D;
  border-radius: 18rpx;
  overflow: hidden;
  margin: 10rpx 0;
}
.md-code-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10rpx 18rpx;
  background: rgba(255, 255, 255, 0.06);
}
.md-code-lang {
  font-size: 21rpx;
  color: #9FB5AE;
  text-transform: uppercase;
  letter-spacing: 1rpx;
  font-weight: 500;
}
.md-code-copy {
  font-size: 21rpx;
  color: #8FC4B5;
  font-weight: 500;
}
.md-code-scroll {
  width: 100%;
  padding: 16rpx 18rpx;
  box-sizing: border-box;
}
.md-code-text {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 23rpx;
  line-height: 1.55;
  color: #E8ECEA;
  white-space: pre;
}
.md-diff-body { display: flex; flex-direction: column; }
.md-diff-line {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 22rpx;
  line-height: 1.5;
  white-space: pre;
  padding: 0 8rpx;
  border-radius: 4rpx;
}
.diff-add { background: rgba(68, 189, 128, 0.18); color: #8DE0B2; }
.diff-del { background: rgba(235, 96, 96, 0.18); color: #F5A3A3; }
.diff-hdr { color: #8FC4B5; font-weight: 600; }
.diff-ctx { color: #D1D6D3; }
.md-cursor {
  display: inline-block;
  width: 10rpx;
  height: 26rpx;
  border-radius: 4rpx;
  background: var(--accent);
  vertical-align: middle;
  margin-left: 4rpx;
  animation: blink 1s ease-in-out infinite;
}
@keyframes blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.25; }
}
</style>

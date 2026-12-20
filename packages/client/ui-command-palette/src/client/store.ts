/** 全局命令面板开关与搜索状态 store。 */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'

/** 命令面板状态。 */
export interface CommandPaletteState {
  open: boolean
  query: string
  activeIndex: number
}

/** 命令面板变更动作。 */
export type CommandPaletteActions = {
  open(draft: CommandPaletteState): void
  close(draft: CommandPaletteState): void
  setQuery(draft: CommandPaletteState, query: string): void
  setActiveIndex(draft: CommandPaletteState, index: number): void
}

/**
 * 创建命令面板 root 级状态 store。
 * @returns 包含开关、搜索词与当前高亮索引的 store 句柄。
 */
export function createCommandPaletteStore(): EngineStoreHandle<CommandPaletteState, CommandPaletteActions> {
  return defineStore({
    init: (): CommandPaletteState => ({ open: false, query: '', activeIndex: 0 }),
    actions: {
      open: (draft) => {
        draft.open = true
        draft.query = ''
        draft.activeIndex = 0
      },
      close: (draft) => {
        draft.open = false
        draft.query = ''
        draft.activeIndex = 0
      },
      setQuery: (draft, query: string) => {
        draft.query = query
        draft.activeIndex = 0
      },
      setActiveIndex: (draft, index: number) => {
        draft.activeIndex = index
      },
    },
  })
}

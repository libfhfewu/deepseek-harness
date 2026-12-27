/**
 * 个人工作台浏览器端入口（dsh-custom-workbench）：
 * 1. 侧栏注册「行动中心」（order: 3），主区展示 /workbench 今日概览；
 * 2. 全局注册 Ctrl/Cmd + K 命令面板浮层，接入 /workbench-api/search 跨模块模糊搜索。
 */
window.__ModuleLoader__.load({
  id: 'dsh-custom-workbench',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const PANEL_ID = 'custom-workbench'

    const PALETTE_ITEMS = [
      { id: 'nav-chat', group: '导航', title: '返回对话首页', hint: '主对话与快捷场景', panelId: null, keywords: 'chat home 对话 首页' },
      { id: 'nav-workbench', group: '导航', title: '行动中心 · 今日概览', hint: '待办、健康探针与省 Token 总账', panelId: 'custom-workbench', keywords: 'action overview 行动 概览 待办' },
      { id: 'nav-skills', group: '导航', title: '技能中心', hint: '搜索、收藏与自建技能 SOP', panelId: 'wuli-skills', keywords: 'skill 技能 模板' },
      { id: 'nav-kb', group: '导航', title: '知识库', hint: '文档入库、目录精读与混合检索', panelId: 'custom-kb', keywords: 'kb rag 知识库 文档' },
      { id: 'nav-studio', group: '导航', title: '创作中心', hint: '生图、生视频、配音与作品库', panelId: 'custom-studio', keywords: 'studio 创作 配音 生图' },
      { id: 'nav-canvas', group: '导航', title: '视频创作画布', hint: '无限画布分镜编排与导出', panelId: 'custom-canvas', keywords: 'canvas 视频 分镜 画布' },
      { id: 'nav-rsi', group: '导航', title: '评测与进化', hint: '双时序记忆、五维评测与 RSI 门禁', panelId: 'custom-rsi-loop', keywords: 'rsi eval memory 评测 进化 记忆' },
    ]

    function detectTheme() {
      try {
        const html = document.documentElement
        const attr = (html.getAttribute('data-theme') || html.getAttribute('data-color-scheme') || '').toLowerCase()
        if (attr.includes('dark')) return 'dark'
        if (attr.includes('light')) return 'light'
        if (document.body.hasAttribute('data-ds-dark-theme') || html.classList.contains('dark')) return 'dark'
      } catch (_err) {
        // 忽略探测失败
      }
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }

    function WorkbenchIcon(props) {
      const size = (props && props.size) || 16
      return React.createElement(
        'svg',
        {
          width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true', style: { flexShrink: 0 },
        },
        React.createElement('rect', { x: '3', y: '3', width: '7', height: '7', rx: '1.5' }),
        React.createElement('rect', { x: '14', y: '3', width: '7', height: '7', rx: '1.5' }),
        React.createElement('rect', { x: '3', y: '14', width: '7', height: '7', rx: '1.5' }),
        React.createElement('rect', { x: '14', y: '14', width: '7', height: '7', rx: '1.5' }),
      )
    }

    function CommandPaletteOverlay({ open, onClose, onSelect }) {
      const [query, setQuery] = React.useState('')
      const [cursor, setCursor] = React.useState(0)
      const [remoteItems, setRemoteItems] = React.useState(null)
      const [searching, setSearching] = React.useState(false)
      const inputRef = React.useRef(null)

      const localFiltered = React.useMemo(() => {
        const q = query.trim().toLowerCase()
        if (!q) return PALETTE_ITEMS
        return PALETTE_ITEMS.filter((it) => `${it.title} ${it.hint} ${it.keywords}`.toLowerCase().includes(q))
      }, [query])

      React.useEffect(() => {
        if (open) {
          setQuery('')
          setCursor(0)
          setRemoteItems(null)
          setSearching(false)
          setTimeout(() => inputRef.current?.focus(), 0)
        }
      }, [open])

      React.useEffect(() => {
        if (!open) return
        const q = query.trim()
        if (!q) {
          setRemoteItems(null)
          setSearching(false)
          return
        }
        let canceled = false
        setSearching(true)
        const timer = setTimeout(() => {
          fetch(`/workbench-api/search?q=${encodeURIComponent(q)}&limit=18`)
            .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
            .then((data) => {
              if (!canceled && data && Array.isArray(data.items)) {
                setRemoteItems(data.items)
                setCursor(0)
              }
            })
            .catch(() => {
              if (!canceled) setRemoteItems(null)
            })
            .finally(() => {
              if (!canceled) setSearching(false)
            })
        }, 160)
        return () => {
          canceled = true
          clearTimeout(timer)
        }
      }, [open, query])

      const filtered = query.trim() && remoteItems ? remoteItems : localFiltered

      if (!open) return null
      const dark = detectTheme() === 'dark'
      const bg = dark ? '#1c1c1a' : '#ffffff'
      const fg = dark ? '#f0eee8' : '#1c1c1a'
      const muted = dark ? '#a19e96' : '#5c5b56'
      const line = dark ? 'rgba(240,238,232,0.12)' : 'rgba(28,28,26,0.12)'
      const accentBg = dark ? 'rgba(126,181,166,0.16)' : 'rgba(31,78,70,0.10)'
      const accentFg = dark ? '#7eb5a6' : '#1f4e46'

      return createPortal(
        React.createElement('div', {
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': '全局命令面板',
          onClick: onClose,
          style: {
            position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(16,18,17,0.45)',
            backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '14vh',
          },
        },
          React.createElement('div', {
            onClick: (e) => e.stopPropagation(),
            style: {
              width: 'min(580px, calc(100vw - 24px))', background: bg, color: fg,
              border: `1px solid ${line}`, borderRadius: 14, overflow: 'hidden',
              boxShadow: '0 24px 64px rgba(0,0,0,0.32)',
            },
          },
            React.createElement('input', {
              ref: inputRef,
              value: query,
              placeholder: '搜页面、知识库文档、视频项目、角色、作品或记忆…（Esc 关闭）',
              onChange: (e) => { setQuery(e.target.value); setCursor(0) },
              onKeyDown: (e) => {
                if (e.key === 'Escape') onClose()
                else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(Math.max(0, filtered.length - 1), c + 1)) }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)) }
                else if (e.key === 'Enter' && filtered[cursor]) { onSelect(filtered[cursor].panelId); onClose() }
              },
              style: {
                width: '100%', boxSizing: 'border-box', border: 'none', borderBottom: `1px solid ${line}`,
                background: 'transparent', color: fg, padding: '14px 16px', fontSize: 15, outline: 'none',
              },
            }),
            React.createElement('div', { style: { maxHeight: 360, overflowY: 'auto', padding: 6 } },
              searching && filtered.length === 0
                ? React.createElement('div', { style: { padding: 24, textAlign: 'center', color: muted, fontSize: 13 } }, '正在跨模块检索…')
                : filtered.length === 0
                  ? React.createElement('div', { style: { padding: 24, textAlign: 'center', color: muted, fontSize: 13 } }, '无匹配命令或内容')
                  : filtered.map((item, idx) =>
                    React.createElement('button', {
                      key: item.id, type: 'button',
                      onMouseEnter: () => setCursor(idx),
                      onClick: () => { onSelect(item.panelId); onClose() },
                      style: {
                        width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10,
                        border: 'none', borderRadius: 8, padding: '9px 12px', cursor: 'pointer', textAlign: 'left',
                        background: idx === cursor ? accentBg : 'transparent', color: idx === cursor ? accentFg : fg,
                      },
                    },
                      React.createElement('span', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
                        React.createElement('span', {
                          style: {
                            fontSize: 11, padding: '1px 7px', borderRadius: 999, flexShrink: 0,
                            background: accentBg, color: accentFg,
                          },
                        }, item.group || '跳转'),
                        React.createElement('span', {
                          style: { fontWeight: 550, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                        }, item.title),
                      ),
                      React.createElement('span', {
                        style: { fontSize: 12, color: muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '40%' },
                      }, item.hint),
                    ),
                  ),
            ),
          ),
        ),
        document.body,
      )
    }

    function WorkbenchPanel({ selectPanel }) {
      const iframeRef = React.useRef(null)
      const [theme] = React.useState(() => detectTheme())

      React.useEffect(() => {
        const syncTheme = () => {
          try {
            iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-workbench-theme', theme: detectTheme() }, '*')
          } catch (_err) {
            // 忽略未就绪
          }
        }
        const onMessage = (e) => {
          if (e.data && e.data.type === 'dsh-workbench-nav') {
            selectPanel(e.data.panelId ?? null)
          }
        }
        const observer = new MutationObserver(syncTheme)
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-color-scheme'] })
        observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-ds-dark-theme'] })
        window.addEventListener('message', onMessage)
        return () => {
          observer.disconnect()
          window.removeEventListener('message', onMessage)
        }
      }, [selectPanel])

      return React.createElement('iframe', {
        ref: iframeRef,
        src: `/workbench?embed=1&theme=${theme}`,
        title: '行动中心',
        onLoad: () => {
          try {
            iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-workbench-theme', theme: detectTheme() }, '*')
          } catch (_err) {
            // 忽略
          }
        },
        style: { width: '100%', height: '100%', border: 'none', display: 'block', background: 'transparent' },
      })
    }

    function PaletteHost({ selectPanel }) {
      const [open, setOpen] = React.useState(false)
      React.useEffect(() => {
        const onKey = (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault()
            setOpen((v) => !v)
          }
        }
        const onMsg = (e) => {
          if (e.data && e.data.type === 'dsh-open-palette') setOpen(true)
        }
        window.addEventListener('keydown', onKey)
        window.addEventListener('message', onMsg)
        return () => {
          window.removeEventListener('keydown', onKey)
          window.removeEventListener('message', onMsg)
        }
      }, [])
      return React.createElement(CommandPaletteOverlay, {
        open,
        onClose: () => setOpen(false),
        onSelect: selectPanel,
      })
    }

    return {
      name: 'dsh-custom-workbench',
      inject: ['slots', 'layout'],
      apply(ctx) {
        const selectPanel = (id) => ctx.layout.selectPanel(id)
        ctx.effect(function* () {
          yield ctx.slots.inject('main', () =>
            ctx.slots.register(
              { name: 'main', key: PANEL_ID, inject: () => ({ selectPanel }) },
              WorkbenchPanel,
            ),
          )
          yield ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 3, label: '行动中心' }, WorkbenchIcon),
          )
          yield ctx.slots.inject('settings.launcher', () =>
            ctx.slots.register({ name: 'settings.launcher', priority: 90 }, () => React.createElement(PaletteHost, { selectPanel })),
          )
        })
      },
    }
  },
})

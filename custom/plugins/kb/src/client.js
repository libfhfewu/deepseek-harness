/**
 * DeepSeek Harness 浏览器端原生插件入口（Lazy-CJS 格式，供 dsh-client-modules 自动加载）。
 * 1. 在主界面左侧导航栏（sidebar.panellist）注册「知识库」入口，主区域（main）无缝嵌入管理台；
 * 2. 在聊天输入框左下工具栏（conversation.input.left）注册「知识库」选择按钮，
 *    选中知识库后，每次发消息由 Host 侧 agent/pre-step 自动优先检索并注入相关片段。
 */
window.__ModuleLoader__.load({
  id: 'dsh-custom-kb',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const PANEL_ID = 'custom-kb'

    /** 根据主页面属性和真实背景色亮度判断当前是浅色还是暗色主题。 */
    function detectHostTheme() {
      try {
        const html = document.documentElement
        const attr = (
          html.getAttribute('data-theme') ||
          html.getAttribute('data-color-scheme') ||
          ''
        ).toLowerCase()
        if (attr.includes('dark')) return 'dark'
        if (attr.includes('light')) return 'light'
        if (html.classList.contains('dark')) return 'dark'

        const bg = getComputedStyle(document.body).backgroundColor || ''
        const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
        if (m) {
          const luminance = 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])
          return luminance < 128 ? 'dark' : 'light'
        }
      } catch (_error) {
        // 忽略探测失败，回退系统主题
      }
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
    }

    /** 16x16 线性书本图标。 */
    function KnowledgeBaseIcon(props) {
      const size = (props && props.size) || 16
      return React.createElement(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          style: { flexShrink: 0 },
        },
        React.createElement('path', { d: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20' }),
        React.createElement('path', {
          d: 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z',
        }),
        React.createElement('path', { d: 'M8 7h8' }),
        React.createElement('path', { d: 'M8 11h6' }),
      )
    }

    /** 主内容区面板：无缝内嵌同域 /kb 知识库管理台，并实时同步主题。 */
    function KnowledgeBaseMainPanel({ useSessions, backToChat }) {
      const sessionId = useSessions(state => Object.values(state.byId).find(s => s.retainedBy.mainView > 0)?.id)
      const iframeRef = React.useRef(null)
      const [theme] = React.useState(() => detectHostTheme())
      React.useEffect(() => {
        const controller = new AbortController()
        async function ask(event) {
          if (event.origin !== location.origin || event.source !== iframeRef.current?.contentWindow || event.data?.type !== 'wuli-ask') return
          try {
            if (!sessionId) throw new Error('请先在工作台选择工作区并新建会话')
            const res = await fetch('/kb-api/chat-binding', {
              method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
              body: JSON.stringify({ sessionId, mode: 'collection', collection: event.data.collection }),
            })
            if (!res.ok) throw new Error('未能选择知识库，请刷新后重试')
            if (!controller.signal.aborted) backToChat()
          } catch (error) {
            if (!controller.signal.aborted) event.source.postMessage({ type: 'wuli-error', message: error.message }, location.origin)
          }
        }
        window.addEventListener('message', ask)
        return () => { controller.abort(); window.removeEventListener('message', ask) }
      }, [sessionId, backToChat])

      React.useEffect(() => {
        const syncTheme = () => {
          const next = detectHostTheme()
          try {
            iframeRef.current?.contentWindow?.postMessage(
              { type: 'dsh-kb-theme', theme: next },
              '*',
            )
          } catch (_error) {
            // iframe 尚未加载完成时忽略
          }
        }

        const observer = new MutationObserver(syncTheme)
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['class', 'data-theme', 'data-color-scheme', 'style'],
        })
        observer.observe(document.body, {
          attributes: true,
          attributeFilter: ['class', 'style', 'data-ds-dark-theme'],
        })
        const media = window.matchMedia('(prefers-color-scheme: dark)')
        media.addEventListener('change', syncTheme)
        return () => {
          observer.disconnect()
          media.removeEventListener('change', syncTheme)
        }
      }, [])

      return React.createElement('iframe', {
        ref: iframeRef,
        src: `/kb?embed=1&theme=${theme}`,
        title: '知识库',
        onLoad: () => {
          try {
            iframeRef.current?.contentWindow?.postMessage(
              { type: 'dsh-kb-theme', theme: detectHostTheme() },
              '*',
            )
          } catch (_error) {
            // 忽略异常
          }
        },
        style: {
          width: '100%',
          height: '100%',
          border: 'none',
          display: 'block',
          background: 'transparent',
        },
      })
    }

    /**
     * 聊天输入框工具栏「知识库」选择按钮。
     * 通过 ReactDOM.createPortal 将下拉菜单挂载到 document.body，避免被 composer 容器裁切。
     */
    function ComposerKbPicker(props) {
      const sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
      const buttonRef = React.useRef(null)
      const menuRef = React.useRef(null)
      const [open, setOpen] = React.useState(false)
      const [menuPos, setMenuPos] = React.useState({ left: 0, bottom: 0 })
      const [binding, setBinding] = React.useState({ mode: 'off', collection: '' })
      const [collections, setCollections] = React.useState([])
      const [loading, setLoading] = React.useState(false)
      const [error, setError] = React.useState('')
      const request = React.useRef(0)

      const fetchState = React.useCallback(async () => {
        const revision = ++request.current
        try {
          const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ''
          const res = await fetch(`/kb-api/chat-binding${qs}`)
          if (!res.ok) throw new Error('知识库不可用，请重新连接工作台')
          const data = await res.json()
          if (revision !== request.current) return
          setError('')
          if (data.binding) setBinding(data.binding)
          if (Array.isArray(data.collections)) setCollections(data.collections)
        } catch (error) {
          if (revision === request.current) setError(error.message)
        }
      }, [sessionId])

      React.useEffect(() => {
        fetchState()
        window.addEventListener('wuli-kb-change', fetchState)
        return () => { request.current++; window.removeEventListener('wuli-kb-change', fetchState) }
      }, [fetchState])

      React.useEffect(() => {
        if (!open) return
        const onPointerDown = (event) => {
          const target = event.target
          if (
            buttonRef.current &&
            buttonRef.current.contains(target)
          ) {
            return
          }
          if (menuRef.current && menuRef.current.contains(target)) {
            return
          }
          setOpen(false)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('pointerdown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open])

      const toggleMenu = async () => {
        if (open) {
          setOpen(false)
          return
        }
        if (buttonRef.current) {
          const rect = buttonRef.current.getBoundingClientRect()
          setMenuPos({
            left: Math.max(12, Math.min(rect.left, window.innerWidth - 248)),
            bottom: window.innerHeight - rect.top + 8,
          })
        }
        setOpen(true)
        await fetchState()
      }

      const selectBinding = async (mode, collection) => {
        const revision = ++request.current
        setLoading(true)
        try {
          const res = await fetch('/kb-api/chat-binding', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId, mode, collections: collection }),
          })
          const data = await res.json()
          if (!res.ok) throw new Error(data.error || '保存失败')
          if (revision !== request.current) return
          setError('')
          setBinding(data.binding)
          if (mode !== 'selected') setOpen(false)
        } catch (error) {
          setError(error.message)
        } finally {
          setLoading(false)
        }
      }

      const isActive = binding.mode !== 'off'
      const isDark = detectHostTheme() === 'dark'
      const names = binding.mode === 'collection' ? [binding.collection] : binding.collections ?? []
      const label = error ? '知识库异常' :
        binding.mode === 'all'
          ? '全部知识库'
          : names.length
            ? names.length > 1 ? `${names.length} 个知识库` : `知识库: ${names[0]}`
            : '知识库'

      const buttonStyle = {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        height: '28px',
        padding: '0 10px',
        borderRadius: '999px',
        fontSize: '12px',
        fontWeight: isActive ? 500 : 400,
        cursor: 'pointer',
        border: isActive
          ? `1px solid ${isDark ? '#4f7cff' : '#3b6ef6'}`
          : `1px solid ${isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)'}`,
        background: isActive
          ? isDark
            ? 'rgba(79, 124, 255, 0.18)'
            : 'rgba(59, 110, 246, 0.10)'
          : 'transparent',
        color: isActive
          ? isDark
            ? '#8ab4ff'
            : '#2958db'
          : isDark
            ? '#a6b0c3'
            : '#556070',
        transition: 'background 0.15s, border-color 0.15s',
        whiteSpace: 'nowrap',
      }

      const menuSurfaceStyle = {
        position: 'fixed',
        left: `${menuPos.left}px`,
        bottom: `${menuPos.bottom}px`,
        width: '236px',
        maxHeight: `min(300px, calc(100dvh - ${menuPos.bottom + 8}px))`,
        overflowY: 'auto',
        padding: '6px',
        borderRadius: '10px',
        background: isDark ? '#1c202b' : '#ffffff',
        color: isDark ? '#e6ebf5' : '#181c25',
        border: `1px solid ${isDark ? '#2e364a' : '#e3e7ef'}`,
        boxShadow: isDark
          ? '0 10px 28px rgba(0,0,0,0.5)'
          : '0 10px 28px rgba(16,24,40,0.14)',
        zIndex: 99999,
        fontSize: '13px',
      }

      const renderOption = (key, title, subtitle, selected, onClick) =>
        React.createElement(
          'button',
          {
            key,
            type: 'button',
            disabled: loading,
            onClick,
            style: {
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
              padding: '7px 10px',
              borderRadius: '7px',
              border: 'none',
              textAlign: 'left',
              cursor: 'pointer',
              background: selected
                ? isDark
                  ? 'rgba(79,124,255,0.22)'
                  : '#edf2ff'
                : 'transparent',
              color: selected
                ? isDark
                  ? '#9ec0ff'
                  : '#2958db'
                : 'inherit',
              fontWeight: selected ? 600 : 400,
              fontSize: '13px',
            },
          },
          React.createElement(
            'span',
            { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
            title,
          ),
          subtitle
            ? React.createElement(
                'span',
                { style: { fontSize: '11px', opacity: 0.65, flexShrink: 0 } },
                subtitle,
              )
            : null,
        )

      const menuPortal =
        open && typeof document !== 'undefined'
          ? ReactDOM.createPortal(
              React.createElement(
                'div',
                { ref: menuRef, style: menuSurfaceStyle, role: 'menu' },
                React.createElement(
                  'div',
                  {
                    style: {
                      padding: '4px 10px 6px',
                      fontSize: '11px',
                      opacity: 0.65,
                      borderBottom: `1px solid ${isDark ? '#2a3142' : '#eef1f6'}`,
                      marginBottom: '4px',
                    },
                  },
                  error || '本会话优先检索 · 可多选',
                ),
                renderOption(
                  'off',
                  '关闭（普通聊天）',
                  binding.mode === 'off' ? '✓' : '',
                  binding.mode === 'off',
                  () => selectBinding('off', ''),
                ),
                renderOption(
                  'all',
                  '全部知识库',
                  binding.mode === 'all' ? '✓' : `${collections.length} 个`,
                  binding.mode === 'all',
                  () => selectBinding('all', ''),
                ),
                collections.length > 0
                  ? React.createElement('div', {
                      style: {
                        height: '1px',
                        background: isDark ? '#2a3142' : '#eef1f6',
                        margin: '4px 6px',
                      },
                    })
                  : null,
                ...collections.map((c) => {
                  const selected = names.includes(c.name)
                  const next = selected ? names.filter(n => n !== c.name) : [...names, c.name]
                  return renderOption(
                    `col-${c.name}`,
                    c.name,
                    selected ? `✓ ${c.documentCount} 篇` : `${c.documentCount} 篇`,
                    selected,
                    () => selectBinding(next.length ? 'selected' : 'off', next),
                  )
                }),
                collections.length === 0
                  ? React.createElement(
                      'div',
                      { style: { padding: '8px 10px', fontSize: '12px', opacity: 0.65 } },
                      '暂无知识库，请先在左侧「知识库」导入文档',
                    )
                  : null,
              ),
              document.body,
            )
          : null

      return React.createElement(
        React.Fragment,
        null,
        React.createElement(
          'button',
          {
            ref: buttonRef,
            type: 'button',
            onClick: toggleMenu,
            title: isActive
              ? `当前优先检索：${label}（点击切换或关闭）`
              : '选择知识库：开启后提问将自动优先检索对应文档片段',
            style: buttonStyle,
          },
          React.createElement(KnowledgeBaseIcon, { size: 14 }),
          React.createElement('span', { style: { maxWidth: 'min(28vw, 180px)', overflow: 'hidden', textOverflow: 'ellipsis' } }, label),
        ),
        menuPortal,
      )
    }

    const exports = {}
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    exports.name = 'dsh-custom-kb'
    exports.inject = ['slots', 'layout']
    exports.apply = function apply(ctx) {
      ctx.effect(function* () {
        yield ctx.slots.inject('main', () =>
          ctx.slots.register(
            {
              name: 'main',
              key: PANEL_ID,
              inject: () => ({ backToChat() {
                ctx.layout.selectPanel(null)
                window.dispatchEvent(new Event('wuli-kb-change'))
              } }),
            },
            KnowledgeBaseMainPanel,
          ),
        )
        yield ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 5,
              label: '知识库',
            },
            KnowledgeBaseIcon,
          ),
        )
        yield ctx.slots.inject('conversation.input.left', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.left',
              id: 'custom-kb-picker',
              order: 20,
              inject: (sessionId) => ({ sessionId }),
            },
            ComposerKbPicker,
          ),
        )
      })
    }
    return exports
  },
})

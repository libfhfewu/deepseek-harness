/**
 * 创作中心浏览器端入口（Lazy-CJS 格式，供 dsh-client-modules 自动加载）。
 * 1. 在左侧导航栏（sidebar.panellist）注册「创作中心」入口；
 * 2. 主区域（main）内嵌同域 /studio 工作台，并实时同步浅色/暗色主题。
 */
window.__ModuleLoader__.load({
  id: 'dsh-custom-studio',
  factory(require) {
    const React = require('react')
    const PANEL_ID = 'custom-studio'

    /** 根据主页面属性与背景亮度判断当前主题。 */
    function detectHostTheme() {
      try {
        const html = document.documentElement
        const attr = (html.getAttribute('data-theme') || html.getAttribute('data-color-scheme') || '').toLowerCase()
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
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }

    /** 16x16 调色板图标。 */
    function StudioIcon(props) {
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
        React.createElement('path', {
          d: 'M12 3a9 9 0 1 0 0 18h1.5a2.5 2.5 0 0 0 0-5H12a2 2 0 0 1 0-4h5a4 4 0 0 0 4-4 5 5 0 0 0-5-5z',
        }),
        React.createElement('circle', { cx: '8', cy: '9', r: '1', fill: 'currentColor', stroke: 'none' }),
        React.createElement('circle', { cx: '8', cy: '14', r: '1', fill: 'currentColor', stroke: 'none' }),
        React.createElement('circle', { cx: '12.5', cy: '6.5', r: '1', fill: 'currentColor', stroke: 'none' }),
      )
    }

    /** 主内容区面板：内嵌同域工作台，并同步主题。 */
    function StudioMainPanel() {
      const iframeRef = React.useRef(null)
      const [theme] = React.useState(() => detectHostTheme())

      React.useEffect(() => {
        const syncTheme = () => {
          try {
            iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-studio-theme', theme: detectHostTheme() }, '*')
          } catch (_error) {
            // iframe 尚未加载完成时忽略
          }
        }
        const observer = new MutationObserver(syncTheme)
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-color-scheme', 'style'] })
        observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-ds-dark-theme'] })
        const media = window.matchMedia('(prefers-color-scheme: dark)')
        media.addEventListener('change', syncTheme)
        return () => {
          observer.disconnect()
          media.removeEventListener('change', syncTheme)
        }
      }, [])

      return React.createElement('iframe', {
        ref: iframeRef,
        src: `/studio?embed=1&theme=${theme}`,
        title: '创作中心',
        onLoad: () => {
          try {
            iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-studio-theme', theme: detectHostTheme() }, '*')
          } catch (_error) {
            // 忽略异常
          }
        },
        style: { width: '100%', height: '100%', border: 'none', display: 'block', background: 'transparent' },
      })
    }

    return {
      name: 'dsh-custom-studio',
      inject: ['slots', 'layout'],
      apply(ctx) {
        ctx.effect(function* () {
          yield ctx.slots.inject('main', () =>
            ctx.slots.register(
              {
                name: 'main',
                key: PANEL_ID,
                inject: () => ({
                  backToChat() {
                    ctx.layout.selectPanel(null)
                  },
                }),
              },
              StudioMainPanel,
            ),
          )
          yield ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 6, label: '创作中心' }, StudioIcon),
          )
        })
      },
    }
  },
})

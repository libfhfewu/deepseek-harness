/**
 * 「评测与进化」工作台浏览器端入口（Lazy-CJS 格式）。
 * 在左侧导航栏注册原生入口，主区域内嵌同域 /rsi 工作台并实时同步浅/暗主题。
 */
window.__ModuleLoader__.load({
  id: 'dsh-custom-rsi-loop',
  factory(require) {
    const React = require('react')
    const PANEL_ID = 'custom-rsi'

    function detectHostTheme() {
      try {
        const html = document.documentElement
        const attr = (html.getAttribute('data-theme') || html.getAttribute('data-color-scheme') || '').toLowerCase()
        if (attr.includes('dark')) return 'dark'
        if (attr.includes('light')) return 'light'
        if (document.body.hasAttribute('data-ds-dark-theme') || html.classList.contains('dark')) return 'dark'
      } catch (_error) {
        // 忽略探测异常
      }
      return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    }

    function RsiIcon(props) {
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
        React.createElement('polyline', { points: '22 12 18 12 15 21 9 3 6 12 2 12' }),
      )
    }

    function RsiMainPanel() {
      const iframeRef = React.useRef(null)
      const [theme] = React.useState(() => detectHostTheme())

      React.useEffect(() => {
        const syncTheme = () => {
          try {
            iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-rsi-theme', theme: detectHostTheme() }, '*')
          } catch (_error) {
            // iframe 尚未就绪
          }
        }
        const observer = new MutationObserver(syncTheme)
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-color-scheme'] })
        observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-ds-dark-theme'] })
        return () => observer.disconnect()
      }, [])

      return React.createElement('iframe', {
        ref: iframeRef,
        src: `/rsi?embed=1&theme=${theme}`,
        title: '评测与进化',
        onLoad: () => {
          try {
            iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-rsi-theme', theme: detectHostTheme() }, '*')
          } catch (_error) {
            // 忽略异常
          }
        },
        style: { width: '100%', height: '100%', border: 'none', display: 'block', background: 'transparent' },
      })
    }

    return {
      name: 'dsh-custom-rsi-loop',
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
              RsiMainPanel,
            ),
          )
          yield ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 8, label: '评测与进化' }, RsiIcon),
          )
        })
      },
    }
  },
})

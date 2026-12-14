/** WuLi Agent browser entry. The custom profile serves this module without bundling. */
window.__ModuleLoader__.load({
  id: '@wuli/studio',
  factory(require) {
    const { createElement: h, useState, useCallback } = require('react')
    const { createPortal } = require('react-dom')
    const icons = require('@deepseek-ai/dsh-client-ui-primitives/client')
    const brand = 'WuLi Agent'
    const logo = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">
      <rect width="48" height="48" rx="14" fill="#087969"/>
      <path d="M9 15l6.1 17a2 2 0 0 0 3.8 0L24 19l5.1 13a2 2 0 0 0 3.8 0L39 15" fill="none" stroke="white" stroke-width="4.4" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="24" cy="11" r="3" fill="#adf5c1"/></svg>`)
    const zh = {
      badge: '创作台', slogan: '让知识成为灵感，把想法变成作品。',
      placeholder: '输入任务、粘贴文档，或从知识库中寻找答案…',
      scenes: ['知识库问答', '短视频脚本策划', '深度网页调研', '记忆管理'],
    }
    /** @type {typeof zh} */
    const en = {
      badge: 'Studio', slogan: 'Turn knowledge into ideas, and ideas into work.',
      placeholder: 'Describe a task, paste a document, or ask your knowledge base…',
      scenes: ['Knowledge base', 'Video script', 'Web research', 'Memory'],
    }
    const copy = () => document.documentElement.lang.startsWith('en') ? en : zh
    const scenes = [
      ['kb-rag', icons.IconDatabaseOutlineMedium, '#078578'],
      ['video-script-storyboard', icons.IconPlayOutlineMedium, '#cf6337'],
      ['web-research-brief', icons.IconGlobeOutlineMedium, '#3573cd'],
      ['memory-workflow', icons.IconLightOutlineMedium, '#8961c9'],
    ]
    const Mark = ({ size }) => h('img', { width: size, height: size, src: logo, alt: '' })
    const Name = () => h('span', { className: 'wl-name' }, brand, h('small', null, copy().badge))
    const Placeholder = () => copy().placeholder
    const Hero = () => h('span', { className: 'wl-hero' },
      h('strong', null, h(Mark, { size: 44 }), brand), h('span', null, copy().slogan))
    function Frame({ hero, children }) {
      return h('div', { style: { display: 'contents' } }, hero && h('div', { className: 'wl-paper', 'aria-hidden': true }), children)
    }
    function Scenes({ useInput, inputActions, focus }) {
      const draft = useInput(state => state.draft)
      const draftRev = useInput(state => state.draftRev)
      const phase = useInput(state => state.phase)
      const current = scenes.find(([name]) => draft.startsWith(`/${name} `))?.[0]
      // The options slot shares a narrow row with the workspace controls.
      const [seat, setSeat] = useState(null)
      const anchor = useCallback(node => setSeat(node?.closest('[class~="composerHero"], [class$="_composerHero"]')), [])
      if (!seat) return h('span', { hidden: true, ref: anchor })
      return h('span', { hidden: true, ref: anchor }, createPortal(
        h('div', { className: 'wl-scenes' }, scenes.map(([name, Icon, color], i) =>
          h('button', {
            key: name, type: 'button', style: { '--scene': color }, disabled: phase !== 'plain',
            'aria-pressed': current === name,
            onClick() {
              inputActions.insertText(`/${name} `, { start: 0, end: current ? current.length + 2 : 0, draftRev })
              focus()
            },
          }, h(Icon, { size: 19 }), copy().scenes[i]))), seat))
    }
    function tabBrand() {
      const icons = Array.from(document.querySelectorAll('link[rel="icon"]'), link => [link, link.href])
      for (const [link] of icons) link.href = logo
      const original = document.title
      const sync = () => {
        const index = document.title.lastIndexOf(' — ')
        const title = index < 0 ? brand : document.title.slice(0, index + 3) + brand
        if (document.title !== title) document.title = title
      }
      const observer = new MutationObserver(sync)
      sync()
      observer.observe(document.querySelector('title'), { childList: true, characterData: true, subtree: true })
      return () => {
        observer.disconnect()
        document.title = original
        for (const [link, href] of icons) link.href = href
      }
    }
    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        ctx.effect(tabBrand)
        const register = (name, component, options = {}) => ctx.slots.inject(name, () =>
          ctx.slots.register({ name, ...options }, component))
        register('sidebar.brand.mark', Mark)
        register('sidebar.brand.name', Name)
        register('conversation.hero.brand.mark', Hero)
        register('conversation.hero.frame', Frame, { id: 'wuli-paper' })
        register('conversation.input.placeholder', Placeholder, { select: () => ({}) })
        register('conversation.hero.options', Scenes, {
          id: 'wuli-scenes',
          inject: sessionId => ({ focus() {
            const scope = ctx.sessions.scope(sessionId)
            scope?.get('conversation')?.input.for(scope).focus()
          } }),
        })
      },
    }
  },
  meta: () => ({ stylesheets: { 'studio.css': { text: () => `
    html body, html body[data-ds-dark-theme] {
      --wl: #087969;
      --dsw-alias-state-business-primary: var(--wl);
      --dsw-alias-button-primary-fill: #087969;
      --dsw-alias-button-primary-hover: #056355;
      --dsw-alias-button-info-fill: #087969;
      --dsw-alias-button-info-hover: #056355;
      --dsw-alias-brand-primary-new-colorprimary-new-color: var(--wl);
    }
    html body[data-ds-dark-theme] { --wl: #65d8bf; }
    [contenteditable], input, textarea { caret-color: var(--wl); }
    [data-composer-card]:focus-within { border-color: var(--wl); box-shadow: 0 0 0 3px color-mix(in srgb,var(--wl) 9%,transparent); }
    .wl-name, .wl-hero strong { display: inline-flex; align-items: center; gap: 8px; font-weight: 650; }
    .wl-name { font-size: 15px; white-space: nowrap; }
    .wl-name small { font-size: 11px; line-height: 18px; color: var(--wl); background: color-mix(in srgb,var(--wl) 9%,transparent); padding: 0 5px; border-radius: 4px; }
    [data-composer-seat] [class$="_fishHitbox"] + [class$="_titleGroup"] { display: none; }
    .wl-hero { display: flex; align-items: center; flex-direction: column; gap: 12px; margin-bottom: 16px; color: var(--dsw-alias-label-secondary); font-size: 15px; font-weight: 400; line-height: 22px; text-align: center; }
    .wl-hero strong { font: 650 32px/44px system-ui; gap: 12px; color: var(--dsw-alias-label-primary); }
    .wl-paper { position: absolute; inset: 0; pointer-events: none; z-index: -1; background: radial-gradient(circle, color-mix(in srgb,var(--wl) 15%,transparent) 1px,transparent 1px) center / 22px 22px; mask-image: radial-gradient(ellipse at 50% 44%,black,transparent 70%); }
    [data-composer-card] [data-plugin="dsh-custom-kb"] > button[style*="solid rgb("] {
      border-color: color-mix(in srgb,var(--wl) 55%,transparent) !important;
      background: color-mix(in srgb,var(--wl) 8%,transparent) !important;
      color: var(--wl) !important;
    }
    .wl-scenes { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 10px; margin: 8px var(--dsh-composer-side-clearance) 0; }
    [data-composer-seat] [class$="_composerHero"] { container-type: inline-size; }
    @container (width < 640px) { .wl-scenes { grid-template-columns: repeat(2,minmax(0,1fr)); } }
    .wl-scenes button { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 48px; padding: 8px 4px; border: 1px solid color-mix(in srgb,currentColor 12%,transparent); background: Canvas; border-radius: 8px; font: inherit; font-size: 14px; color: var(--dsw-alias-label-primary); cursor: pointer; }
    .wl-scenes button svg { color: var(--scene); flex: none; }
    body[data-ds-dark-theme] .wl-scenes button { background: #222628; }
    body[data-ds-dark-theme] .wl-scenes button svg { color: color-mix(in srgb,var(--scene) 65%,white); }
    .wl-scenes button:focus-visible { outline: 2px solid var(--wl); outline-offset: 2px; }
    .wl-scenes button[aria-pressed=true] { border-color: var(--wl); background: color-mix(in srgb,var(--wl) 8%,transparent); }
    @media (hover:hover) { .wl-scenes button:hover { border-color: var(--scene); background: color-mix(in srgb,var(--scene) 7%,Canvas); } }
  ` } } }),
})

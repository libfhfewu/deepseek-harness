/** WuLi Agent browser entry. The custom profile serves this module without bundling. */
window.__ModuleLoader__.load({
  id: '@wuli/studio',
  factory(require) {
    const { createElement: h, useState, useCallback, useEffect, useRef } = require('react')
    const { createPortal } = require('react-dom')
    const icons = require('@deepseek-ai/dsh-client-ui-primitives/client')
    const brand = 'WuLi Agent'
    const logo = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">
      <rect width="48" height="48" rx="14" fill="#087969"/>
      <path d="M9 15l6.1 17a2 2 0 0 0 3.8 0L24 19l5.1 13a2 2 0 0 0 3.8 0L39 15" fill="none" stroke="white" stroke-width="4.4" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="24" cy="11" r="3" fill="#adf5c1"/></svg>`)
    const zh = {
      login: '登录', register: '注册', profile: '个人中心', logout: '退出登录', guest: '暂不登录',
      settings: '系统设置', models: '模型与 API 配置', close: '关闭', name: '昵称', save: '保存更改', account: '账号',
      password: '测试密码', confirm: '确认测试密码', accountHint: '输入本地账号', passwordHint: '至少 6 位',
      demo: '本地模拟', notice: '仅保存在当前浏览器，请勿使用真实密码。',
      shared: '工作区、会话和知识库由本机共享，退出不会断开模型授权。',
      invalid: '账号或密码不正确，请重试。', taken: '此账号已注册，请直接登录。', mismatch: '两次输入的密码不一致。',
      unavailable: '无法读取或保存本地账号，请检查浏览器存储权限和安全连接。',
      empty: '请填写有效的账号或昵称。', busy: '处理中…',
      badge: '创作台', slogan: '让知识成为灵感，把想法变成作品。',
      placeholder: '输入任务、粘贴文档，或从知识库中寻找答案…',
      scenes: ['知识库问答', '短视频脚本策划', '深度网页调研', '记忆管理'],
    }
    /** @type {typeof zh} */
    const en = {
      login: 'Sign in', register: 'Register', profile: 'Profile', logout: 'Sign out', guest: 'Continue as guest',
      settings: 'Settings', models: 'Models and API keys', close: 'Close', name: 'Display name', save: 'Save changes', account: 'Username',
      password: 'Test password', confirm: 'Confirm test password', accountHint: 'Local username', passwordHint: 'At least 6 characters',
      demo: 'Local demo', notice: 'Stored in this browser only. Do not use a real password.',
      shared: 'Workspaces, chats and knowledge bases are shared. Signing out does not disconnect model providers.',
      invalid: 'Incorrect username or password.', taken: 'Username already registered. Sign in instead.', mismatch: 'Passwords do not match.',
      unavailable: 'Check browser storage permissions and your secure connection.',
      empty: 'Enter a valid username or display name.', busy: 'Working…',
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
    const activeKey = 'wuli.demo.v1.active'
    const userKey = id => `wuli.demo.v1.user:${id}`
    function readUser(id) {
      if (!id) return null
      const raw = localStorage.getItem(userKey(id))
      if (raw === null) return null
      const user = JSON.parse(raw)
      if (user?.id !== id || typeof user.name !== 'string' || typeof user.salt !== 'string' || typeof user.digest !== 'string') {
        throw new Error('Invalid local demo record')
      }
      return user
    }
    async function derive(password, salt) {
      const encoder = new TextEncoder()
      const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
      const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: 600000 }, key, 256)
      return btoa(String.fromCharCode(...new Uint8Array(bits)))
    }
    function Account({ wide, openSettings }) {
      const t = copy()
      const [user, setUser] = useState(null)
      const [mode, setMode] = useState('login')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const dialog = useRef(null)
      const title = user ? t.profile : t.login
      const avatar = user ? Array.from(user.name)[0].toUpperCase() : h(icons.IconUserOutlineRegular, { size: 18 })
      useEffect(() => {
        function sync(event) {
          if (event?.key && !event.key.startsWith('wuli.demo.v1.')) return
          try {
            setUser(readUser(localStorage.getItem(activeKey)))
            setError('')
          } catch {
            setUser(null)
            setError('unavailable')
          }
        }
        sync()
        window.addEventListener('storage', sync)
        return () => window.removeEventListener('storage', sync)
      }, [])
      function close() {
        dialog.current?.close()
        setMode('login')
        setError('')
      }
      async function submit(event) {
        event.preventDefault()
        if (busy) return
        const data = new FormData(event.currentTarget)
        setBusy(true)
        try {
          if (user) {
            const name = data.get('name').trim()
            if (!name) return setError('empty')
            const updated = { ...user, name }
            localStorage.setItem(userKey(user.id), JSON.stringify(updated))
            setUser(updated)
          } else {
            const name = data.get('account').trim()
            const id = name.toLowerCase()
            if (!id) return setError('empty')
            const password = data.get('password')
            const existing = readUser(id)
            if (mode === 'register') {
              if (password !== data.get('confirm')) return setError('mismatch')
              if (existing) return setError('taken')
              const salt = crypto.randomUUID()
              const digest = await derive(password, salt)
              if (!dialog.current?.open) return
              if (readUser(id)) return setError('taken')
              localStorage.setItem(userKey(id), JSON.stringify({ id, name, salt, digest }))
            } else if (!existing || await derive(password, existing.salt) !== existing.digest) {
              return setError('invalid')
            }
            if (!dialog.current?.open) return
            localStorage.setItem(activeKey, id)
            setUser(readUser(id))
          }
          close()
        } catch {
          setError('unavailable')
        } finally {
          setBusy(false)
        }
      }
      function logout() {
        try {
          localStorage.removeItem(activeKey)
          setUser(null)
          close()
        } catch {
          setError('unavailable')
        }
      }
      function field(key, props) {
        return h('label', { key }, t[key], h('input', { name: key, required: true, maxLength: 32, ...props }))
      }
      const secret = { type: 'password', minLength: 6, maxLength: 128, autoComplete: 'new-password' }
      const action = user ? 'save' : mode
      return h('div', { className: 'wl-account', 'data-wide': wide },
        h('button', { type: 'button', className: 'wl-identity', title, 'aria-label': title, onClick() {
          dialog.current.showModal()
          dialog.current.querySelector('input').focus()
        } }, h('span', { className: 'wl-avatar' }, avatar), wide && h('span', null, user?.name ?? title)),
        h('button', { type: 'button', title: t.settings, 'aria-label': t.settings, onClick: () => openSettings() }, h(icons.IconSettingsOutlineRegular, { size: 18 })),
        createPortal(h('dialog', {
          ref: dialog, className: 'wl-dialog', 'aria-label': user ? title : t[mode],
          onCancel(event) { event.preventDefault(); if (!busy) close() },
          onClose(event) { event.currentTarget.querySelector('form').reset() },
        },
        h('button', { className: 'wl-close', type: 'button', title: t.close, 'aria-label': t.close, disabled: busy, onClick: close }, h(icons.IconCloseOutlineRegular, { size: 18 })),
        h('header', null, h(Mark, { size: 32 }), brand, h('small', null, t.demo)),
        user ? h('h2', null, t.profile, h('small', null, user.id)) : h('div', { className: 'wl-tabs' },
          ['login', 'register'].map(key => h('button', { key, type: 'button', disabled: busy, 'aria-pressed': mode === key,
            onClick() { setMode(key); setError('') } }, t[key]))),
        h('form', { onSubmit: submit, autoComplete: 'off', key: user?.id ?? '' },
          user ? field('name', { defaultValue: user.name }) : [
            field('account', { placeholder: t.accountHint, autoCapitalize: 'none', spellCheck: false }),
            field('password', { ...secret, placeholder: t.passwordHint }),
            mode === 'register' && field('confirm', secret),
          ],
          error && h('div', { role: 'alert' }, t[error]),
          h('p', null, user ? t.shared : t.notice),
          h('button', { className: 'wl-submit', type: 'submit', disabled: busy }, busy ? t.busy : t[action]),
          user && h('button', { type: 'button', onClick() { close(); openSettings('models') } }, t.models),
          h('button', { type: 'button', disabled: busy, onClick: user ? logout : close }, user ? t.logout : t.guest))), document.body))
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
        register('settings.launcher', Account, { priority: -10 })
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
    .wl-account, .wl-identity, .wl-avatar, .wl-dialog header, .wl-tabs { display: flex; align-items: center; }
    .wl-account { width: 100%; gap: 4px; padding: 4px; }
    .wl-account[data-wide=false] { flex-direction: column; padding-inline: 0; }
    .wl-account button, .wl-dialog button { cursor: pointer; background: transparent; border: 0; color: inherit; border-radius: 7px; min-height: 36px; min-width: 36px; font: inherit; }
    .wl-identity { flex: 1; gap: 10px; padding: 4px; font-weight: 500; }
    .wl-identity span + span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .wl-avatar { flex: none; justify-content: center; width: 28px; height: 28px; border-radius: 50%; background: color-mix(in srgb,var(--wl) 11%,transparent); color: var(--wl); }
    .wl-dialog { box-sizing: border-box; margin: auto; width: min(400px,calc(100% - 32px)); max-height: calc(100dvh - 32px); padding: 28px 28px 18px; background: #fff; color: var(--dsw-alias-label-primary); border: 1px solid #8883; border-radius: 16px; font-size: 14px; box-shadow: 0 22px 72px #102c2930; }
    body[data-ds-dark-theme] .wl-dialog { background: #212325; }
    .wl-dialog::backdrop { background: rgb(10 24 29 / 32%); }
    .wl-dialog header { gap: 10px; font-size: 19px; font-weight: 650; }
    .wl-dialog small { font-size: 12px; color: var(--wl); font-weight: 500; overflow-wrap: anywhere; }
    .wl-dialog .wl-close { position: absolute; top: 16px; right: 14px; }
    .wl-dialog h2, .wl-tabs { margin: 24px 0 18px; font-size: 17px; }
    .wl-dialog h2 small { display: block; margin-top: 6px; }
    .wl-tabs { padding: 3px; background: #8882; border-radius: 8px; font-size: 14px; }
    .wl-tabs button { flex: 1; }
    .wl-tabs button[aria-pressed=true] { color: var(--wl); background: Canvas; box-shadow: 0 1px 3px #0001; font-weight: 600; }
    .wl-dialog form { display: grid; gap: 12px; }
    .wl-dialog input { display: block; margin-top: 6px; padding: 0 12px; height: 42px; border-radius: 8px; border: 1px solid #878f9666; color: inherit; background: transparent; width: 100%; box-sizing: border-box; font-size: 16px; }
    .wl-dialog input:focus, .wl-dialog button:focus-visible, .wl-account button:focus-visible { outline: 2px solid var(--wl); outline-offset: 1px; }
    .wl-dialog p { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.6; }
    .wl-dialog [role=alert] { color: #c64134; }
    body[data-ds-dark-theme] .wl-dialog [role=alert] { color: #ffada5; }
    .wl-dialog .wl-submit { min-height: 42px; background: #087969; color: white; font-weight: 600; }
    @media (hover:hover) {
      .wl-account button:hover, .wl-dialog button:hover { background: #8882; }
      .wl-dialog .wl-submit:hover { background: #056355; }
    }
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

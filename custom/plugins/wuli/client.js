/** WuLi Agent browser entry. The custom profile serves this module without bundling. */
window.__ModuleLoader__.load({
  id: '@wuli/studio',
  factory(require) {
    const { createElement: h, useState, useCallback, useEffect, useRef } = require('react')
    const { createPortal } = require('react-dom')
    const icons = require('@deepseek-ai/dsh-client-ui-primitives/client')
    const brand = 'WuLi Agent'
    const logo = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">
      <rect width="48" height="48" rx="14" fill="#1f4e46"/>
      <path d="M9 15l6.1 17a2 2 0 0 0 3.8 0L24 19l5.1 13a2 2 0 0 0 3.8 0L39 15" fill="none" stroke="#f5f4f0" stroke-width="4.4" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="24" cy="11" r="3" fill="#a8d5c8"/></svg>`)
    const zh = {
      chat: '对话模型', inherit: '跟随系统默认', sessionModel: '沿用当前会话', moreModels: '更多模型', saveModels: '保存配置',
      gone: '模型不可用，请重新选择', switchNote: '带入对话时会切换当前会话模型，后续消息也会使用它。',
      routeError: '无法应用模型配置，请在技能中心检查选择。',
      addModel: '添加模型', activeModel: '当前使用', switchModel: '切换使用', editModel: '编辑模型', removeModel: '删除模型',
      removeConfirm: '删除此模型配置及其密钥？', cancelModel: '取消', modelId: '模型 ID',
      createSkill: '新建技能', editSkill: '编辑技能', mine: '我创建的', skillTitle: '技能名称', command: '调用命令',
      brief: '用途描述', instructions: '执行指令', titleHint: '例如：会议纪要', briefHint: '将会议记录整理为决策和待办事项',
      contentHint: '先提取明确的决策，再按负责人和截止时间列出待办。缺失信息标为待确认。',
      conflict: '命令已存在或文件已更改，请换一个命令或重新打开。', invalidSkill: '请检查必填项，命令仅支持小写字母、数字和单个连接符。',
      waiting: '文件已保存，当前会话尚未加载，请稍后刷新。', emptyMine: '还没有创建技能', discard: '放弃未保存的更改？',
      hub: '技能中心', all: '全部', pins: '我的常用', pin: '固定到常用', unpin: '取消固定', back: '返回对话',
      find: '搜索技能、描述或命令', refresh: '刷新技能', noMatch: '没有匹配的技能', noPins: '还没有固定技能',
      noSession: '请先选择一个会话。', loadError: '技能加载失败，请刷新重试。', pinError: '无法保存常用技能，请检查浏览器存储权限。',
      blocked: '当前无法编辑草稿，请返回会话检查。', useSkill: '带入对话', task: '任务要求', sample: '填入示例',
      categories: ['知识管理', '内容创作', '网页调研', '开发工具', '其他技能'], dev: '插件开发助手',
      summaries: ['检索个人资料，整理答案并标注原文出处。', '从选题生成口播脚本、分镜表和画面提示词。', '对比网页资料，整理带来源的调研简报。', '记录长期偏好，查找和更新已有记忆。', '梳理插件需求、实现步骤和验证方法。'],
      examples: ['汇总知识库中的项目进展，列出待办事项并标注出处。', '为初学者写一条 60 秒手机摄影教程，按镜头列出台词和画面。', '比较三款开源笔记工具的离线能力，附官方资料链接。', '列出已有的创作偏好，标记可能冲突的记录，先不要修改。', '为文档导出插件设计最小实现方案和测试清单。'],
      retrieval: '知识库模型', creation: '创作模型', pending: '待接入工作流',
      embedding: '向量检索', rerank: '结果重排', image: '图片生成', video: '视频生成', speech: '语音合成',
      address: 'API 地址', model: '默认模型 ID', key: 'API 密钥', keep: '已保存，留空保留', optional: '可选',
      resetKey: '清除密钥', changed: '更换地址将清除旧密钥。', emptyModel: '未配置', retry: '重新加载',
      test: '测试连接', saved: '已保存', failed: '操作失败，请检查配置和本机服务。', invalidUrl: '请填写 HTTPS 或本机 HTTP 地址，不含账号、查询参数或片段。',
      billing: '测试会向服务发送示例文本，可能产生费用。', rebuild: '更换向量模型后，请在知识库中重建向量索引。',
      probe: '测试只查询 /models 列表，不调用生成接口。', listed: '列表中已找到模型', unlisted: '服务可达，列表中未找到该模型。',
      denied: '授权失败，请检查密钥和权限。', unsupported: '无法读取模型列表，请检查地址和接口兼容性。', offline: '连接失败，请检查地址和网络。',
      connected: '测试成功', loading: '加载中…', missing: '请先保存完整配置。',
      login: '登录', profile: '账号中心', logout: '退出登录', adminPanel: '账号与隔离管理',
      settings: '系统设置', models: '模型与 API 配置', close: '关闭',
      authGateway: '统一账号', localWorkspace: '本地工作台',
      roleAdmin: '管理员', roleUser: '成员',
      shared: '网页版、桌面端与小程序登录同一账号即自动连通，无需配对码。退出登录将结束当前浏览器会话。',
      crossChat: '跨端消息（同步小程序）', crossEmpty: '暂无跨端消息，在小程序或下方发送即可同步。',
      crossPlaceholder: '发送消息到统一聊天流（小程序立即可见）…', sendMsg: '发送',
      autoLinked: '已与同账号设备自动连通',
      localTip: '当前为本地直连模式，未启用账号网关。',
      sessionExpired: '登录会话已过期，请重新登录。',
      busy: '处理中…',
      badge: '创作台', slogan: '让知识成为灵感，把想法变成作品。',
      placeholder: '输入任务、粘贴文档，或从知识库中寻找答案…',
      scenes: ['知识库问答', '短视频脚本策划', '深度网页调研', '记忆管理'],
    }
    /** @type {typeof zh} */
    const en = {
      chat: 'Chat model', inherit: 'System default', sessionModel: 'Keep current chat model', moreModels: 'More models', saveModels: 'Save settings',
      gone: 'Model unavailable. Choose another.', switchNote: 'Adding this skill changes the model for this chat, including later messages.',
      routeError: 'Check model choices in the skill center.',
      addModel: 'Add model', activeModel: 'Selected', switchModel: 'Use model', editModel: 'Edit model', removeModel: 'Delete model',
      removeConfirm: 'Delete this model and its key?', cancelModel: 'Cancel', modelId: 'Model ID',
      createSkill: 'New skill', editSkill: 'Edit skill', mine: 'Created by me', skillTitle: 'Skill name', command: 'Command',
      brief: 'Description', instructions: 'Instructions', titleHint: 'Meeting notes', briefHint: 'Turn meeting notes into decisions and action items',
      contentHint: 'List decisions, then tasks by owner and deadline. Flag missing details.',
      conflict: 'Command taken or file changed. Pick another command or reopen.', invalidSkill: 'Check required fields. Use lowercase letters, digits and single hyphens.',
      waiting: 'File saved. Refresh when the chat has loaded it.', emptyMine: 'No custom skills yet', discard: 'Discard unsaved changes?',
      hub: 'Skill center', all: 'All', pins: 'Pinned', pin: 'Pin skill', unpin: 'Unpin skill', back: 'Back to chat',
      find: 'Search skills, descriptions or commands', refresh: 'Refresh skills', noMatch: 'No matching skills', noPins: 'No pinned skills yet',
      noSession: 'Select a chat first.', loadError: 'Could not load skills. Refresh to retry.', pinError: 'Check browser storage permissions to save pins.',
      blocked: 'Cannot edit this draft. Check your chat.', useSkill: 'Add to chat', task: 'Task details', sample: 'Use example',
      categories: ['Knowledge', 'Creation', 'Research', 'Development', 'Other'], dev: 'Plugin development',
      summaries: ['Find answers with citations in your documents.', 'Plan narration, shots and visual prompts.', 'Compare web sources in a research brief.', 'Review and update long-term preferences.', 'Plan plugin implementation and testing.'],
      examples: ['Summarize project progress and cite sources.', 'Write a 60-second phone photography tutorial with shot directions.', 'Compare offline support in three open-source note apps with links.', 'List conflicting preferences without changing them.', 'Plan a document export plugin and its tests.'],
      retrieval: 'Knowledge base models', creation: 'Creative models', pending: 'Workflow integration pending',
      embedding: 'Embeddings', rerank: 'Reranking', image: 'Image generation', video: 'Video generation', speech: 'Text to speech',
      address: 'API base URL', model: 'Default model ID', key: 'API key', keep: 'Saved. Leave blank to keep', optional: 'Optional',
      resetKey: 'Clear key', changed: 'Changing the URL removes the old key.', emptyModel: 'Not configured', retry: 'Reload',
      test: 'Test connection', saved: 'Saved', failed: 'Check the configuration and local service.', invalidUrl: 'Use HTTPS or local HTTP without credentials, query or fragment.',
      billing: 'Tests send sample text and may incur charges.', rebuild: 'Rebuild your knowledge base index after changing embedding models.',
      probe: 'Only checks /models. No generation request.', listed: 'Model found in list', unlisted: 'Service reached but model not listed.',
      denied: 'Check your key and permissions.', unsupported: 'Check the URL and model list compatibility.', offline: 'Check your URL and network.',
      connected: 'Test passed', loading: 'Loading…', missing: 'Save a complete configuration first.',
      login: 'Sign in', profile: 'Account', logout: 'Sign out', adminPanel: 'Users & isolation',
      settings: 'Settings', models: 'Models and API keys', close: 'Close',
      authGateway: 'Unified account', localWorkspace: 'Local workspace',
      roleAdmin: 'Admin', roleUser: 'Member',
      shared: 'Signing in with the same account auto-links Web, desktop and mobile with no pairing code.',
      crossChat: 'Cross-device messages', crossEmpty: 'No messages yet. Send from mobile or below to sync.',
      crossPlaceholder: 'Send a message synced across devices…', sendMsg: 'Send',
      autoLinked: 'Auto-linked with same-account devices',
      localTip: 'Running in local direct mode without the auth gateway.',
      sessionExpired: 'Your session has expired. Please sign in again.',
      busy: 'Working…',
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
    function Scenes({ useInput, inputActions, focus, applySkill }) {
      const [pending, wait] = useState(false)
      const [failed, fail] = useState(false)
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
            key: name, type: 'button', style: { '--scene': color }, disabled: pending || phase !== 'plain',
            'aria-pressed': current === name,
            async onClick() {
              wait(true)
              fail(false)
              try {
                await applySkill(name)
                if (!inputActions.insertText(`/${name} `, { start: 0, end: current ? current.length + 2 : 0, draftRev })) return fail(true)
                focus()
              } catch { fail(true) } finally { wait(false) }
            },
          }, h(Icon, { size: 19 }), copy().scenes[i])), failed && h('span', { role: 'alert' }, copy().routeError)), seat))
    }
    const skillMeta = [...scenes, ['custom-dev-guide', icons.IconCodeOutlineMedium, '#ad7624']]
    const pinKey = 'wuli.skills.pins.v1'
    function SkillEditor({ name, close, saved }) {
      const t = copy()
      const ref = useRef(null)
      const [form, change] = useState({ name: 'my-', title: '', description: '', content: '' })
      const [dirty, mark] = useState(false)
      const [busy, lock] = useState(Boolean(name))
      const [problem, warn] = useState('')
      const heading = name ? t.editSkill : t.createSkill
      useEffect(() => {
        ref.current.showModal()
        if (!name) return
        const controller = new AbortController()
        request('/wuli-skills?name=' + encodeURIComponent(name), null, controller.signal).then(change)
          .catch(() => { if (!controller.signal.aborted) warn('loadError') })
          .finally(() => { if (!controller.signal.aborted) lock(false) })
        return () => controller.abort()
      }, [name])
      function cancel() {
        if (!busy && (!dirty || window.confirm(t.discard))) close()
      }
      async function save(e) {
        e.preventDefault()
        if (busy || (name && !form.revision)) return
        if (!/^my-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(form.name) || !form.title.trim() || !form.description.trim() || !form.content.trim()) return warn('invalidSkill')
        lock(true)
        try {
          await request('/wuli-skills', form)
          saved(form)
        } catch (error) {
          const issues = { 409: 'conflict', 400: 'invalidSkill' }
          warn(issues[error.message] || 'failed')
          lock(false)
        }
      }
      function field(key, label, placeholder, maxLength) {
        const command = key === 'name'
        const input = h(key === 'content' ? 'textarea' : 'input', {
          required: true, 'aria-label': label, maxLength, placeholder, disabled: busy || (command && Boolean(name)),
          value: command ? form.name.slice(3) : form[key], onChange(e) {
            change({ ...form, [key]: (command ? 'my-' : '') + e.target.value })
            mark(true)
            warn('')
          },
        })
        return h('label', null, label, command ? h('span', null, '/my-', input) : input)
      }
      return h('dialog', { className: 'wl-dialog wl-editor', ref, 'aria-label': heading, onCancel(e) { e.preventDefault(); cancel() } },
        h('form', { onSubmit: save },
          h('header', null, h('strong', null, heading), h('button', { type: 'button', disabled: busy, 'aria-label': t.close, title: t.close, onClick: cancel }, h(icons.IconCloseOutlineMedium, { size: 18 }))),
          field('title', t.skillTitle, t.titleHint, 48), field('name', t.command, 'meeting-notes', 61),
          field('description', t.brief, t.briefHint, 300), field('content', t.instructions, t.contentHint, 12000),
          problem && h('p', { role: 'alert' }, t[problem]),
          h('footer', null, h('button', { className: 'wl-go', disabled: busy || !dirty || Boolean(name && !form.revision) }, busy ? t.busy : t.save))))
    }
    const bindingPath = name => '/kb-api/skill-models?name=' + encodeURIComponent(name)
    const modelKinds = ['embedding', 'rerank', 'image', 'video', 'speech']
    function SkillModels({ name, catalog, launch }) {
      const t = copy()
      const [options, setOptions] = useState(null)
      const [values, setValues] = useState({})
      const [busy, lock] = useState(false)
      const [dirty, mark] = useState(false)
      const [notice, notify] = useState('')
      const [attempt, retry] = useState(0)
      useEffect(() => {
        const controller = new AbortController()
        const { signal } = controller
        notify('')
        async function load() {
          const [preferences, chat, ...profiles] = await Promise.all([
            request(bindingPath(name), null, signal), catalog(),
            ...modelKinds.map(kind => request(profilePath(kind), null, signal)),
          ])
          if (signal.aborted) return
          const choices = { chat: chat.groups.flatMap(group => group.models.map(model => ({
            id: JSON.stringify([group.id, model.id]), label: `${model.name} · ${group.name}`,
          }))) }
          choices.chat.unshift({ id: 'default', label: `${t.inherit} · ${chat.default.model}` })
          modelKinds.forEach((kind, i) => {
            choices[kind] = profiles[i].models.map(row => ({ id: row.id, label: `${row.model} · ${row.baseUrl}` }))
          })
          setValues(preferences)
          setOptions(choices)
        }
        load().catch(() => { if (!signal.aborted) notify('routeError') })
        return () => controller.abort()
      }, [name, catalog, attempt])
      if (!options) return h('p', { role: 'status' }, notice ? t[notice] : t.loading,
        notice && h('button', { onClick: () => retry(attempt + 1) }, t.retry))
      const missing = kind => values[kind] && !options[kind].some(item => item.id === values[kind])
      const invalid = Object.keys(options).some(missing)
      function picker(kind) {
        const items = options[kind]
        return h('label', { key: kind }, t[kind], h('select', {
          'aria-label': t[kind], value: values[kind] || '', disabled: busy,
          onChange(e) { setValues({ ...values, [kind]: e.target.value }); mark(true); notify('') },
        }, h('option', { value: '' }, kind === 'chat' ? t.sessionModel : [t.inherit, items[0]?.label].filter(Boolean).join(' · ')),
        missing(kind) && h('option', { value: values[kind], disabled: true }, t.gone),
        items.map(item => h('option', { key: item.id, value: item.id }, item.label))))
      }
      async function commit(run) {
        lock(true)
        notify('')
        try {
          if (dirty) {
            await request(bindingPath(name), values)
            mark(false)
            notify('saved')
          }
          if (run && !await launch(values.chat)) notify('blocked')
        } catch { notify('routeError') } finally { lock(false) }
      }
      return h('div', { className: 'wl-routes' }, picker('chat'),
        values.chat && h('p', null, t.switchNote),
        h('details', null, h('summary', null, t.moreModels), picker('embedding'), picker('rerank'),
          h('p', null, t.pending), ...modelKinds.slice(2).map(picker)),
        (invalid || notice) && h('p', { role: 'status' }, invalid ? t.gone : t[notice]),
        h('footer', null, h('button', { disabled: busy || invalid || !dirty, onClick: () => commit(false) }, t.saveModels),
          h('button', { className: 'wl-go', disabled: busy || invalid, onClick: () => commit(true) }, busy ? t.busy : t.useSkill)))
    }
    function SkillCenter({ useSessions, listSkills, insert, back, catalogModels }) {
      const id = useSessions(state => Object.values(state.byId).find(s => s.retainedBy.mainView > 0)?.id)
      return h(SkillLibrary, { key: id, id, listSkills, insert, back, catalogModels })
    }
    function SkillLibrary({ id, listSkills, insert, back, catalogModels }) {
      const t = copy()
      const [query, search] = useState('')
      const [filter, select] = useState('all')
      const [version, refresh] = useState(0)
      const [catalog, update] = useState(null)
      const [editor, openEditor] = useState(null)
      const [titles, setTitles] = useState({})
      const pending = useRef(null)
      const [pins, setPins] = useState([])
      const [error, report] = useState('')
      const [selected, choose] = useState(null)
      const [drafts, edit] = useState({})
      const dialog = useRef(null)
      useEffect(() => {
        try {
          const items = JSON.parse(localStorage.getItem(pinKey) || '[]')
          setPins(items.filter(item => typeof item === 'string'))
        } catch { report('pinError') }
      }, [])
      useEffect(() => {
        if (!id) return
        const controller = new AbortController()
        const { signal } = controller
        update(null)
        async function load() {
          const names = await request('/wuli-skills', null, signal).catch(() => null)
          if (signal.aborted) return
          setTitles(names || {})
          if (!names) report('loadError')
          for (let attempt = 0; !signal.aborted; attempt++) {
            const items = await listSkills(id, signal)
            if (signal.aborted) return
            const target = pending.current
            if (!target || items.some(item => item.name === target.name && item.description === target.description.trim())) {
              pending.current = null
              return update(items)
            }
            if (attempt === 8) {
              report('waiting')
              return update(items)
            }
            await new Promise(resolve => setTimeout(resolve, 300))
          }
        }
        load().then(() => {
          if (!signal.aborted && !pending.current) report(old => old === 'waiting' ? '' : old)
        }).catch(() => { if (!signal.aborted) update(false) })
        return () => controller.abort()
      }, [id, version, listSkills])
      useEffect(() => { if (selected) dialog.current.showModal() }, [selected])
      function toggle(name) {
        const next = pins.includes(name) ? pins.filter(item => item !== name) : [...pins, name]
        try {
          localStorage.setItem(pinKey, JSON.stringify(next))
          setPins(next)
          report('')
        } catch { report('pinError') }
      }
      const items = (catalog || []).map(skill => {
        const i = skillMeta.findIndex(([name]) => name === skill.name)
        const [, Icon, color] = skillMeta[i] || [null, icons.IconSkillOutlineMedium, '#637691']
        const title = titles[skill.name] || [...t.scenes, t.dev][i] || skill.name
        return { ...skill, title, Icon, color, i, category: [0, 1, 2, 0, 3][i] ?? 4 }
      }).sort((a, b) => (a.i < 0 ? 5 : a.i) - (b.i < 0 ? 5 : b.i))
      const visible = items.filter(item => (filter === 'all' || filter === item.category || (filter === 'mine' && titles[item.name]) || (filter === 'pins' && pins.includes(item.name))) &&
        [item.title, '/' + item.name, item.description, t.summaries[item.i]].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
      function tool(Icon, label, onClick, pressed) {
        return h('button', { type: 'button', title: label, 'aria-label': label, 'aria-pressed': pressed, onClick }, h(Icon, { size: 17 }))
      }
      function tab(value, label) {
        return h('button', { key: value, 'aria-pressed': value === filter, onClick: () => select(value) }, label)
      }
      function badge(item) {
        return h('span', { className: 'wl-glyph', style: { '--ink': item.color } }, h(item.Icon, { size: 21 }))
      }
      function card(item) {
        const pinned = pins.includes(item.name)
        return h('article', { key: item.name },
          h('button', { className: 'wl-open', onClick: () => { report(''); choose(item) } },
            badge(item), h('strong', null, item.title), h('code', null, '/' + item.name),
            h('p', null, t.summaries[item.i] || item.description)),
          tool(pinned ? icons.IconPinFillMedium : icons.IconPinOutlineMedium, (pinned ? t.unpin : t.pin) + ' · ' + item.title, () => toggle(item.name), pinned))
      }
      const task = selected && Object.hasOwn(drafts, selected.name) ? drafts[selected.name] : ''
      const setTask = value => edit({ ...drafts, [selected.name]: value })
      let status = filter === 'pins' && !query ? t.noPins : t.noMatch
      if (filter === 'mine' && !query) status = t.emptyMine
      if (!id) status = t.noSession
      else if (catalog === null) status = t.loading
      else if (!catalog) status = t.loadError
      return h('div', { className: 'wl-library' }, h('div', { className: 'wl-inner' },
        h('header', null, h('h1', null, t.hub),
          h('button', { className: 'wl-go', disabled: !id, onClick: () => openEditor('') }, h(icons.IconPlusOutlineMedium, { size: 16 }), t.createSkill),
          tool(icons.IconRefreshOutlineMedium, t.refresh, () => { report(''); refresh(version + 1) }),
          tool(icons.IconCloseOutlineMedium, t.back, back)),
        h('label', null, h(icons.IconSearchOutlineMedium, { size: 18 }), h('input', { type: 'search', placeholder: t.find, 'aria-label': t.find, value: query, onChange: e => search(e.target.value) })),
        h('nav', null, tab('all', t.all), tab('pins', t.pins), tab('mine', t.mine), t.categories.map((label, i) => items.some(item => item.category === i) && tab(i, label))),
        editor !== null && h(SkillEditor, { name: editor, close: () => openEditor(null), saved(form) {
          pending.current = form
          openEditor(null)
          search('')
          select('mine')
          report('')
          refresh(version + 1)
        } }),
        error && !selected && h('p', { role: 'alert' }, t[error]),
        visible.length ? h('div', { className: 'wl-catalog' }, visible.map(card)) : h('p', { role: 'status' }, status),
        selected && h('dialog', { className: 'wl-dialog', ref: dialog, 'aria-label': selected.title, onClose: () => { choose(null); report('') } },
          h('header', null, badge(selected), h('strong', null, selected.title), tool(icons.IconCloseOutlineMedium, t.close, () => dialog.current.close())),
          h('code', null, '/' + selected.name), h('p', null, selected.description),
          h('textarea', { 'aria-label': t.task, placeholder: t.task, value: task, onChange: e => setTask(e.target.value) }),
          error && h('p', { role: 'alert' }, t[error]),
          h('footer', null, t.examples[selected.i] && h('button', { disabled: Boolean(task), onClick: () => setTask(t.examples[selected.i]) }, t.sample),
            titles[selected.name] && h('button', { onClick() { choose(null); openEditor(selected.name) } }, t.editSkill)),
          h(SkillModels, { name: selected.name, catalog: catalogModels,
            launch: chat => insert(id, `/${selected.name} ${task.trim()}`, chat, items) }))))
    }
    /**
     * 左下角账号入口：对接 auth-gateway 真实统一账号（/auth/me、/auth/logout、/auth/admin）；
     * 在未接入网关的本地直连模式下自动回退为简洁的工作台菜单，不再依赖 localStorage/crypto.subtle 模拟登录。
     */
    function Account({ wide, openSettings }) {
      const t = copy()
      const [user, setUser] = useState(null)
      const [gatewayState, setGatewayState] = useState('checking')
      const [busy, setBusy] = useState(false)
      const [showCrossChat, setShowCrossChat] = useState(false)
      const [crossMessages, setCrossMessages] = useState([])
      const [crossDraft, setCrossDraft] = useState('')
      const [crossBusy, setCrossBusy] = useState(false)
      const dialog = useRef(null)

      useEffect(() => {
        const controller = new AbortController()
        fetch('/auth/me', { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
          .then(async res => {
            if (controller.signal.aborted) return
            if (res.ok) {
              const data = await res.json().catch(() => ({}))
              if (data && data.user) {
                setUser(data.user)
                setGatewayState('signed-in')
                // 静默把当前工作区自动归属到已登录账号，小程序登录同一账号即直连，免输配对码。
                fetch('/bridge-api/bind-current-user', { method: 'POST', credentials: 'same-origin' }).catch(() => {})
                return
              }
            }
            if (res.status === 401) {
              setUser(null)
              setGatewayState('signed-out')
              return
            }
            setGatewayState('none')
          })
          .catch(() => {
            if (!controller.signal.aborted) setGatewayState('none')
          })
        return () => controller.abort()
      }, [])

      async function loadCrossMessages() {
        try {
          const res = await fetch('/bridge-api/messages?limit=40', { credentials: 'same-origin', cache: 'no-store' })
          if (!res.ok) return
          const data = await res.json().catch(() => ({}))
          setCrossMessages(Array.isArray(data.items) ? data.items : [])
        } catch {
          // 离线或未配置 relay 时保持现状
        }
      }

      async function sendCrossMessage(event) {
        event.preventDefault()
        const text = crossDraft.trim()
        if (!text || crossBusy) return
        setCrossBusy(true)
        try {
          const res = await fetch('/bridge-api/messages', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ role: 'user', source: 'web', content: text }),
          })
          if (res.ok) {
            setCrossDraft('')
            await loadCrossMessages()
          }
        } finally {
          setCrossBusy(false)
        }
      }

      const displayName = user ? (user.displayName || user.username) : (gatewayState === 'signed-out' ? t.login : t.localWorkspace)
      const title = user ? t.profile : displayName
      const avatar = user
        ? Array.from(displayName)[0].toUpperCase()
        : h(icons.IconUserOutlineRegular, { size: 18 })

      function close() {
        dialog.current?.close()
      }

      async function logout() {
        if (busy) return
        setBusy(true)
        try {
          await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' })
        } catch {
          // 即使网络抖动也跳回登录页，避免用户停留在旧页面。
        }
        window.location.href = '/auth/login'
      }

      const roleLabel = user ? (user.role === 'admin' ? t.roleAdmin : t.roleUser) : ''
      const badgeText = user ? t.authGateway : (gatewayState === 'signed-out' ? t.authGateway : t.localWorkspace)
      return h('div', { className: 'wl-account', 'data-wide': wide },
        h('button', {
          type: 'button', className: 'wl-identity', title, 'aria-label': title,
          onClick() { dialog.current.showModal() },
        }, h('span', { className: 'wl-avatar' }, avatar), wide && h('span', null, displayName)),
        h('button', { type: 'button', title: t.settings, 'aria-label': t.settings, onClick: () => openSettings() }, h(icons.IconSettingsOutlineRegular, { size: 18 })),
        createPortal(h('dialog', {
          ref: dialog, className: 'wl-dialog', 'aria-label': title,
          onCancel(event) { event.preventDefault(); if (!busy) close() },
        },
        h('button', { className: 'wl-close', type: 'button', title: t.close, 'aria-label': t.close, disabled: busy, onClick: close }, h(icons.IconCloseOutlineRegular, { size: 18 })),
        h('header', null, h(Mark, { size: 32 }), brand, h('small', null, badgeText)),
        user
          ? h('h2', null, displayName, h('small', null, `@${user.username} · ${roleLabel}`))
          : h('h2', null, gatewayState === 'signed-out' ? t.login : t.localWorkspace),
        h('div', { style: { display: 'grid', gap: '10px' } },
          h('p', null, user ? t.shared : (gatewayState === 'signed-out' ? t.sessionExpired : t.localTip)),
          user && h('button', {
            type: 'button',
            onClick() {
              const next = !showCrossChat
              setShowCrossChat(next)
              if (next) void loadCrossMessages()
            },
          }, t.crossChat),
          user && showCrossChat && h('div', {
            style: { border: '1px solid var(--wl-line-strong)', borderRadius: '10px', padding: '10px', display: 'grid', gap: '8px', background: 'var(--wl-bg)' },
          },
          h('div', { style: { maxHeight: '180px', overflow: 'auto', display: 'grid', gap: '6px' } },
            crossMessages.length === 0
              ? h('p', null, t.crossEmpty)
              : crossMessages.map(m => h('div', {
                key: m.id,
                style: {
                  fontSize: '12.5px', lineHeight: 1.45, padding: '6px 8px', borderRadius: '8px',
                  background: m.role === 'user' ? 'color-mix(in srgb,var(--wl) 12%,transparent)' : 'var(--wl-surface)',
                },
              }, h('small', null, `${m.source} · ${m.role}`), h('div', null, m.content)))),
          h('form', { onSubmit: sendCrossMessage, style: { display: 'flex', gap: '6px' } },
            h('input', {
              value: crossDraft, placeholder: t.crossPlaceholder,
              onChange: e => setCrossDraft(e.target.value),
              style: { marginTop: 0, height: '34px', flex: 1, fontSize: '13px' },
            }),
            h('button', { type: 'submit', className: 'wl-submit', disabled: crossBusy || !crossDraft.trim(), style: { minHeight: '34px', padding: '0 12px' } }, t.sendMsg))),
          h('button', { type: 'button', onClick() { close(); openSettings('models') } }, t.models),
          user && user.role === 'admin' && h('button', {
            type: 'button', className: 'wl-submit',
            onClick() { close(); window.location.href = '/auth/admin' },
          }, t.adminPanel),
          user
            ? h('button', { type: 'button', disabled: busy, onClick: logout }, busy ? t.busy : t.logout)
            : (gatewayState === 'signed-out'
              ? h('button', { type: 'button', className: 'wl-submit', onClick() { window.location.href = '/auth/login' } }, t.login)
              : h('button', { type: 'button', onClick: close }, t.close)))), document.body))
    }
    async function request(path, body, signal) {
      const options = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}
      const response = await fetch(path, { ...options, signal, redirect: 'error' })
      if (!response.ok) throw new Error(String(response.status))
      return response.json()
    }

    const profilePath = kind => kind === 'embedding' || kind === 'rerank' ? `/kb-api/profiles?kind=${kind}` : `/wuli-models/${kind}`
    function ModelRow({ kind, icon, kb }) {
      const t = copy()
      const path = profilePath(kind)
      const [models, setModels] = useState(null)
      const [draft, setDraft] = useState(null)
      const [busy, setBusy] = useState(true)
      const [message, setMessage] = useState('')
      const [version, reload] = useState(0)
      function edit(value = { baseUrl: '', model: '' }) {
        setMessage('')
        setDraft({ ...value, key: '', clear: false })
      }
      function accept(data) {
        setModels(data.models)
        setDraft(null)
        if (!data.models.length) edit()
      }
      useEffect(() => {
        const controller = new AbortController()
        setBusy(true)
        request(path, null, controller.signal).then(accept).catch(() => {
          if (!controller.signal.aborted) setMessage('failed')
        }).finally(() => { if (!controller.signal.aborted) setBusy(false) })
        return () => controller.abort()
      }, [path, version])
      const saved = models?.find(row => row.id === draft?.id) || { baseUrl: '', model: '' }
      const moved = draft && draft.baseUrl.trim() !== saved.baseUrl
      const dirty = draft && (moved || draft.model !== saved.model || draft.key || draft.clear)
      async function run(action, row) {
        if (action === 'remove' && !window.confirm(`${t.removeConfirm}\n${row.model}\n${row.baseUrl}`)) return
        setBusy(true)
        setMessage('')
        try {
          if (action === 'save') {
            const baseUrl = draft.baseUrl.trim()
            if (!URL.canParse(baseUrl)) return setMessage('invalidUrl')
            const url = new URL(baseUrl)
            const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
            if ((!local && url.protocol !== 'https:') || url.username || url.password || /[?#\\\s]/.test(baseUrl)) return setMessage('invalidUrl')
            accept(await request(path, { ...draft, baseUrl, action: draft.id ? 'save' : 'add' }))
            setMessage('saved')
          } else if (action === 'test') {
            const result = await request(path, { action, id: row.id })
            setMessage({ id: row.id, status: result.status })
          } else {
            accept(await request(path, { action, id: row.id }))
          }
        } catch (error) {
          setMessage('failed')
        } finally { setBusy(false) }
      }
      function field(name, label, type, placeholder) {
        return h('label', null, label, h('input', {
          type, placeholder, required: name !== 'key', autoComplete: name === 'key' ? 'new-password' : 'off',
          disabled: busy || (name === 'key' && draft.clear), value: draft[name], spellCheck: false,
          onChange(e) { setDraft({ ...draft, [name]: e.target.value }); setMessage('') },
        }))
      }
      const current = models?.[0]
      function profile(row, index) {
        const disabled = busy || Boolean(draft)
        const control = (Icon, title, onClick) => h('button', { type: 'button', disabled, title, 'aria-label': `${title} · ${row.model}`, onClick }, h(Icon, { size: 16 }))
        return h('div', { className: 'wl-profile', key: row.id },
          h('div', null, h('strong', null, row.model || t.emptyModel), h('small', { title: row.baseUrl }, row.baseUrl),
            message.id === row.id && h('span', { role: 'status' }, t[message.status])),
          index === 0 ? h('span', null, h(icons.IconCheckOutlineMedium, { size: 15 }), t.activeModel) :
            h('button', { type: 'button', disabled, onClick: () => run('select', row) }, t.switchModel),
          h('button', { type: 'button', disabled: disabled || !row.model || !row.baseUrl, onClick: () => run('test', row) }, t.test),
          control(icons.IconEditOutlineMedium, t.editModel, () => edit(row)),
          index > 0 && control(icons.IconTrashOutlineMedium, t.removeModel, () => run('remove', row)))
      }
      return h('details', null,
        h('summary', null, h(icon, { size: 18 }), t[kind],
          h('span', { title: current?.model }, current?.model || t.emptyModel), h(icons.IconChevronDownOutlineRegular, { size: 15 })),
        !models && h('div', { role: 'status' }, busy ? t.loading : t.failed, !busy && h('button', { onClick: () => reload(version + 1) }, t.retry)),
        models?.map(profile),
        models && !draft && h('div', { className: 'wl-add' }, h('button', { type: 'button', disabled: busy, onClick: () => edit() },
          h(icons.IconPlusOutlineMedium, { size: 16 }), t.addModel), h('span', { role: 'status' }, busy ? t.busy : t[message])),
        models && !draft && h('p', null, kb ? t.billing : t.probe),
        kind === 'embedding' && h('p', null, t.rebuild),
        draft &&
          h('form', { onSubmit(e) { e.preventDefault(); if (!busy && dirty) run('save') } },
            h('strong', null, draft.id ? t.editModel : t.addModel),
            field('baseUrl', t.address, 'url', 'https://api.example.com/v1'), field('model', t.modelId, 'text'),
            field('key', t.key, 'password', saved.hasKey && !moved ? t.keep : t.optional),
            saved.hasKey && h('label', { className: 'wl-clear' }, h('input', { type: 'checkbox', checked: draft.clear, disabled: busy,
              onChange(e) { setDraft({ ...draft, key: '', clear: e.target.checked }); setMessage('') } }), t.resetKey),
            moved && saved.hasKey && h('p', null, t.changed),
            h('footer', null, h('span', { role: 'status' }, busy ? t.busy : t[message]),
              models.length > 0 && h('button', { type: 'button', disabled: busy, onClick: () => { setDraft(null); setMessage('') } }, t.cancelModel),
              h('button', { type: 'submit', disabled: busy || !dirty || !draft.model.trim() || !draft.baseUrl.trim() }, t.save))))
    }
    function ModelCenter() {
      const t = copy()
      return h('section', { className: 'wl-models' },
        h('h3', null, t.retrieval),
        h(ModelRow, { kind: 'embedding', icon: icons.IconDatabaseOutlineMedium, kb: true }),
        h(ModelRow, { kind: 'rerank', icon: icons.IconLayersOutlineMedium, kb: true }),
        h('h3', null, t.creation, h('small', null, t.pending)),
        h(ModelRow, { kind: 'image', icon: icons.IconLightOutlineMedium }),
        h(ModelRow, { kind: 'video', icon: icons.IconPlayOutlineMedium }),
        h(ModelRow, { kind: 'speech', icon: icons.IconMicrophoneOutlineMedium }))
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
        register('settings.models.footer', ModelCenter, { id: 'wuli-models' })
        ctx.inject(['layout', 'remote', 'remote.skills', 'remote.models'], host => {
          const key = 'wuli-skills'
          const back = () => host.layout.selectPanel(null)
          async function catalogModels() {
            const result = await host.remote.models.catalog()
            if (!result.ok) throw new Error(result.error.code)
            return result.value
          }
          async function applyChat(id, chat) {
            if (!chat) return
            if (ctx.sessions.subagentAddress(id)) throw new Error('Unavailable session')
            await request('/wuli-skill-chat', { sessionId: id, chat })
          }
          const actions = {
            back, catalogModels,
            async listSkills(sessionId, signal) {
              const result = await host.remote.skills.list({ sessionId }, signal)
              if (!result.ok) throw new Error(result.error.code)
              return result.value.skills
            },
            async insert(id, prompt, chat, items) {
              const scope = ctx.sessions.scope(id)
              const input = scope?.get('conversation')?.input.for(scope)
              if (!input?.canInsertReferences()) return false
              const { draftRev, draft } = input.snapshot
              await applyChat(id, chat)
              if (ctx.sessions.scope(id) !== scope || !input.canInsertReferences()) return false
              const previous = items.find(item => draft.startsWith(`/${item.name} `))
              const end = previous ? previous.name.length + 2 : 0
              if (!input.actions.insertText(prompt + (draft.length > end && !prompt.endsWith(' ') ? '\n' : ''), { start: 0, end, draftRev })) return false
              back()
              input.focus()
              return true
            },
          }
          host.slots.inject('main', () => host.slots.register({ name: 'main', key, inject: () => actions }, SkillCenter))
          host.slots.inject('sidebar.panellist', () => host.slots.register({ name: 'sidebar.panellist', id: key, order: 4, label: copy().hub }, icons.IconSkillOutlineMedium))
          host.slots.inject('conversation.hero.options', () => host.slots.register({
            name: 'conversation.hero.options', id: 'wuli-scenes',
            inject: sessionId => ({
              async applySkill(name) { await applyChat(sessionId, (await request(bindingPath(name))).chat) },
              focus() {
                const scope = ctx.sessions.scope(sessionId)
                scope?.get('conversation')?.input.for(scope).focus()
              },
            }),
          }, Scenes))
        })
        register('conversation.hero.brand.mark', Hero)
        register('conversation.hero.frame', Frame, { id: 'wuli-paper' })
        register('conversation.input.placeholder', Placeholder, { select: () => ({}) })
      },
    }
  },
  meta: () => ({ stylesheets: { 'studio.css': { text: () => `
    html body, html body[data-ds-dark-theme] {
      --wl: #1f4e46;
      --wl-btn: #1f4e46;
      --wl-btn-hover: #173d36;
      --wl-bg: #f5f4f0;
      --wl-surface: #ffffff;
      --wl-surface-2: #efede7;
      --wl-line: rgba(28, 28, 26, 0.10);
      --wl-line-strong: rgba(28, 28, 26, 0.18);
      --wl-shadow: 0 1px 2px rgba(20, 20, 19, 0.04), 0 8px 24px rgba(20, 20, 19, 0.04);
      --dsw-alias-state-business-primary: var(--wl);
      --dsw-alias-button-primary-fill: var(--wl-btn);
      --dsw-alias-button-primary-hover: var(--wl-btn-hover);
      --dsw-alias-button-info-fill: var(--wl-btn);
      --dsw-alias-button-info-hover: var(--wl-btn-hover);
      --dsw-alias-brand-primary-new-colorprimary-new-color: var(--wl);
    }
    html body[data-ds-dark-theme] {
      --wl: #7eb5a6;
      --wl-btn: #286157;
      --wl-btn-hover: #1f4e46;
      --wl-bg: #141413;
      --wl-surface: #1c1c1a;
      --wl-surface-2: #242421;
      --wl-line: rgba(240, 238, 232, 0.09);
      --wl-line-strong: rgba(240, 238, 232, 0.16);
      --wl-shadow: 0 2px 6px rgba(0, 0, 0, 0.24), 0 10px 28px rgba(0, 0, 0, 0.22);
    }
    .wl-library { flex: 1; min-width: 0; height: 100%; overflow: auto; background: var(--wl-bg); color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 1.55; scrollbar-width: thin; scrollbar-color: var(--wl-line-strong) transparent; }
    .wl-library::-webkit-scrollbar { width: 8px; height: 8px; }
    .wl-library::-webkit-scrollbar-thumb { background: var(--wl-line-strong); border-radius: 99px; border: 2px solid transparent; background-clip: content-box; }
    .wl-inner { max-width: 1040px; padding: 38px 5% 64px; margin: auto; }
    .wl-library header, .wl-library label, .wl-library footer, .wl-library nav, .wl-library button { display: flex; align-items: center; gap: 8px; }
    .wl-library header { gap: 10px; }
    .wl-library h1 { margin: 0 auto 0 0; font-size: 24px; font-weight: 650; letter-spacing: -0.02em; }
    .wl-library button { justify-content: center; color: inherit; border: 0; background: transparent; cursor: pointer; border-radius: 8px; min-width: 34px; min-height: 34px; padding: 6px 8px; transition: background-color .16s ease, border-color .16s ease, color .16s ease, transform .16s ease, box-shadow .16s ease; }
    .wl-library button:hover { background: var(--wl-surface-2); }
    .wl-library :focus-visible { outline: 2px solid var(--wl); outline-offset: 1px; }
    .wl-library label { margin: 22px 0 14px; background: var(--wl-surface); border: 1px solid var(--wl-line); border-radius: 10px; padding: 0 14px; color: var(--dsw-alias-label-secondary); box-shadow: 0 1px 2px rgba(20, 20, 19, 0.03); transition: border-color .16s ease, box-shadow .16s ease; }
    .wl-library label:focus-within { border-color: var(--wl); box-shadow: 0 0 0 3px color-mix(in srgb,var(--wl) 12%,transparent); }
    .wl-library input { flex: 1; background: transparent; color: var(--dsw-alias-label-primary); border: 0; outline: 0; height: 42px; min-width: 0; font-size: 14px; }
    .wl-library input::placeholder { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); opacity: .78; }
    .wl-library nav { flex-wrap: wrap; gap: 6px; margin-bottom: 22px; }
    .wl-library nav button { padding: 5px 13px; border-radius: 999px; font-size: 13px; color: var(--dsw-alias-label-secondary); border: 1px solid transparent; min-height: 32px; }
    .wl-library nav button:hover { color: var(--dsw-alias-label-primary); background: var(--wl-surface-2); }
    .wl-library button[aria-pressed=true] { color: var(--wl); background: color-mix(in srgb,var(--wl) 12%,transparent); border-color: color-mix(in srgb,var(--wl) 22%,transparent); font-weight: 550; }
    .wl-catalog { display: grid; grid-template-columns: repeat(auto-fill,minmax(min(286px,100%),1fr)); gap: 14px; }
    .wl-catalog article { position: relative; background: var(--wl-surface); border: 1px solid var(--wl-line); border-radius: 12px; min-width: 0; box-shadow: 0 1px 2px rgba(20, 20, 19, 0.03); transition: border-color .18s ease, box-shadow .18s ease, transform .18s ease; }
    .wl-catalog article:hover { border-color: color-mix(in srgb,var(--wl) 36%,var(--wl-line-strong)); box-shadow: var(--wl-shadow); transform: translateY(-1px); }
    .wl-catalog article > button[aria-pressed] { position: absolute; top: 14px; right: 12px; min-width: 30px; min-height: 30px; padding: 5px; border-radius: 7px; color: var(--dsw-alias-label-secondary); opacity: .72; }
    .wl-catalog article:hover > button[aria-pressed], .wl-catalog article > button[aria-pressed=true] { opacity: 1; }
    .wl-catalog .wl-open { width: 100%; height: 100%; display: grid; grid-template-columns: 40px minmax(0,1fr); gap: 4px 12px; padding: 18px 20px; text-align: left; align-content: start; border-radius: 12px; }
    .wl-catalog .wl-open:hover { background: transparent; }
    .wl-glyph { display: grid; place-items: center; grid-row: span 2; width: 40px; height: 40px; flex: none; border-radius: 10px; color: var(--ink); background: color-mix(in srgb,var(--ink) 12%,transparent); border: 1px solid color-mix(in srgb,var(--ink) 16%,transparent); }
    body[data-ds-dark-theme] .wl-glyph { color: color-mix(in srgb,var(--ink) 58%,white); background: color-mix(in srgb,var(--ink) 15%,transparent); border-color: color-mix(in srgb,var(--ink) 22%,transparent); }
    .wl-library strong { font-size: 15px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; margin-right: auto; }
    .wl-open strong, .wl-open code { padding-right: 30px; }
    .wl-library code, .wl-library p { color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
    .wl-library code { font: 11.5px/18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; width: fit-content; max-width: 100%; padding: 1px 6px; border-radius: 5px; background: var(--wl-surface-2); color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wl-library p { grid-column: 1/-1; margin: 10px 0 0; font-size: 13px; line-height: 1.6; }
    .wl-open p { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .wl-library .wl-dialog { width: min(490px,calc(100% - 24px)); }
    .wl-library .wl-dialog code { display: inline-block; margin: 12px 0 4px; }
    .wl-library textarea { box-sizing: border-box; margin: 14px 0 8px; padding: 12px 14px; min-height: 120px; resize: vertical; width: 100%; border: 1px solid var(--wl-line-strong); border-radius: 10px; background: var(--wl-bg); color: inherit; font-size: 14px; line-height: 1.55; }
    .wl-library textarea:focus { border-color: var(--wl); outline: none; box-shadow: 0 0 0 3px color-mix(in srgb,var(--wl) 12%,transparent); }
    .wl-library .wl-go { margin-left: auto; padding: 7px 15px; border-radius: 8px; background: var(--wl-btn); color: #f5f4f0; font-weight: 550; }
    .wl-library .wl-go:hover:not(:disabled) { background: var(--wl-btn-hover); }
    .wl-routes { border-top: 1px solid var(--wl-line); padding-top: 10px; margin-top: 12px; }
    .wl-routes summary { cursor: pointer; color: var(--wl); font-size: 13px; padding: 6px 0; font-weight: 500; }
    .wl-routes label { display: grid; grid-template-columns: 84px minmax(0,1fr); margin: 8px 0; padding: 0; border: 0; background: transparent; box-shadow: none; font-size: 13px; }
    .wl-routes label:focus-within { box-shadow: none; }
    .wl-routes select { width: 100%; min-width: 0; text-overflow: ellipsis; padding: 8px 10px; border: 1px solid var(--wl-line-strong); border-radius: 8px; color: var(--dsw-alias-label-primary); background: var(--wl-bg); }
    body[data-ds-dark-theme] .wl-routes select { color-scheme: dark; }
    .wl-routes footer { margin-top: 14px; }
    @media (max-width: 600px) { .wl-routes select { font-size: 16px; min-height: 44px; } }
    .wl-library .wl-editor { width: min(560px,calc(100% - 24px)); }
    .wl-editor form, .wl-editor form label { display: grid; gap: 14px; grid-template-columns: minmax(0,1fr); }
    .wl-editor form label { gap: 6px; padding: 0; margin: 0; border: none; background: transparent; box-shadow: none; font-size: 13px; }
    .wl-editor form label:focus-within { box-shadow: none; }
    .wl-editor form input, .wl-editor form label span, .wl-editor form textarea { box-sizing: border-box; margin: 0; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--wl-line-strong); background: var(--wl-bg); color: var(--dsw-alias-label-primary); font-size: 14px; }
    .wl-editor form label span { display: flex; align-items: center; padding-block: 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--wl); }
    .wl-editor form span input { border: 0; padding-inline: 0; background: transparent; font-family: inherit; }
    .wl-editor form input:focus, .wl-editor form label span:focus-within { border-color: var(--wl); }
    .wl-editor form textarea { min-height: 150px; }
    .wl-library [role=alert] { color: var(--dsw-alias-label-primary); }
    .wl-library button:disabled { opacity: .48; cursor: default; }
    @media (max-width: 600px) {
      .wl-inner { padding: 44px 16px 32px; }
      .wl-library h1 { font-size: 20px; }
      .wl-library header { gap: 4px; flex-wrap: wrap; }
      .wl-library header .wl-go { padding-inline: 10px; }
      .wl-editor form input, .wl-editor form textarea { font-size: 16px; }
      .wl-library input, .wl-library textarea { font-size: 16px; }
      .wl-library button { min-height: 42px; min-width: 42px; }
      .wl-library nav button { padding: 6px 10px; }
      .wl-library .wl-dialog { padding: 18px; }
    }
    .wl-models { min-width: 0; color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 1.5; padding-bottom: 16px; }
    .wl-models h3, .wl-models summary, .wl-models footer, .wl-models .wl-clear { display: flex; align-items: center; gap: 10px; }
    .wl-models h3 { margin: 24px 0 8px; font-size: 15px; font-weight: 600; flex-wrap: wrap; }
    .wl-models small, .wl-models p, .wl-models summary span { font-size: 13px; font-weight: 400; color: var(--dsw-alias-label-secondary); margin: 0; }
    .wl-models details { border-bottom: 1px solid var(--wl-line); }
    .wl-models summary { cursor: pointer; min-height: 48px; padding: 4px; list-style: none; }
    .wl-models summary span { margin-left: auto; max-width: 42%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .wl-models summary svg { flex: none; }
    .wl-models details[open] summary svg:last-child { transform: rotate(180deg); }
    .wl-models summary:hover, .wl-models details[open] summary, .wl-models footer span { color: var(--wl); }
    .wl-models form, .wl-models label { display: grid; gap: 5px; grid-template-columns: minmax(0,1fr); }
    .wl-models form { gap: 12px; padding: 8px 4px 18px; font-size: 13px; }
    .wl-models input, .wl-models button { border: 1px solid var(--wl-line-strong); border-radius: 8px; padding: 8px 12px; color: inherit; background: var(--wl-surface); min-width: 0; }
    .wl-models input { accent-color: var(--wl); font-size: 14px; }
    .wl-models :focus-visible { outline: 2px solid var(--wl); outline-offset: 1px; }
    .wl-models footer { justify-content: flex-end; flex-wrap: wrap; }
    .wl-models footer span { margin-right: auto; }
    .wl-models button { cursor: pointer; }
    .wl-models button[type=submit] { background: var(--wl-btn); border-color: transparent; color: #f5f4f0; }
    .wl-models button[type=submit]:hover:not(:disabled) { background: var(--wl-btn-hover); }
    .wl-models button:disabled { opacity: .48; cursor: default; }
    .wl-profile, .wl-profile > span, .wl-add, .wl-add button { display: flex; align-items: center; gap: 6px; }
    .wl-profile, .wl-add { padding: 10px 0; font-size: 13px; flex-wrap: wrap; }
    .wl-profile { border-top: 1px solid var(--wl-line); }
    .wl-profile > div { flex: 1 1 140px; min-width: 0; overflow-wrap: anywhere; }
    .wl-profile small { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .wl-profile span, .wl-add, .wl-models .wl-add button { color: var(--wl); }
    .wl-models .wl-profile button { padding: 6px; border-color: transparent; background: transparent; display: flex; align-items: center; }
    .wl-models .wl-profile button:hover, .wl-models .wl-add button:hover { background: var(--wl-surface-2); }
    .wl-models details[open] { padding-bottom: 12px; }
    @media (max-width: 640px) { .wl-profile > div { flex-basis: 100%; } .wl-profile button { justify-content: center; min-width: 40px; } }
    @media (max-width: 600px) { .wl-models input { font-size: 16px; } .wl-models button { min-height: 44px; } }
    .wl-account, .wl-identity, .wl-avatar, .wl-dialog header, .wl-tabs { display: flex; align-items: center; }
    .wl-account { width: 100%; gap: 4px; padding: 4px; }
    .wl-account[data-wide=false] { flex-direction: column; padding-inline: 0; }
    .wl-account button, .wl-dialog button { cursor: pointer; background: transparent; border: 0; color: inherit; border-radius: 8px; min-height: 36px; min-width: 36px; font: inherit; }
    .wl-identity { flex: 1; gap: 10px; padding: 4px; font-weight: 500; }
    .wl-identity span + span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .wl-avatar { flex: none; justify-content: center; width: 28px; height: 28px; border-radius: 50%; background: color-mix(in srgb,var(--wl) 14%,transparent); color: var(--wl); }
    .wl-dialog { box-sizing: border-box; margin: auto; width: min(410px,calc(100% - 32px)); max-height: calc(100dvh - 32px); padding: 26px 26px 20px; background: var(--wl-surface); color: var(--dsw-alias-label-primary); border: 1px solid var(--wl-line-strong); border-radius: 16px; font-size: 14px; box-shadow: 0 24px 72px rgba(16, 20, 18, 0.28); }
    .wl-dialog::backdrop { background: rgba(16, 18, 17, 0.44); backdrop-filter: blur(2px); }
    .wl-dialog header { gap: 10px; font-size: 18px; font-weight: 650; }
    .wl-dialog small { font-size: 12px; color: var(--wl); font-weight: 500; overflow-wrap: anywhere; }
    .wl-dialog .wl-close { position: absolute; top: 16px; right: 14px; }
    .wl-dialog h2, .wl-tabs { margin: 22px 0 16px; font-size: 16px; }
    .wl-dialog h2 small { display: block; margin-top: 6px; }
    .wl-tabs { padding: 3px; background: var(--wl-surface-2); border-radius: 9px; font-size: 14px; }
    .wl-tabs button { flex: 1; }
    .wl-tabs button[aria-pressed=true] { color: var(--wl); background: var(--wl-surface); box-shadow: 0 1px 3px rgba(0,0,0,0.08); font-weight: 600; }
    .wl-dialog form { display: grid; gap: 12px; }
    .wl-dialog input { display: block; margin-top: 6px; padding: 0 12px; height: 42px; border-radius: 8px; border: 1px solid var(--wl-line-strong); color: inherit; background: var(--wl-bg); width: 100%; box-sizing: border-box; font-size: 15px; }
    .wl-dialog input:focus, .wl-dialog button:focus-visible, .wl-account button:focus-visible { outline: 2px solid var(--wl); outline-offset: 1px; }
    .wl-dialog p { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.6; }
    .wl-dialog [role=alert] { color: #b93c31; }
    body[data-ds-dark-theme] .wl-dialog [role=alert] { color: #ffada5; }
    .wl-dialog .wl-submit { min-height: 42px; background: var(--wl-btn); color: #f5f4f0; font-weight: 600; }
    @media (hover:hover) {
      .wl-account button:hover, .wl-dialog button:hover { background: var(--wl-surface-2); }
      .wl-dialog .wl-submit:hover { background: var(--wl-btn-hover); }
    }
    [contenteditable], input, textarea { caret-color: var(--wl); }
    [data-composer-card]:focus-within { border-color: var(--wl); box-shadow: 0 0 0 3px color-mix(in srgb,var(--wl) 11%,transparent); }
    .wl-name, .wl-hero strong { display: inline-flex; align-items: center; gap: 8px; font-weight: 650; }
    .wl-name { font-size: 15px; white-space: nowrap; }
    .wl-name small { font-size: 11px; line-height: 18px; color: var(--wl); background: color-mix(in srgb,var(--wl) 12%,transparent); padding: 0 6px; border-radius: 5px; font-weight: 550; }
    [data-composer-seat] [class$="_fishHitbox"] + [class$="_titleGroup"] { display: none; }
    .wl-hero { display: flex; align-items: center; flex-direction: column; gap: 12px; margin-bottom: 16px; color: var(--dsw-alias-label-secondary); font-size: 15px; font-weight: 400; line-height: 22px; text-align: center; }
    .wl-hero strong { font: 650 32px/44px system-ui; gap: 12px; color: var(--dsw-alias-label-primary); letter-spacing: -0.02em; }
    .wl-paper { position: absolute; inset: 0; pointer-events: none; z-index: -1; background: radial-gradient(circle, color-mix(in srgb,var(--wl) 16%,transparent) 1px,transparent 1px) center / 24px 24px; mask-image: radial-gradient(ellipse at 50% 44%,black,transparent 72%); }
    [data-composer-card] [data-plugin="dsh-custom-kb"] > button[style*="solid rgb("] {
      border-color: color-mix(in srgb,var(--wl) 52%,transparent) !important;
      background: color-mix(in srgb,var(--wl) 10%,transparent) !important;
      color: var(--wl) !important;
    }
    .wl-scenes { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 10px; margin: 10px var(--dsh-composer-side-clearance) 0; }
    [data-composer-seat] [class$="_composerHero"] { container-type: inline-size; }
    @container (width < 640px) { .wl-scenes { grid-template-columns: repeat(2,minmax(0,1fr)); } }
    .wl-scenes button { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 46px; padding: 8px 6px; border: 1px solid var(--wl-line); background: var(--wl-surface); border-radius: 10px; font: inherit; font-size: 13.5px; color: var(--dsw-alias-label-primary); cursor: pointer; box-shadow: 0 1px 2px rgba(20, 20, 19, 0.03); transition: border-color .16s ease, background-color .16s ease, transform .16s ease; }
    .wl-scenes button svg { color: var(--scene); flex: none; }
    body[data-ds-dark-theme] .wl-scenes button svg { color: color-mix(in srgb,var(--scene) 62%,white); }
    .wl-scenes button:focus-visible { outline: 2px solid var(--wl); outline-offset: 2px; }
    .wl-scenes button[aria-pressed=true] { border-color: var(--wl); background: color-mix(in srgb,var(--wl) 10%,var(--wl-surface)); }
    @media (hover:hover) { .wl-scenes button:hover { border-color: color-mix(in srgb,var(--scene) 45%,var(--wl-line-strong)); background: color-mix(in srgb,var(--scene) 7%,var(--wl-surface)); transform: translateY(-1px); } }
  ` } } }),
})

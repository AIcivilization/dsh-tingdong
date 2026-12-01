/* global window, document */
// plugin/client.js — 听懂在 DSH 界面里的入口
//
// 手写单文件 bundle，没有构建链：由 dsh web 客户端的 ModuleLoader 注入（写法照 dsh-pick）。挂两处：
//   - 对话页右侧栏：整个学习面板（iframe 指向宿主路由 /api-dsh-tingdong/panel）。
//     「开始」页里两张卡片：「听懂 · 英文听力」打开面板首页；「文档转音频」打开面板并直接展开文档导入
//     （DSH 默认卡片只会按类型开页签，所以文档那张是第二个页签类型，面板地址带 #/new/doc）
//   - 「设置 → 听懂」：版本、更新、卸载，状态（ffmpeg、识别模型、翻译模型），声音组件（本机 Ming、Edge）的安装，和用法
// 面板本身是独立调好的页面（dsh-tingdong serve 也能直接打开），这里原样复用。
// 硬约束：界面崩了不能影响 dsh，注册一律包在 try/catch 里。

window.__ModuleLoader__.load({
  id: 'dsh-tingdong',
  factory: (require) => {
    const module = { exports: {} }
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const PANEL = '/api-dsh-tingdong/panel'
    const SIDEBAR_TAB_ID = 'dsh-tingdong/panel'
    const SIDEBAR_KIND = 'dsh-tingdong'
    const DOC_TAB_ID = 'dsh-tingdong/doc'
    const DOC_KIND = 'dsh-tingdong-doc'

    const C = {
      text: 'var(--dsw-alias-label-primary, inherit)',
      sub: 'var(--dsw-alias-label-secondary, #888)',
      border: 'var(--dsw-alias-border-l3, rgba(127,127,127,.25))',
      good: '#1f9d55',
      warn: '#c98a12',
      accent: 'var(--dsw-alias-link, #2f6bff)',
      danger: '#c94040',
    }

    function Btn({ onClick, disabled, primary, danger, title, children }) {
      return h('button', {
        type: 'button', onClick, disabled, title,
        style: {
          appearance: 'none', fontFamily: 'inherit', fontSize: 12, lineHeight: '18px', padding: '2px 10px',
          borderRadius: 6, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1, whiteSpace: 'nowrap',
          border: '1px solid ' + (danger ? C.danger : primary ? C.accent : C.border),
          background: primary ? C.accent : 'transparent',
          color: primary ? '#fff' : danger ? C.danger : C.text,
        },
      }, children)
    }

    async function api(path, method = 'GET') {
      const r = await fetch('/api-dsh-tingdong/' + path, {
        method, credentials: 'same-origin',
        headers: method === 'POST' ? { 'content-type': 'application/json', 'x-tingdong': '1' } : undefined,
        body: method === 'POST' ? '{}' : undefined,
      })
      const j = await r.json()
      if (!r.ok && j && j.error) throw new Error(j.error)
      return j
    }

    /** 给用户自己在终端执行的命令：等宽显示，旁边一个「复制」 */
    function CommandLine({ command }) {
      const [copied, setCopied] = useState(false)
      const copy = async () => {
        try { await navigator.clipboard.writeText(command) } catch {
          const ta = document.createElement('textarea')
          ta.value = command
          ta.style.position = 'fixed'
          ta.style.opacity = '0'
          document.body.appendChild(ta)
          ta.select()
          try { document.execCommand('copy') } catch { /* 实在不行用户还能手动选 */ }
          ta.remove()
        }
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' } },
        h('code', { style: { flex: '1 1 auto', minWidth: 0, padding: '4px 8px', borderRadius: 6, fontSize: 12, color: C.text, border: '1px solid ' + C.border, userSelect: 'all', overflowWrap: 'anywhere' } }, command),
        h(Btn, { onClick: copy }, copied ? '已复制' : '复制'))
    }

    /**
     * 标题行：听懂 · 版本号 · 更新 ……（最右）卸载
     * 打开设置页时自动去 npm 查新版本；更新、卸载交给 DSH 的插件管理器（宿主路由 /update、/uninstall）
     */
    function HeaderBar() {
      const [info, setInfo] = useState(null)
      const [phase, setPhase] = useState('checking') // checking | idle | updating | updated | removing | removed
      const [confirm, setConfirm] = useState(false)
      const [msg, setMsg] = useState(null) // { text, command?, ok? }
      const check = (force) => {
        setPhase('checking')
        api('update' + (force ? '?force=1' : '')).then(j => { setInfo(j); setPhase('idle') }).catch(() => setPhase('idle'))
      }
      useEffect(() => { check(false) }, [])
      const update = async () => {
        setPhase('updating'); setMsg(null)
        try {
          const j = await api('update', 'POST')
          setMsg({ text: j.message, command: j.command, ok: j.ok })
          if (j.ok) { setPhase('updated'); return }
        } catch (e) { setMsg({ text: '更新请求失败：' + e.message }) }
        setPhase('idle')
      }
      const uninstall = async () => {
        setConfirm(false); setPhase('removing'); setMsg(null)
        try {
          const j = await api('uninstall', 'POST')
          setMsg({ text: j.message, command: j.command, ok: j.ok })
          setPhase(j.ok ? 'removed' : 'idle')
        } catch {
          // 卸下插件时它自己的接口也随之消失，请求多半就是这么断的
          setPhase('removed')
        }
      }
      let upd
      if (phase === 'updating') upd = { label: '正在更新…', disabled: true }
      else if (phase === 'updated') upd = { label: '已更新，重启 DSH 生效', disabled: true }
      else if (info && info.restartPending) upd = { label: `v${info.restartPending} 已装好，重启 DSH 生效`, disabled: true }
      else if (info && info.available) upd = { label: `更新到 v${info.latest}`, primary: true, onClick: update }
      else if (phase === 'checking') upd = { label: '检查更新…', disabled: true }
      else upd = { label: info && info.latest ? '已是最新' : '检查更新', onClick: () => check(true), title: '点一下重新检查' }
      const busy = phase === 'updating' || phase === 'removing' || phase === 'removed'
      const managed = !info || info.managed !== false
      return h('div', { style: { marginBottom: 8 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          h('span', { style: { fontSize: 15, fontWeight: 650 } }, '听懂'),
          info && info.running ? h('span', { style: { fontSize: 12, color: C.sub, fontVariantNumeric: 'tabular-nums' } }, 'v' + info.running) : null,
          managed ? h(Btn, { onClick: upd.onClick, disabled: upd.disabled || busy, primary: upd.primary, title: upd.title }, upd.label) : null,
          h('span', { style: { flex: 1 } }),
          !managed ? null
            : phase === 'removed' ? h('span', { style: { fontSize: 12, color: C.sub } }, '已卸载，重启 DSH 后彻底移除')
            : phase === 'removing' ? h('span', { style: { fontSize: 12, color: C.sub } }, '正在卸载…')
            : confirm ? h('span', { style: { display: 'inline-flex', gap: 6, alignItems: 'center' } },
                h('span', { style: { fontSize: 12, color: C.sub } }, '确定卸载？课程和进度会保留'),
                h(Btn, { danger: true, onClick: uninstall }, '确认卸载'),
                h(Btn, { onClick: () => setConfirm(false) }, '取消'))
            : h(Btn, { danger: true, disabled: busy, onClick: () => setConfirm(true) }, '卸载')),
        msg ? h('div', { style: { fontSize: 12, color: msg.ok ? C.sub : C.danger, marginTop: 6, lineHeight: 1.6 } },
          msg.text, msg.command ? h(CommandLine, { command: msg.command }) : null) : null)
    }

    /** 右侧栏：占满栏高的 iframe；hash 决定一打开在哪（#/new/doc：首页并展开文档导入） */
    function Frame({ hash }) {
      return h('div', { style: { height: '100%', display: 'flex', flexDirection: 'column', boxSizing: 'border-box' } },
        h('iframe', {
          src: PANEL + (hash || ''),
          title: '听懂',
          allow: 'autoplay',
          style: { width: '100%', flex: '1 1 0', minHeight: 0, border: 0, display: 'block', background: 'transparent' },
        }))
    }
    const Panel = () => h(Frame, {})
    const DocPanel = () => h(Frame, { hash: '#/new/doc' })

    let sidebarRightApi = null

    function Line({ ok, children }) {
      return h('div', { style: { fontSize: 12.5, lineHeight: 1.8 } },
        h('span', { style: { color: ok ? C.good : C.warn, marginRight: 6 } }, ok ? '✓' : '!'), children)
    }

    /** 声音组件：本机 Ming（中文配音，离线）和微软 Edge（朗读、配音，联网）——在这里直接装 */
    function VoiceParts() {
      const [v, setV] = useState(null)
      const [busy, setBusy] = useState('')
      const [err, setErr] = useState('')
      const load = () => api('voices').then(setV).catch(() => {})
      useEffect(() => { load() }, [])
      const installing = v && v.ming && v.ming.installing
      useEffect(() => {
        if (!installing) return undefined
        const t = setTimeout(load, 2000)
        return () => clearTimeout(t)
      }, [v])
      if (!v) return h('div', { style: { fontSize: 12, color: C.sub } }, '正在检查…')
      const m = v.ming || {}
      const e = v.edge || {}
      const run = async (what, path) => {
        setBusy(what); setErr('')
        try { await api(path, 'POST') } catch (x) { setErr(x.message) }
        setBusy('')
        load()
      }
      const row = (name, desc, right) => h('div', { style: { display: 'flex', gap: 10, alignItems: 'flex-start', padding: '8px 0', borderTop: '1px solid ' + C.border } },
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('div', { style: { fontSize: 13, fontWeight: 600 } }, name),
          h('div', { style: { fontSize: 12, color: C.sub, lineHeight: 1.6, marginTop: 2 } }, desc)),
        h('div', { style: { flex: 'none', display: 'flex', gap: 6, alignItems: 'center', paddingTop: 2 } }, right))
      const status = (ok, text) => h('span', { style: { fontSize: 12, color: ok ? C.good : C.sub, whiteSpace: 'nowrap' } }, (ok ? '✓ ' : '') + text)
      let mingRight
      let mingNote = null
      if (!m.supported) mingRight = status(false, '这台电脑用不了')
      else if (m.installing) {
        const x = m.installing
        mingRight = status(false, '安装中…')
        mingNote = h('div', { style: { fontSize: 12, color: C.sub, marginTop: 4 } },
          x.step + (x.total ? `：${Math.round(x.done / 1048576)} / ${Math.round(x.total / 1048576)} MB` : ''),
          x.total ? h('div', { style: { height: 4, borderRadius: 2, background: C.border, marginTop: 4, overflow: 'hidden' } },
            h('i', { style: { display: 'block', height: '100%', width: Math.round(x.done / x.total * 100) + '%', background: C.accent } })) : null)
      } else if (m.ready) {
        mingRight = [status(true, m.shared ? '已就绪（用 dsh-her 的）' : '已安装'),
          m.own ? h(Btn, { key: 'rm', danger: true, disabled: Boolean(busy), onClick: () => { if (window.confirm('卸载本机 Ming？会删掉它的程序和声音模型（约 2 GB），已经生成的中文配音不受影响。')) run('ming-rm', 'ming/uninstall') } }, '卸载') : null]
      } else mingRight = h(Btn, { primary: true, disabled: Boolean(busy), onClick: () => run('ming', 'ming/install') }, busy === 'ming' ? '正在开始…' : '安装（约 2 GB）')
      return h('div', null,
        row('本机 Ming（中文配音）',
          [m.supported
            ? 'Apple 芯片上离线合成中文，13 种男女声，不联网、不花钱；约 450 MB 程序 + 1.6 GB 声音模型，生成时占约 2 GB 内存。和 dsh-her 的本机 Ming 是同一个，装过就直接用。'
            : (m.reason || '本机 Ming 只支持 Apple 芯片的 Mac') + '。',
          mingNote, m.error ? h('div', { key: 'e', style: { fontSize: 12, color: C.danger, marginTop: 4 } }, m.error) : null],
          mingRight),
        row('微软 Edge 语音（朗读、中文配音）',
          '最自然的在线语音：文档转音频默认用它朗读英文，中文配音也能选它。装的是开源工具 edge-tts（约 15 MB，需要电脑上有 Python 3）；用时文字会发到微软的服务器。',
          e.ready ? [status(true, e.version ? 'v' + e.version : '已安装'), h(Btn, { key: 'u', disabled: Boolean(busy), onClick: () => run('edge', 'edge/install') }, busy === 'edge' ? '更新中…' : '更新')]
            : h(Btn, { primary: true, disabled: Boolean(busy), onClick: () => run('edge', 'edge/install') }, busy === 'edge' ? '安装中…（一两分钟）' : '安装')),
        err ? h('div', { style: { fontSize: 12, color: C.danger, marginTop: 4 } }, err) : null)
    }

    function SettingsSection() {
      const [st, setSt] = useState(null)
      const [msg, setMsg] = useState('')
      useEffect(() => {
        let alive = true
        fetch('/api-dsh-tingdong/status', { credentials: 'same-origin' }).then(r => r.json()).then(j => { if (alive) setSt(j) }).catch(() => {})
        return () => { alive = false }
      }, [])
      const open = () => {
        try { sidebarRightApi.openTab(SIDEBAR_KIND); setMsg('已在右侧栏打开，关闭设置就能看到') }
        catch { setMsg('先回到一个对话，再从右侧栏打开') }
      }
      return h('div', { style: { color: C.text } },
        h(HeaderBar),
        h('div', { style: { fontSize: 12.5, color: C.sub, lineHeight: 1.7, marginTop: 6 } },
          '把英文有声读物（MP3）或英文文档（PDF、Word、EPUB、文字）变成听力课，练到一听就懂。',
          h('div', { style: { marginTop: 4 } }, '· 英文音频 → 带时间的字幕 → 中文配音（时间对齐）'),
          h('div', null, '· 文档 / 文字 → AI 朗读音频 → 下载到本地')),
        h('div', { style: { marginTop: 14 } },
          !st ? h('div', { style: { fontSize: 12, color: C.sub } }, '正在检查…') : [
            h(Line, { key: 'f', ok: st.ffmpeg }, st.ffmpeg ? 'ffmpeg 已找到' : (st.platform === 'win32'
              ? '找不到 ffmpeg（处理音频要用）：在「终端」或 PowerShell 里执行 winget install --id Gyan.FFmpeg -e'
              : st.platform === 'darwin' ? '找不到 ffmpeg（处理音频要用）：在终端执行 brew install ffmpeg' : '找不到 ffmpeg（处理音频要用）：执行 sudo apt install ffmpeg')),
            h(Line, { key: 'm', ok: st.models }, st.models ? '语音识别模型已就绪（本机识别，不上传音频）' : '第一次导入时会下载语音识别模型（约 240 MB）'),
            h(Line, { key: 'l', ok: Boolean(st.llm) }, st.llm ? `翻译讲解用：${st.llm}（DSH 的默认模型，可在插件配置里改）` : '没有可用的模型：先在 DSH 里选一个默认模型'),
          ]),
        h('div', { style: { fontSize: 13, fontWeight: 600, marginTop: 18, marginBottom: 2 } }, '声音组件'),
        h(VoiceParts),
        h('div', { style: { fontSize: 13, fontWeight: 600, marginTop: 18, marginBottom: 6 } }, '怎么打开'),
        h('div', { style: { fontSize: 12.5, color: C.sub, lineHeight: 1.7 } },
          '学习面板在对话页的右侧栏：打开右侧栏，在「开始」里选「听懂 · 英文听力」或「文档转音频」。也可以在对话里直接说「把 <文件夹路径> 导入听懂」。'),
        sidebarRightApi ? h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' } },
          h(Btn, { onClick: open }, '在右侧栏打开'),
          h(Btn, { onClick: () => window.open(PANEL, '_blank') }, '新窗口打开'),
          msg ? h('span', { style: { fontSize: 12, color: C.sub } }, msg) : null) : null,
      )
    }

    function EarIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 32 32', fill: 'none' },
        h('path', {
          d: 'M10 13a7 7 0 1 1 14 0c0 4-3 5-4 8s-2 5-5 5a4 4 0 0 1-4-3M14 13a3 3 0 1 1 6 0c0 2-2 2.5-2 4',
          stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round',
        }))
    }

    function DocIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }),
        h('path', { d: 'M14 3v5h5M9 13h6M9 17h4' }))
    }

    function apply(ctx) {
      try {
        ctx.inject && ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => {
          const right = (scope.get && scope.get('sidebarRight')) || scope.sidebarRight
          const tabs = (scope.get && scope.get('sidebarRightTabs')) || scope.sidebarRightTabs
          if (!tabs || typeof tabs.register !== 'function') return
          const effect = (fn, label) => (scope.effect ? scope.effect(fn, label) : fn())
          effect(() => tabs.register({
            id: SIDEBAR_TAB_ID,
            kind: SIDEBAR_KIND,
            priority: 'extension',
            keepMounted: true,
            title: () => '听懂',
            guide: [{
              id: 'dsh-tingdong',
              order: 60,
              title: () => '听懂 · 英文听力',
              description: () => '英文音频 → 带时间的字幕 → 中文配音',
              icon: EarIcon,
            }],
          }), 'dsh-tingdong: sidebar type')
          effect(() => tabs.register({
            id: DOC_TAB_ID,
            kind: DOC_KIND,
            priority: 'extension',
            keepMounted: true,
            title: () => '文档转音频',
            guide: [{
              id: 'dsh-tingdong-doc',
              order: 61,
              title: () => '文档转音频',
              description: () => 'PDF、Word、文字 → 朗读 → 下载 MP3',
              icon: DocIcon,
            }],
          }), 'dsh-tingdong: doc sidebar type')
          const slots = scope.slots || ctx.slots
          const body = () => slots.register({ name: 'sidebar.right.pane.tab', key: SIDEBAR_TAB_ID }, Panel)
          effect(() => (slots.inject ? slots.inject('sidebar.right.pane.tab', body) : body()), 'dsh-tingdong: sidebar body')
          const docBody = () => slots.register({ name: 'sidebar.right.pane.tab', key: DOC_TAB_ID }, DocPanel)
          effect(() => (slots.inject ? slots.inject('sidebar.right.pane.tab', docBody) : docBody()), 'dsh-tingdong: doc sidebar body')
          if (right && typeof right.openTab === 'function') {
            sidebarRightApi = right
            effect(() => () => { if (sidebarRightApi === right) sidebarRightApi = null }, 'dsh-tingdong: sidebar api')
          }
        })
      } catch (error) {
        console.warn('[dsh-tingdong] 右侧栏注册失败', error)
      }
      try {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register({ name: 'settings.section', id: 'dsh-tingdong', order: 31, label: () => '听懂' }, SettingsSection))
      } catch (error) {
        console.warn('[dsh-tingdong] 设置页注册失败', error)
      }
    }

    module.exports = { name: 'dsh-tingdong', inject: ['slots'], apply }
    return module.exports
  },
})

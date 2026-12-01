// web/panel.js — 听懂的学习面板：路由、首页（今日学习、导入、课程、发送到 VPS）、课程页框架和概览
//
// 页面：#/ 首页 · #/today 今日学习（跨课） · #/l/<id>/<tab> 一节课（概览 / 精听 / 复习 / 连续听 / 磨耳朵 / 词汇）
// 学法：先盲听 → 看英文找出没听出来的 → 看中文和生词 → 再听一遍 → 自评；评分进间隔复习，
// 「没听懂」一分钟后再考，「听懂了」隔得越来越久，7 天后还能听懂算掌握。

import { stats } from './srs.js'
import {
  $, api, app, clearMediaControls, curTrack, esc, fmt, fmtDur, getPos, isDoc, keys, loadAudio, loadLesson, loop, nav, player,
  playSentence, S, TRACK_ORDER, trackLabel, store, tm, toast, usable, useTrack, when,
} from './core.js'
import { paneDrill, paneText, paneWords } from './listen.js'
import { paneReview, paneStudy, paneToday } from './study.js'

// ———————————————————— 图标（细线，跟着文字颜色） ————————————————————

const ICONS = {
  audio: '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/>',
  doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  down: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
}
const ico = name => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`

// ———————————————————— 路由 ————————————————————

let jumpNew = '' // 从 #/new/<type> 进来：展开后滚到那里一次
function route() {
  const h = location.hash.replace(/^#/, '')
  const n = /^\/new\/(audio|doc)$/.exec(h)
  if (n) {
    store.set('newType', n[1])
    jumpNew = n[1]
    history.replaceState(null, '', '#/')
    return { view: 'library' }
  }
  if (h === '/today') return { view: 'today' }
  const m = /^\/l\/([a-z0-9-]+)(?:\/(\w+))?/.exec(h)
  return m ? { view: 'lesson', id: m[1], tab: m[2] || 'overview' } : { view: 'library' }
}

const go = hash => { if (location.hash !== hash) location.hash = hash; else render() }
nav.go = go
nav.render = () => render()
window.addEventListener('hashchange', () => render())

$('#back').addEventListener('click', () => go('#/'))
if (window.top !== window) $('#popout').hidden = false

// ———————————————————— 任务 ————————————————————

// 轮询：有任务在跑时每 1.5 秒一次；任务结束就刷新课程
let lastJobsKey = ''
async function pollJobs() {
  try {
    const { jobs } = await api('jobs')
    const before = new Map(S.jobs.map(j => [j.id, j.state]))
    S.jobs = jobs
    for (const j of jobs) {
      if (j.kind === 'send' && before.get(j.id) === 'running' && j.state === 'done') toast('已经发到 VPS，手机上刷新就能看到')
    }
    const key = jobs.map(j => j.id + j.state).join()
    const active = jobs.some(j => j.state === 'running' || j.state === 'queued')
    if (key !== lastJobsKey) {
      lastJobsKey = key
      await refreshLessons()
      const r = route()
      if (r.view === 'lesson' && S.cur && jobs.some(j => j.lessonId === r.id)) { S.voices = null; await loadLesson(r.id) }
      render(true)
    } else if (active) renderJobs()
  } catch { /* 下次再试 */ }
  setTimeout(pollJobs, S.jobs.some(j => j.state === 'running' || j.state === 'queued') ? 1500 : 5000)
}

async function refreshLessons() {
  try { S.lessons = (await api('lessons')).lessons } catch (e) { toast(e.message) }
}

function renderJobs() {
  const box = $('#jobs')
  if (!box) {
    // 在课程页：只更新顶部的进度条
    const bar = $('#lessonJob')
    if (bar && S.cur) {
      const j = S.jobs.find(x => x.lessonId === S.cur.lesson.id && (x.state === 'running' || x.state === 'queued'))
      bar.innerHTML = j ? jobLine(j) : ''
    }
    return
  }
  const recent = S.jobs.filter(j => j.state === 'running' || j.state === 'queued' || (j.finishedAt && Date.now() - j.finishedAt < 60e3 && j.state !== 'done'))
  box.innerHTML = recent.length ? `<div class="card jobs">${recent.map(jobLine).join('')}</div>` : ''
  box.querySelectorAll('[data-cancel]').forEach(b => {
    b.onclick = async () => { try { await api('cancel', { job: b.dataset.cancel }); pollJobsNow() } catch (e) { toast(e.message) } }
  })
}

function jobLine(j) {
  const pct = j.total ? Math.round(j.done / j.total * 100) : (j.state === 'running' ? 5 : 0)
  const state = { queued: '排队中', running: j.stage, error: '出错', cancelled: '已取消', done: '完成' }[j.state]
  return `<div class="job">
    <div class="row nowrap small"><span class="grow ellipsis">${esc(j.title)}</span>
      <span class="muted ellipsis">${esc(state)}${j.total ? ` ${j.done}/${j.total} ${esc(j.message || '')}` : ''}</span>
      ${j.state === 'running' || j.state === 'queued' ? `<button class="btn ghost small" data-cancel="${esc(j.id)}">取消</button>` : ''}</div>
    ${j.state === 'running' ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}
    ${j.error ? `<div class="small" style="color:var(--bad)">${esc(j.error)}</div>` : ''}
  </div>`
}

let pollNowTimer
function pollJobsNow() { clearTimeout(pollNowTimer); pollNowTimer = setTimeout(async () => { try { S.jobs = (await api('jobs')).jobs; lastJobsKey = ''; renderJobs() } catch { /* 忽略 */ } }, 200) }

// ———————————————————— 渲染入口 ————————————————————

let rendered = ''
async function render(soft = false) {
  const r = route()
  $('#back').hidden = r.view === 'library'
  if (!soft) { keys.handler = null; loop.on = false; clearMediaControls() }
  $('#manage').hidden = r.view !== 'library'
  if (r.view === 'library') {
    if (!soft) player.stop()
    $('#brand').textContent = '听懂 · 英文听力'
    if (!soft) renderManage()
    rendered = 'library'
    renderLibrary()
    // 从课程页回来：进度变了，后台重新拉一次课程列表
    if (!soft) refreshLessons().then(() => { if (route().view === 'library') renderLibrary() })
    return
  }
  if (r.view === 'today') {
    if (soft && rendered === 'today') return
    player.stop()
    rendered = 'today'
    $('#brand').textContent = '今日学习'
    app.innerHTML = '<section id="pane"></section>'
    return paneToday($('#pane'))
  }
  if (!S.cur || S.cur.lesson.id !== r.id) {
    app.innerHTML = '<div class="empty">正在打开…</div>'
    try { await loadLesson(r.id) } catch (e) { app.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return }
  }
  const l = S.cur.lesson
  $('#brand').textContent = l.titleZh || l.title
  const key = `lesson:${l.id}:${r.tab}`
  // 轮询触发的软刷新：正在学习的页面别打断
  if (soft && rendered === key && ['study', 'review', 'text', 'drill'].includes(r.tab)) return
  if (rendered !== key) player.stop()
  rendered = key
  if (l.sentences && l.sentences.length) loadAudio()
  renderLesson(r.tab)
}

// ———————————————————— 首页 ————————————————————

function renderLibrary() {
  const st = S.status || {}
  const groups = new Map()
  for (const l of S.lessons) {
    const g = l.group || ''
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g).push(l)
  }
  const type = store.get('newType', '')

  const flow = (kind, icon, steps, note, cta) => `
    <button class="flow ${type === kind ? 'on' : ''}" data-new="${kind}">
      ${ico(icon)}
      <span class="grow">
        <span class="flow-line">${steps.map((s, k) => `${k ? '<span class="arr">→</span>' : ''}<span>${s}</span>`).join('')}</span>
        <span class="faint">${note}</span>
      </span>
      <span class="cta">${cta} ›</span>
    </button>`

  app.innerHTML = `
    <div id="todayCard">${todayCard(S.today)}</div>
    <div class="section-title">新建 <span class="n">做好的同时也是一节听力课，成品都能下载到本地</span></div>
    <div class="flows">
      ${flow('audio', 'audio', ['英文音频', '带时间的字幕', '中文配音'], '识别出每一句英文和它的时间，导出字幕；再按同样的时间生成中文音频', '导入音频')}
      ${flow('doc', 'doc', ['文档 / 文字', '朗读音频', '下载到本地'], 'PDF、Word、EPUB、TXT 或粘贴的文字，AI 朗读成 MP3，单课或整篇下载', '文档转音频')}
    </div>
    ${S.status && !st.ffmpeg ? ffmpegCard() : ''}
    <div id="newPanel"></div>
    <div id="jobs"></div>
    <div class="section-title">我的课程 ${S.lessons.length ? `<span class="n">${S.lessons.length}</span>` : ''}</div>
    ${S.lessons.length ? '' : `<div class="empty">还没有课。上面选一种：导入英文音频，或把英文文档转成音频。</div>`}
    ${[...groups].map(([g, ls]) => `<div class="list">
      ${g || groups.size > 1 ? `<div class="list-head"><b class="ellipsis">${esc(g || '其他')}</b><span class="grow">${ls.length} 课</span>${docDownload(ls)}</div>` : ''}
      ${ls.map(lessonRow).join('')}</div>`).join('')}
    <div id="vpsCard"></div>
  `
  renderJobs()
  loadToday()
  renderVps()
  app.querySelectorAll('.lrow').forEach(el => { el.onclick = () => go(`#/l/${el.dataset.id}`) })
  bindFfmpeg()
  app.querySelectorAll('[data-new]').forEach(b => {
    b.onclick = () => {
      const t = store.get('newType', '') === b.dataset.new ? '' : b.dataset.new // 再点一次收起
      store.set('newType', t)
      app.querySelectorAll('[data-new]').forEach(x => x.classList.toggle('on', x.dataset.new === t))
      renderNewPanel(t)
    }
  })
  renderNewPanel(type)
}

/** 缺 ffmpeg（处理音频要用）：告诉用户在自己电脑上怎么装，装好点「重新检查」 */
function ffmpegCard() {
  const p = (S.status && S.status.platform) || ''
  const cmd = p === 'win32' ? 'winget install --id Gyan.FFmpeg -e' : p === 'darwin' ? 'brew install ffmpeg' : 'sudo apt install ffmpeg'
  const where = p === 'win32' ? '开始菜单里打开「终端」（或 PowerShell）' : '打开「终端」'
  return `<div class="card warn-card" id="ffmpegCard">
    <b>还差一步：装 ffmpeg</b>
    <div class="faint" style="margin:2px 0 6px">导入音频、文档转音频、生成配音都要用它处理声音（免费开源，装一次就好）。${where}，运行：</div>
    <div class="row nowrap"><code class="cmd grow">${esc(cmd)}</code><button class="btn ghost small" id="ffCopy">复制</button></div>
    <div class="row" style="margin-top:6px"><button class="btn small" id="ffRecheck">装好了，重新检查</button>
      <span class="faint">${p === 'darwin' ? '没有 brew 的话先装 Homebrew（brew.sh）。' : p === 'win32' ? '还是找不到的话，完全退出 DSH 再打开。' : ''}</span></div>
  </div>`
}
function bindFfmpeg() {
  const cp = $('#ffCopy')
  if (cp) cp.onclick = () => copy($('#ffmpegCard code').textContent)
  const re = $('#ffRecheck')
  if (re) re.onclick = async () => {
    re.disabled = true
    try { S.status = await api('status') } catch { /* 照旧 */ }
    if (S.status && S.status.ffmpeg) toast('找到 ffmpeg 了，可以导入了')
    else toast('还是没找到 ffmpeg')
    renderLibrary()
  }
}

/** 新建课程：展开所选的那种 */
function renderNewPanel(type) {
  const box = $('#newPanel')
  if (!box) return
  if (type && jumpNew === type) {
    jumpNew = ''
    const el = app.querySelector(`[data-new="${type}"]`)
    if (el) setTimeout(() => el.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50)
  }
  if (type === 'audio') return newAudioPanel(box)
  if (type === 'doc') return newDocPanel(box)
  box.innerHTML = ''
}

function newAudioPanel(box) {
  const st = S.status || {}
  box.innerHTML = `<div class="card">
    <div class="drop" id="drop">
      <div class="row nowrap">
        <input type="text" class="grow" id="path" placeholder="粘贴音频文件或文件夹的路径">
        <button class="btn primary" id="importBtn">导入</button>
      </div>
      <div class="faint" style="margin-top:6px">或把音频拖到这里 · <a href="#" class="link" id="pick">选择文件</a> · MP3 / M4A / WAV / FLAC，文件夹里每个音频各做成一课</div>
      <input type="file" id="file" accept="audio/*,.mp3,.m4a,.m4b,.wav,.flac,.ogg,.opus,.aac" multiple hidden>
    </div>
    <div class="faint" style="margin-top:6px">做好后在课程的「导出」里下载：带时间的字幕（SRT / LRC）、时间对齐的中文配音（MP3 / FLAC）。</div>
    ${!st.models ? '<div class="faint">第一次导入会先下载语音识别模型（约 240 MB），之后都在本机识别，音频不上传。</div>' : ''}
    ${!st.llm ? '<div class="small" style="color:var(--mid)">没找到可用的大模型：只能识别英文，翻译讲解要等配置好模型后点「补全翻译」。</div>' : ''}
  </div>`
  const input = $('#path')
  input.value = store.get('lastPath', '')
  const doImport = async () => {
    const p = input.value.trim()
    if (!p) return toast('先填路径')
    store.set('lastPath', p)
    $('#importBtn').disabled = true
    try {
      const { items } = await api('import', { path: p })
      const fresh = items.filter(x => !x.existed).length
      toast(fresh ? `已加入 ${fresh} 个音频，正在处理` : '这些都导入过了')
      pollJobsNow()
    } catch (e) { toast(e.message) }
    $('#importBtn').disabled = false
  }
  $('#importBtn').onclick = doImport
  input.onkeydown = e => { if (e.key === 'Enter') doImport() }
  $('#pick').onclick = e => { e.preventDefault(); $('#file').click() }
  $('#file').onchange = e => uploadFiles([...e.target.files])
  const drop = $('#drop')
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over') }
  drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); uploadFiles([...e.dataTransfer.files]) }
}

// —— 导入文档：选文件 → 取出文字、预估 → 确认（提示会用 AI 整理）→ 后台整理、存档、分课、朗读、翻译 ——
let pendingDoc = null // 已经读出文字、等确认的文档
function newDocPanel(box) {
  if (pendingDoc) return docConfirm(box, pendingDoc)
  box.innerHTML = `<div class="card">
    <div class="drop" id="docDrop">
      <div><b>把文档拖到这里</b>，或 <a href="#" class="link" id="docPick">选择文件</a></div>
      <div class="faint">PDF · Word（.docx）· EPUB · 网页 · TXT · Markdown，最大 100 MB、约 6 万词</div>
      <input type="file" id="docFile" accept=".pdf,.docx,.epub,.html,.htm,.txt,.md,.markdown" hidden>
    </div>
    <div class="faint" style="margin-top:6px">先让你确认：AI 把文字整理好（去页眉页码、修断行、分章节，原文不改），再朗读成音频。转好的音频在课程列表和课程页里下载到本地。</div>
    <details style="margin-top:6px"><summary class="link">没有文件？直接粘贴英文</summary>
      <textarea id="docText" rows="5" placeholder="把英文文章粘贴到这里" style="margin-top:6px"></textarea>
      <button class="btn" id="docPaste" style="margin-top:4px">下一步</button>
    </details>
    <div id="docBusy"></div>
  </div>`
  const busy = msg => { $('#docBusy').innerHTML = msg ? `<div class="faint" style="margin-top:6px">${msg}</div>` : '' }
  const got = doc => { pendingDoc = doc; docConfirm(box, doc) }
  const upload = f => {
    if (!f) return
    if (!/\.(pdf|docx|epub|html?|txt|md|markdown)$/i.test(f.name)) return toast('不支持这种文件：可以导入 PDF、Word、EPUB、网页、TXT、Markdown')
    if (f.size > 100 * 1024 * 1024) return toast('文件太大（最多 100 MB）')
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `doc/upload?name=${encodeURIComponent(f.name)}`)
    xhr.setRequestHeader('content-type', 'application/octet-stream')
    xhr.setRequestHeader('x-tingdong', '1')
    xhr.upload.onprogress = e => { if (e.lengthComputable) busy(`正在上传 ${esc(f.name)}… ${Math.round(e.loaded / e.total * 100)}%`) }
    xhr.upload.onload = () => busy(`正在读取 ${esc(f.name)} 里的文字…`)
    xhr.onload = () => {
      let j = {}
      try { j = JSON.parse(xhr.responseText) } catch { /* 忽略 */ }
      busy('')
      if (xhr.status >= 400 || !j.doc) return toast(j.error || '读取失败')
      got(j.doc)
    }
    xhr.onerror = () => { busy(''); toast('上传失败') }
    busy(`正在上传 ${esc(f.name)}…`)
    xhr.send(f)
  }
  $('#docPick').onclick = e => { e.preventDefault(); $('#docFile').click() }
  $('#docFile').onchange = e => upload(e.target.files[0])
  const drop = $('#docDrop')
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over') }
  drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); upload(e.dataTransfer.files[0]) }
  $('#docPaste').onclick = async () => {
    const text = $('#docText').value
    if (!text.trim()) return toast('先粘贴英文')
    busy('正在读取…')
    try { got((await api('doc/text', { text })).doc) } catch (e) { toast(e.message) }
    busy('')
  }
}

/** 确认卡片：读到了什么、AI 会做什么、预计多久，选朗读的声音，确定后开始 */
async function docConfirm(box, doc) {
  try { if (!S.voices) S.voices = await api('voices') } catch { /* 下面按没装 Edge 处理 */ }
  const V = S.voices || {}
  const edgeReady = V.edge && V.edge.ready
  const engine = store.get('docEngine', 'edge')
  const list = engine === 'edge' ? ((V.edge && V.edge.en) || []) : ((V.kokoro && V.kokoro.voices) || []).map(v => ({ ...v, gender: v.id[1] === 'm' ? 'm' : 'f' }))
  const voice = store.get(engine === 'edge' ? 'docVoiceEdge' : 'docVoiceKokoro', engine === 'edge' ? 'en-US-AndrewNeural' : 'am_michael')
  const speed = store.get('docSpeed', 1)
  const group = (g, name) => `<optgroup label="${name}">${list.filter(x => x.gender === g).map(x => `<option value="${esc(x.id)}" ${x.id === voice ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</optgroup>`
  const e = doc.estimate
  const blocked = engine === 'edge' && !edgeReady
  box.innerHTML = `<div class="card doc-confirm">
    <div class="row nowrap">${ico('doc')}<div class="grow"><b>${esc(doc.name)}</b>
      <div class="faint">${esc(doc.type)}${doc.pages ? ` · ${doc.pages} 页` : ''} · 约 ${e.words.toLocaleString()} 个英文单词 · <details style="display:inline"><summary class="link" style="display:inline">看看读到的文字</summary><pre class="prompt">${esc(doc.preview)}${doc.preview.length >= 600 ? '…' : ''}</pre></details></div></div></div>
    <div class="ai-note">
      ${doc.needsCleanup
        ? (doc.hasModel
          ? `<b>会用 AI 整理文字</b>（${esc(doc.model)}）：去掉页眉页码和目录、修好断行、分好章节。只整理格式，原文一个字都不改，不翻译。整理好的文字会存档，随时能下载。`
          : '没有可用的大模型：只能简单接好断行，页眉页码可能留下。配好 DSH 的默认模型再导入效果更好。')
        : '已经是整理好的格式（有「# 章节」），不用 AI 整理。'}
    </div>
    <div class="est">
      <div><b>${e.lessons}</b><span>约几课</span></div>
      <div><b>${e.audioMinutes}</b><span>朗读分钟</span></div>
      <div><b>${e.minutes}</b><span>处理分钟</span></div>
      <div><b>${e.tokens >= 10000 ? (e.tokens / 10000).toFixed(1) + '万' : e.tokens.toLocaleString()}</b><span>模型 token</span></div>
    </div>
    <div class="faint">处理时间取决于模型速度，都在后台进行；分好的课做好一课就能先学一课。${e.words > 20000 ? '这份比较长，可以先导入其中一部分试试。' : ''}</div>
    <div class="form">
      <label>标题</label><input type="text" id="docTitle" value="${esc(doc.title || '')}" placeholder="文档标题">
      <label>朗读</label><div class="chips">
        <button class="chip ${engine === 'edge' ? 'on' : ''}" data-docengine="edge">微软 Edge（最自然，要联网）</button>
        <button class="chip ${engine === 'kokoro' ? 'on' : ''}" data-docengine="kokoro">Kokoro（离线）</button>
      </div>
      ${blocked ? `<label></label><div><div class="faint">Edge 语音要先装一个小组件（edge-tts，约 15 MB，装在插件自己的目录里，需要电脑上有 Python 3）。朗读时文字会发到微软的服务器。</div>
        <button class="btn" id="docEdgeInstall" style="margin-top:6px">安装 Edge 语音组件</button></div>` : `
      <label>声音</label><select id="docVoice">${group('m', '男声')}${group('f', '女声')}</select>
      <label>语速</label><div class="chips">${[0.85, 1, 1.15].map(x => `<button class="chip ${x === speed ? 'on' : ''}" data-docspeed="${x}">${x === 1 ? '正常' : x < 1 ? '慢一点' : '快一点'}</button>`).join('')}</div>`}
    </div>
    <div class="row" style="margin-top:10px">
      <button class="btn primary big" id="docGo" ${blocked ? 'disabled' : ''}>确定，开始转音频</button>
      <button class="btn ghost" id="docCancel">取消</button>
    </div>
  </div>`
  box.querySelectorAll('[data-docengine]').forEach(b => { b.onclick = () => { store.set('docEngine', b.dataset.docengine); docConfirm(box, doc) } })
  box.querySelectorAll('[data-docspeed]').forEach(b => {
    b.onclick = () => { store.set('docSpeed', Number(b.dataset.docspeed)); box.querySelectorAll('[data-docspeed]').forEach(x => x.classList.toggle('on', x === b)) }
  })
  const vs = $('#docVoice')
  if (vs) vs.onchange = () => store.set(engine === 'edge' ? 'docVoiceEdge' : 'docVoiceKokoro', vs.value)
  const inst = $('#docEdgeInstall')
  if (inst) inst.onclick = async () => {
    inst.disabled = true
    inst.textContent = '正在安装…（第一次要一两分钟）'
    try {
      const r = await api('edge/install', {})
      toast(r.ready ? `Edge 语音组件已装好（${r.version}）` : '安装没成功')
      S.voices = null
      docConfirm(box, doc)
    } catch (err) { toast(err.message); inst.disabled = false; inst.textContent = '安装 Edge 语音组件' }
  }
  $('#docCancel').onclick = async () => {
    pendingDoc = null
    api('doc/cancel', { docId: doc.docId }).catch(() => {})
    newDocPanel(box)
  }
  $('#docGo').onclick = async () => {
    const btn = $('#docGo')
    btn.disabled = true
    try {
      await api('doc/confirm', { docId: doc.docId, title: $('#docTitle').value.trim(), engine, voice: vs ? vs.value : undefined, speed: store.get('docSpeed', 1) })
      toast(doc.needsCleanup && doc.hasModel ? '开始了：AI 整理 → 分课 → 朗读 → 翻译，进度在下面' : '开始了：分课 → 朗读 → 翻译，进度在下面')
      pendingDoc = null
      newDocPanel(box)
      pollJobsNow()
    } catch (err) { toast(err.message); btn.disabled = false }
  }
}

/** 文档那一组：整篇音频下载（几课合成一个 MP3）；还有课没做好就先不给 */
function docDownload(ls) {
  const ids = [...new Set(ls.map(l => l.docId).filter(Boolean))]
  if (ls.some(l => l.kind !== 'doc') || ids.length !== 1) return ''
  const waiting = ls.filter(l => !l.hasAudio).length
  if (waiting) return `<span class="faint">还有 ${waiting} 课在转音频</span>`
  return `<a class="btn small" href="doc/audio?id=${ids[0]}" download title="整篇文档的朗读，合成一个 MP3 下载到本地">${ico('down')}整篇音频</a>`
}

// —— 今日学习卡片 ——
async function loadToday() {
  try {
    S.today = await api(`today?tz=${new Date().getTimezoneOffset()}`)
    const box = $('#todayCard')
    if (box) { box.innerHTML = todayCard(S.today); bindToday() }
  } catch { /* 首页照常显示 */ }
}

function todayCard(t) {
  if (!t) return '<div class="card today"><div class="faint">正在看今天要学什么…</div></div>'
  const n = t.queue.length
  const max = Math.max(1, ...t.week.map(d => d.count))
  const wd = ['日', '一', '二', '三', '四', '五', '六']
  const sub = [
    n ? `复习 ${t.dueCount} · 新句 ${t.newCount}` : '可以去「连续听」或「磨耳朵」再听一遍',
    t.todayCount ? `今天已学 ${t.todayCount} 句 · 约 ${t.minutes} 分钟` : '',
    t.streak ? `连续 ${t.streak} 天` : '',
  ].filter(Boolean).join(' · ')
  return `<div class="card today">
    <div class="grow">
      <div class="t">${n ? `今天要学 <b>${n}</b> 句` : (t.todayCount ? '今天的学完了' : '今天没有要学的')}</div>
      <div class="faint ellipsis">${sub}</div>
    </div>
    <div class="spark" title="最近 7 天学了多少句">${t.week.map(d => `<i class="${d.count ? 'has' : ''} ${d.day === t.today ? 'now' : ''}" style="height:${Math.round(d.count / max * 100)}%" title="周${wd[new Date(d.day + 'T12:00:00').getDay()]} ${d.count} 句"></i>`).join('')}</div>
    ${n ? '<button class="btn primary big" id="goToday">开始 ›</button>' : ''}
  </div>`
}
function bindToday() { const b = $('#goToday'); if (b) b.onclick = () => go('#/today') }

function lessonRow(l) {
  const s = l.stats
  const pct = s.total ? Math.round(s.mastered / s.total * 100) : 0
  const seenPct = s.total ? Math.round(s.seen / s.total * 100) : 0
  const badge = {
    queued: '<span class="badge warn">排队中</span>',
    transcribing: '<span class="badge warn">识别中</span>',
    translating: '<span class="badge warn">翻译中</span>',
    paused: '<span class="badge warn">已暂停</span>',
    error: '<span class="badge err">出错</span>',
  }[l.status] || (s.due ? `<span class="badge">待复习 ${s.due}</span>` : (s.total && s.mastered === s.total ? '<span class="badge ok">已掌握</span>' : ''))
  const doc = l.kind === 'doc'
  return `<div class="lrow ${doc ? 'doc' : ''}" data-id="${esc(l.id)}" title="${esc(l.title)}">
    <span title="${doc ? '文档转的音频' : '导入的音频'}" style="display:flex">${ico(doc ? 'doc' : 'audio')}</span>
    <div class="grow">
      <div class="t ellipsis">${esc(l.titleZh || l.title)}</div>
      <div class="m ellipsis">${fmtDur(l.duration)} · ${l.sentences} 句${l.translated < l.sentences ? ` · 已翻译 ${l.translated}` : ''} · 掌握 ${s.mastered}/${s.total}${s.nextDue && !s.due ? ` · ${when(s.nextDue)}复习` : ''}</div>
      ${l.error ? `<div class="err ellipsis">${esc(l.error)}</div>` : ''}
    </div>
    ${badge}
    <div class="bar two prog" title="学过 ${s.seen} · 掌握 ${s.mastered} / ${s.total}"><i class="seen" style="width:${seenPct}%"></i><i style="width:${pct}%"></i></div>
    <span class="chev">›</span>
  </div>`
}

function uploadFiles(files) {
  files = files.filter(f => /\.(mp3|m4a|m4b|aac|wav|flac|ogg|opus|wma|mp4|webm)$/i.test(f.name))
  if (!files.length) return toast('没有音频文件')
  const box = $('#jobs')
  const next = () => {
    const f = files.shift()
    if (!f) { pollJobsNow(); return }
    const line = document.createElement('div')
    line.innerHTML = `<div class="row small" style="margin-top:10px"><span class="grow">上传 ${esc(f.name)}</span><span class="muted" data-p>0%</span></div><div class="bar"><i style="width:0"></i></div>`
    box.prepend(line)
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `upload?name=${encodeURIComponent(f.name)}`)
    xhr.setRequestHeader('content-type', 'application/octet-stream')
    xhr.setRequestHeader('x-tingdong', '1')
    xhr.upload.onprogress = e => {
      if (!e.lengthComputable) return
      const p = Math.round(e.loaded / e.total * 100)
      line.querySelector('[data-p]').textContent = p + '%'
      line.querySelector('i').style.width = p + '%'
    }
    xhr.onload = () => {
      line.remove()
      try { const j = JSON.parse(xhr.responseText); if (xhr.status >= 400) toast(j.error || '上传失败') } catch { toast('上传失败') }
      next()
    }
    xhr.onerror = () => { line.remove(); toast('上传失败'); next() }
    xhr.send(f)
  }
  next()
}

// —— 发送到 VPS（只在做课的电脑上出现：这台机器的 SSH 配置里有主机） ——
let vpsFound = null // 刚查到的 VPS 上的 DSH
async function renderVps() {
  const box = $('#vpsCard')
  if (!box) return
  try { S.vps = await api('vps') } catch { return }
  const v = S.vps
  if (!v.enabled || (!v.config && !v.hosts.length)) { box.innerHTML = ''; return }
  const c = v.config
  const editing = !c || box.dataset.edit === '1'
  box.innerHTML = `<div class="section-title">手机上学</div><div class="card" id="vps">
    ${!editing ? `
      <div class="row nowrap">${ico('phone')}
        <div class="grow"><div class="ellipsis"><b>${esc(c.domain || c.host)}</b> <span class="faint">SSH ${esc(c.host)} · 用户 ${esc(c.user)}</span></div></div>
        <button class="btn primary small" id="sendAll" title="把全部课程发到 VPS；只发课程内容和声音，不会覆盖那边的学习进度">全部发送</button>
        <button class="btn ghost small" id="vpsEdit">设置</button>
      </div>
      ${v.url ? `<div class="row nowrap" style="margin-top:6px"><span class="faint">手机打开</span><a class="link ellipsis grow" href="${esc(v.url)}" target="_blank" rel="noopener">${esc(v.url)}</a><button class="btn ghost small" id="copyUrl">复制</button></div>` : ''}
      <div class="faint" style="margin-top:4px">只发课程和声音，不覆盖 VPS 上的学习进度；每课的「管理」里也能单独发送。</div>` : `
      <div class="faint">在电脑上做好课，发到 VPS 上的 DSH，手机打开就能学。这台电脑要能用 SSH 钥匙登录 VPS（dsh-vps-manager 添加机器时会自动配好）。</div>
      <div class="row" style="margin-top:6px">
        <span class="faint">SSH 主机</span>
        <select id="vpsHost">${v.hosts.map(h => `<option ${c && c.host === h ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select>
        <button class="btn" id="vpsDetect">查找 VPS 上的 DSH</button>
        ${c ? '<button class="btn ghost" id="vpsCancel">取消</button>' : ''}
      </div>
      <div id="vpsFound">${vpsFound ? foundList(vpsFound) : ''}</div>`}
  </div>`
  const on = (sel, fn) => { const el = box.querySelector(sel); if (el) el.onclick = fn }
  on('#vpsEdit', () => { box.dataset.edit = '1'; renderVps() })
  on('#vpsCancel', () => { box.dataset.edit = ''; vpsFound = null; renderVps() })
  on('#copyUrl', () => copy(v.url))
  on('#sendAll', async () => {
    try { const r = await api('vps/send', { ids: 'all' }); toast(`开始发送 ${r.count} 课`); pollJobsNow() } catch (e) { toast(e.message) }
  })
  on('#vpsDetect', async () => {
    const host = box.querySelector('#vpsHost').value
    box.querySelector('#vpsFound').innerHTML = '<div class="faint" style="margin-top:8px">正在登录 VPS 查找…</div>'
    try {
      vpsFound = { host, ...(await api('vps/detect', { host })) }
      box.querySelector('#vpsFound').innerHTML = foundList(vpsFound)
      bindFound(box)
    } catch (e) { box.querySelector('#vpsFound').innerHTML = `<div class="small" style="color:var(--bad);margin-top:8px">${esc(e.message)}</div>` }
  })
  bindFound(box)
}

function foundList(f) {
  if (!f.instances.length) return '<div class="small" style="color:var(--bad);margin-top:8px">这台 VPS 上没找到正在运行的 DSH 网页版。先用 dsh-vps 装好 DSH。</div>'
  return `<div style="margin-top:6px">${f.instances.map((x, k) => `
    <div class="row nowrap inst">
      <div class="grow"><b>${esc(x.domain || `端口 ${x.port}`)}</b> <span class="faint">用户 ${esc(x.user)} · ${esc(x.home)}</span>
        <div class="faint">${x.hasPlugin ? '已装「听懂」插件' : '还没装「听懂」插件'}</div></div>
      <button class="btn primary small" data-pick="${k}">用这个</button>
    </div>`).join('')}
    ${!f.root && f.instances.some(x => x.user !== f.sshUser) ? `<div class="faint">注意：SSH 用的是 ${esc(f.sshUser)}，和 DSH 的用户不同，可能没有权限写进去。</div>` : ''}</div>`
}

function bindFound(box) {
  box.querySelectorAll('[data-pick]').forEach(b => {
    b.onclick = async () => {
      const x = vpsFound.instances[Number(b.dataset.pick)]
      try {
        await api('vps/config', { host: vpsFound.host, user: x.user, home: x.home, domain: x.domain, port: x.port })
        vpsFound = null
        box.dataset.edit = ''
        toast('已保存')
        renderVps()
      } catch (e) { toast(e.message) }
    }
  })
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('已复制') } catch { window.prompt('复制这个地址：', text) }
}

// ———————————————————— 一节课 ————————————————————

const TABS = [['overview', '概览'], ['study', '精听'], ['review', '复习'], ['text', '连续听'], ['drill', '磨耳朵'], ['words', '词汇'], ['export', '导出']]

function renderLesson(tab) {
  const l = S.cur.lesson
  const ids = usable(l).map(s => s.i)
  const st = stats(ids, S.cur.progress.cards)
  app.innerHTML = `
    <div id="lessonJob"></div>
    <nav class="tabs">${TABS.map(([k, name]) => `<button class="tab ${k === tab ? 'on' : ''}" data-tab="${k}">${name}${k === 'review' && st.due ? ` <span class="badge">${st.due}</span>` : ''}</button>`).join('')}</nav>
    ${['study', 'review', 'text', 'drill'].includes(tab) && l.sentences && l.sentences.length ? voiceBar() : ''}
    <section id="pane"></section>`
  bindVoiceBar()
  app.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => go(`#/l/${l.id}/${b.dataset.tab}`) })
  const on = app.querySelector('.tab.on')
  if (on) on.scrollIntoView({ inline: 'center', block: 'nearest' })
  renderJobs()
  const pane = $('#pane')
  if (!l.sentences || !l.sentences.length) {
    pane.innerHTML = `<div class="empty">${l.status === 'error' ? esc(l.error) : l.note ? esc(l.note) : '正在识别英文，稍等…'}</div>${manageButtons(l)}`
    bindManage(pane, l)
    return
  }
  ;({ overview: paneOverview, study: paneStudy, review: paneReview, text: paneText, drill: paneDrill, words: paneWords, export: paneExport }[tab] || paneOverview)(pane, l, st)
}

/** 课程页上方的「声音」选择条 */
function voiceBar() {
  const t = curTrack()
  const have = TRACK_ORDER.filter(x => x === 'full' || S.cur.tracks[x])
  return `<div class="row voicebar"><span class="faint">声音</span>
    <select id="trackSel">${have.map(x => `<option value="${x}" ${x === t ? 'selected' : ''}>${esc(trackLabel(x))}${S.cur.tracks[x] && S.cur.tracks[x].voice ? ` · ${esc(S.cur.tracks[x].voice)}` : ''}</option>`).join('')}</select>
    ${have.length < TRACK_ORDER.length && S.status && S.status.ffmpeg ? '<a href="#" class="link" id="moreVoices">更多声音</a>' : ''}</div>`
}

function bindVoiceBar() {
  const sel = $('#trackSel')
  if (sel) sel.onchange = () => { useTrack(sel.value); render() }
  const more = $('#moreVoices')
  if (more) more.onclick = e => { e.preventDefault(); go(`#/l/${S.cur.lesson.id}/overview`); setTimeout(() => { const v = $('#voices'); if (v) v.scrollIntoView({ block: 'start' }) }, 50) }
}

function manageButtons(l) {
  const missing = (l.sentences || []).some(s => !s.zh && !s.skip) || (l.sentences.length && !l.summaryZh) || l.status === 'error' || l.status === 'paused'
  const canWork = !S.status || S.status.ffmpeg
  return `<div class="row manage-row">
    <span class="faint">管理</span>
    ${S.vps && S.vps.config && l.status === 'ready' ? `<button class="btn small" data-act="send">发送到 VPS</button>` : ''}
    ${missing && canWork ? '<button class="btn small" data-act="resume">补全翻译</button>' : ''}
    ${l.sentences && l.sentences.length && canWork ? '<button class="btn ghost small" data-act="retranslate">重新翻译</button>' : ''}
    <button class="btn ghost small" data-act="reset">重置进度</button>
    <button class="btn ghost small danger" data-act="delete">删除这课</button>
  </div>`
}

function bindManage(root, l) {
  const ask = { retranslate: '用当前模型把整课重新翻译一遍？', reset: '清空这课的学习进度？（收藏的难句保留）', delete: '删除这节课（内容和进度）？原音频文件不受影响。' }
  root.querySelectorAll('[data-act]').forEach(b => {
    b.onclick = async () => {
      const act = b.dataset.act
      if (ask[act] && !confirm(ask[act])) return
      try {
        if (act === 'send') { await api('vps/send', { ids: [l.id] }); toast('开始发送，进度在顶部'); pollJobsNow(); return }
        await api(act, { id: l.id })
        if (act === 'delete') { S.cur = null; S.cache.delete(l.id); await refreshLessons(); return go('#/') }
        if (act === 'reset') { store.set(`pos:${l.id}`, 0); toast('已重置') }
        else toast('已开始，进度在顶部')
        pollJobsNow()
        await loadLesson(l.id)
        render()
      } catch (e) { toast(e.message) }
    }
  })
}

function paneOverview(pane, l, st) {
  const pos = getPos()
  const stars = (S.cur.progress.stars || []).length
  const doc = l.kind === 'doc'
  pane.innerHTML = `
    <div class="card lesson-head">
      <div class="title">${esc(l.titleZh || l.title)}</div>
      ${l.titleZh ? `<div class="faint">${esc(l.title)}</div>` : ''}
      <div class="faint">${doc ? `文档 · 朗读：${esc(l.voiceLabel || 'AI')} · ` : ''}${fmtDur(l.duration)} · ${l.sentences.length} 句${l.model ? ` · 翻译：${esc(l.model)}` : ''}</div>
      ${l.source && l.source.docId ? `<div class="faint">原文档：${esc(l.source.name)} · <a class="link" href="doc/file?id=${l.source.docId}&which=original" download>原文件</a> · <a class="link" href="doc/file?id=${l.source.docId}&which=clean" download>整理后的文字</a></div>` : ''}
      ${l.summaryZh ? `<p class="summary clamp" id="summary" title="点一下展开">${esc(l.summaryZh)}</p>` : ''}
      ${l.note ? `<div class="small" style="color:var(--mid)">${esc(l.note)}</div>` : ''}
      ${l.status === 'error' ? `<div class="small" style="color:var(--bad)">${esc(l.error)}</div>` : ''}
      <div class="statline">
        <span><b>${st.fresh}</b>没学过</span><span><b>${st.learning}</b>学习中</span>
        <span><b style="color:var(--good)">${st.mastered}</b>已掌握</span><span><b style="color:var(--accent)">${st.due}</b>待复习</span>
        ${stars ? `<span title="在「复习」或「磨耳朵」里选「收藏」专门练"><b style="color:var(--mid)">${stars}</b>难句</span>` : ''}
      </div>
      <div class="bar good"><i style="width:${st.total ? Math.round(st.mastered / st.total * 100) : 0}%"></i></div>
      <div class="row" style="margin-top:10px">
        <button class="btn primary big" id="goStudy">${pos > 0 ? `继续精听 · 第 ${pos + 1} 句` : '开始精听'}</button>
        <button class="btn big" id="goReview" ${st.due || st.fresh ? '' : 'disabled'}>复习${st.due ? ` ${st.due} 句` : ''}</button>
        <button class="btn big" id="goDrill">磨耳朵</button>
        ${!st.due && st.nextDue ? `<span class="faint">下一批复习 ${when(st.nextDue)}</span>` : ''}
      </div>
    </div>
    ${doc ? `<div class="card"><div class="row"><b>下载转好的音频</b><span class="faint grow">存到本地，放手机或播放器上听</span></div>
      <div class="row" style="margin-top:6px">${docAudioButtons(l)}</div></div>` : ''}
    <div class="flows" style="margin-bottom:8px">
      <button class="flow" id="goExport">
        ${ico('down')}
        <span class="grow">
          <span class="flow-line"><span>导出到本地</span></span>
          <span class="faint">${doc ? '朗读音频（MP3）' : '英文音频（去空白 / 朗读版）'} · 带时间的字幕（SRT / LRC）· 时间对齐的中文配音</span>
        </span>
        <span class="cta">去导出 ›</span>
      </button>
    </div>
    ${voicesCard(l)}
    <details class="card">
      <summary class="row nowrap"><b class="grow">怎么练到「一听就懂」</b><span class="faint">展开</span></summary>
      <ol class="steps">
        <li><b>精听</b>：每句先<b>只听不看</b>，猜意思 → 看英文，找出没听出来的词（点词看意思）→ 看中文和生词 → 再听一遍。</li>
        <li>老实自评：<span class="g0">没听懂</span> / <span class="g1">半懂</span> / <span class="g2">听懂了</span>；拿不准的点 ☆ 收进难句本。</li>
        <li><b>复习</b>：只放声音。可以自评，也可以「选意思」「听写」，更客观。没听懂的一会儿再来，听懂的隔几天再考，7 天后还能听懂算掌握。</li>
        <li><b>磨耳朵</b>：走路通勤时戴耳机，每句自动放几遍、停一下让你想意思；锁屏也能放。</li>
        <li><b>连续听</b>：选「原声·去空白」一句接一句不停地听；先用朗读的声音听清每个词，再回到原声；最后关掉字幕，能跟上就是真听懂了。</li>
      </ol>
      <div class="faint" style="margin-top:6px">电脑快捷键：空格 重听 · 回车 下一步 · 1/2/3 评分 · ←/→ 换句 · S 变速 · L 循环。手机上左右滑动换句。</div>
    </details>
    ${manageButtons(l)}`
  bindVoices(pane, l)
  const sum = $('#summary')
  if (sum) sum.onclick = () => sum.classList.toggle('clamp')
  $('#goExport').onclick = () => go(`#/l/${l.id}/export`)
  $('#goStudy').onclick = () => go(`#/l/${l.id}/study`)
  $('#goReview').onclick = () => go(`#/l/${l.id}/review`)
  $('#goDrill').onclick = () => go(`#/l/${l.id}/drill`)
  bindManage(pane, l)
}

/** 文档课：下载朗读音频（这一课 / 整篇） */
function docAudioButtons(l) {
  const same = S.lessons.filter(x => x.docId && l.source && x.docId === l.source.docId)
  const waiting = same.filter(x => !x.hasAudio).length
  return `<a class="btn primary" href="audio?id=${encodeURIComponent(l.id)}&track=full&download=1" download>${ico('down')}这一课 MP3 · ${fmt(l.duration)}</a>
    ${same.length > 1 ? (waiting
      ? `<span class="faint">整篇 ${same.length} 课，还有 ${waiting} 课在转音频</span>`
      : `<a class="btn" href="doc/audio?id=${l.source.docId}" download>${ico('down')}整篇 ${same.length} 课合成一个 MP3</a>`) : ''}`
}

// —— 概览里的「声音」卡片：每种声音一行：状态、选用、试听、生成、下载 ——
const TRACK_NOTES = {
  full: '原始音频，含背景音乐和长空白',
  clean: '只留讲话，句间停 0.7 秒，不用等',
  cleannr: '只留讲话，再滤掉低沉的双耳节拍和高频噪声',
  say: 'macOS 自带语音朗读校对后的英文',
  kokoro: '离线神经网络语音，接近真人',
}

function voicesCard(l) {
  if (!l.sentences || !l.sentences.length) return ''
  const t = curTrack()
  const v = S.voices || {}
  const canMake = !S.status || S.status.ffmpeg
  const busy = name => S.jobs.find(j => j.lessonId === l.id && j.kind === 'track' && j.track === name && (j.state === 'running' || j.state === 'queued'))
  const opts = (list, sel) => list.map(x => `<option value="${esc(x.id)}" ${x.id === sel ? 'selected' : ''}>${esc(x.label)}</option>`).join('')
  const speeds = sel => [0.8, 0.9, 1].map(x => `<option value="${x}" ${x === sel ? 'selected' : ''}>${x === 1 ? '正常语速' : x + ' 倍语速'}</option>`).join('')
  const row = name => {
    // 文档课没有真实录音：「去空白」「压背景」没意义
    if (isDoc() && (name === 'clean' || name === 'cleannr')) return ''
    const meta = name === 'full' ? { duration: l.duration } : S.cur.tracks[name]
    if (!meta && !canMake) return ''
    const job = busy(name)
    const tts = name === 'say' || name === 'kokoro'
    const sayList = v.say || []
    if (name === 'say' && !sayList.length && !meta) return ''
    const stale = meta && name !== 'full' && l.editedAt && meta.createdAt < l.editedAt
    const voiceSel = tts && canMake ? `<select data-voice="${name}">${name === 'kokoro'
      ? opts(((v.kokoro && v.kokoro.voices) || []), (meta && meta.voice) || 'am_michael')
      : opts(sayList, (meta && meta.voice) || (sayList[0] && sayList[0].id))}</select>
      <select data-speed="${name}">${speeds((meta && meta.speed) || 0.9)}</select>` : ''
    const note = (name === 'full' && isDoc() ? '文档转音频时 AI 朗读生成的音频' : TRACK_NOTES[name]) + (name === 'kokoro' && v.kokoro && !v.kokoro.ready && canMake ? '；第一次生成会下载约 103 MB 语音模型' : '')
    const make = name !== 'full' && canMake
    return `<div class="track ${name === t ? 'on' : ''}" title="${esc(note)}">
      <span class="name">${esc(trackLabel(name))}</span>
      ${meta ? `<span class="faint">${fmt(meta.duration)}</span>` : ''}
      <span class="faint grow ellipsis">${meta && meta.voice ? esc(meta.voice) + ' · ' : ''}${esc(note)}</span>
      ${job ? `<span class="small muted">${job.state === 'queued' ? '排队中' : esc(job.stage)}${job.total ? ` ${job.done}/${job.total}` : ''}…</span>` : `
        ${meta ? (name === t ? '<span class="badge ok">正在用</span>' : `<button class="btn small" data-use="${name}">选用</button>`) : ''}
        ${meta ? `<button class="btn ghost small" data-try="${name}" title="试听">▶</button>` : ''}
        ${meta ? `<a class="btn ghost small" href="audio?id=${encodeURIComponent(l.id)}&track=${name}&download=1" download title="下载 MP3 到本地">${ico('down')}</a>` : ''}
        ${make && !tts ? `<button class="btn small ${meta ? 'ghost' : 'primary'}" data-make="${name}">${meta ? '重做' : '生成'}</button>` : ''}
        ${make && tts ? `<div class="opts">${voiceSel}<button class="btn small ${meta ? 'ghost' : 'primary'}" data-make="${name}">${meta ? '重新生成' : '生成'}</button></div>` : ''}`}
      ${stale ? '<div class="small" style="color:var(--mid);flex-basis:100%">句子改过了，这条声音对不上了，建议重新生成</div>' : ''}
    </div>`
  }
  return `<div class="card" id="voices">
    <div class="row nowrap" style="margin-bottom:2px"><b>声音</b><span class="faint grow ellipsis">同样的句子换一种声音听，都能下载到本地</span></div>
    ${TRACK_ORDER.map(row).join('')}
    ${canMake && v.sayHint && (v.say || []).length && (v.say || []).every(x => x.quality < 2) ? `<div class="faint" style="margin-top:6px">${esc(v.sayHint)}</div>` : ''}
  </div>`
}

function bindVoices(root, l) {
  root.querySelectorAll('[data-use]').forEach(b => { b.onclick = () => { useTrack(b.dataset.use); render() } })
  root.querySelectorAll('[data-try]').forEach(b => {
    b.onclick = () => {
      useTrack(b.dataset.try)
      const first = usable(l).find(x => tm(x))
      if (first) playSentence(first)
      root.querySelectorAll('.track').forEach(el => el.classList.remove('on'))
      b.closest('.track').classList.add('on')
    }
  })
  root.querySelectorAll('[data-make]').forEach(b => {
    b.onclick = async () => {
      const name = b.dataset.make
      const voice = root.querySelector(`[data-voice="${name}"]`)
      const speed = root.querySelector(`[data-speed="${name}"]`)
      b.disabled = true
      try {
        await api('track', { id: l.id, track: name, voice: voice ? voice.value : undefined, speed: speed ? Number(speed.value) : undefined })
        toast('已开始生成，进度在顶部')
        S.jobs = (await api('jobs')).jobs
        render()
      } catch (e) { toast(e.message); b.disabled = false }
    }
  })
}

// —— 导出：中文配音（只有中文、没有背景音，每句放在对应英文的时间上）和文字（字幕 / 歌词 / 录音稿） ——
let zhAudio = null // 试听用的独立播放器，不打扰课程的播放器
function stopZhAudio() { if (zhAudio) { zhAudio.pause(); zhAudio = null } }
window.addEventListener('hashchange', stopZhAudio)

/** 「导出」页签 */
function paneExport(pane, l) {
  pane.innerHTML = zhCard(l)
  bindZh(pane, l)
}

const TEXT_FORMATS = [['srt-bi', '双语字幕'], ['srt-en', '英文字幕'], ['srt-zh', '中文字幕'], ['lrc', '歌词 LRC'], ['script', '录音稿'], ['csv', '表格']]

/** 中文配音用哪种语音：kokoro / edge / ming（这台电脑用不了 Ming 就退回 Kokoro） */
const ZH_VOICE_KEY = { kokoro: 'zhVoice', edge: 'zhVoiceEdge', ming: 'zhVoiceMing' }
function zhEngineNow() {
  const meta = S.cur.tracks.zh
  const V = S.voices || {}
  const e = store.get('zhEngine', (meta && meta.engine) || 'kokoro')
  return e === 'ming' && !(V.ming && V.ming.supported) ? 'kokoro' : (ZH_VOICE_KEY[e] ? e : 'kokoro')
}

/** 本机 Ming 还没装好时：说明 + 安装按钮，或者安装进度 */
function mingSetup(m) {
  if (m.installing) {
    const x = m.installing
    const pct = x.total ? Math.round(x.done / x.total * 100) : 0
    return `<div class="small muted">${esc(x.step)}${x.total ? ` · ${Math.round(x.done / 1048576)} / ${Math.round(x.total / 1048576)} MB` : ''}…</div>
      ${x.total ? `<div class="bar" style="margin-top:4px"><i style="width:${pct}%"></i></div>` : ''}
      <div class="faint" style="margin-top:4px">在后台装，可以先去做别的；装好后这里会变成选音色。</div>`
  }
  return `<div class="faint">Mac 本机 Ming：在 Apple 芯片上离线合成，声音自然，不联网、不花钱。要先装一次：约 450 MB 程序 + 1.6 GB 声音模型（和 dsh-her 的本机 Ming 是同一个，装过 dsh-her 的就不用再下）。生成时占约 2 GB 内存。</div>
    ${m.error ? `<div class="small" style="color:var(--bad);margin-top:4px">${esc(m.error)}</div>` : ''}
    <button class="btn" id="mingInstall" style="margin-top:6px">安装本机 Ming（约 2 GB）</button>`
}

function zhCard(l) {
  if (!l.sentences || !l.sentences.length) return ''
  const meta = S.cur.tracks.zh
  const canMake = !S.status || S.status.ffmpeg
  const V = S.voices || {}
  const engine = zhEngineNow()
  const list = engine === 'edge' ? ((V.edge && V.edge.voices) || []) : engine === 'ming' ? ((V.ming && V.ming.voices) || []) : ((V.zh && V.zh.voices) || [])
  const job = S.jobs.find(j => j.lessonId === l.id && j.kind === 'track' && j.track === 'zh' && (j.state === 'running' || j.state === 'queued'))
  const selKey = ZH_VOICE_KEY[engine]
  const sel = (meta && meta.engine === engine && meta.voice) || store.get(selKey, list[0] && list[0].id)
  const speed = (meta && meta.speed) || store.get('zhSpeed', 1)
  const clean = S.cur.tracks.clean
  const align = store.get('zhAlign', (meta && meta.align) || 'full')
  const group = (g, name) => `<optgroup label="${name}">${list.filter(x => x.gender === g).map(x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</optgroup>`
  const edgeMissing = engine === 'edge' && !(V.edge && V.edge.ready)
  const mingMissing = engine === 'ming' && !(V.ming && V.ming.ready)
  const missing = edgeMissing || mingMissing
  const alignChips = attr => `<button class="chip ${align === 'full' ? 'on' : ''}" data-${attr}="full">原音频（${fmt(l.duration)}）</button>
    ${clean ? `<button class="chip ${align === 'clean' ? 'on' : ''}" data-${attr}="clean">原声·去空白（${fmt(clean.duration)}）</button>` : ''}`
  const doc = l.kind === 'doc'
  const id = encodeURIComponent(l.id)
  // 三步，顺序就是流水线：音频课「字幕 → 中文配音 → 英文音频」，文档课「朗读音频 → 字幕 → 中文配音」
  const audioCard = n => `<div class="card">
    <div class="exp-h"><span class="num">${n}</span><b>${doc ? '朗读音频' : '英文音频'}</b><span class="faint">${doc ? '文档转好的音频，存到本地' : '换一种声音的版本，存到本地'}</span></div>
    <div class="row">${doc ? docAudioButtons(l) : TRACK_ORDER.filter(x => x === 'full' || S.cur.tracks[x]).map(x => {
      const m = x === 'full' ? { duration: l.duration } : S.cur.tracks[x]
      return `<a class="btn" href="audio?id=${id}&track=${x}&download=1" download>${ico('down')}${esc(trackLabel(x))} · ${fmt(m.duration)}</a>`
    }).join('')}</div>
    ${doc ? '' : '<div class="faint" style="margin-top:4px">「去空白」「朗读」这些版本在「概览 → 声音」里生成。</div>'}
  </div>`
  const textCard = n => `<div class="card">
    <div class="exp-h"><span class="num">${n}</span><b>带时间的字幕</b><span class="faint">每句英文、中文对译和它的起止时间</span></div>
    <div class="form" style="margin-top:4px">
      <label>时间按</label><div class="chips">${alignChips('txalign')}</div>
      <label>下载</label><div class="row wrap">${TEXT_FORMATS.map(([f, name]) => `<a class="btn" data-fmt="${f}" href="export?id=${id}&format=${f}&align=${align}" download>${name}</a>`).join('')}</div>
    </div>
    <div class="faint" style="margin-top:4px">想自己录中文：下载「录音稿」，每句标了开始时间和可用时长。</div>
  </div>`
  const steps = doc ? ['文档', '朗读音频', '带时间的字幕', '中文配音'] : ['英文音频', '带时间的字幕', '中文配音']
  return `<div id="zhCard">
    <div class="pipe">${steps.map((s, k) => `${k ? '<span class="arr">→</span>' : ''}<b>${s}</b>`).join('')}<span>每一步的成品都能下载到本地</span></div>
    ${doc ? audioCard(1) + textCard(2) : textCard(1)}
    <div class="card">
    <div class="exp-h"><span class="num">${doc ? 3 : 2}</span><b>中文配音</b><span class="faint">和英文同一时间的中文音频</span></div>
    <div class="faint">只有中文、没有背景音，每句中文从对应英文开始的时刻开始说；比空档长的句子会读快一点，不会挤到下一句。</div>
    ${meta ? `<div class="row nowrap" style="margin-top:6px"><span class="badge ok">已生成</span><span class="faint grow ellipsis">${esc(meta.voiceLabel || meta.voice)} · ${meta.align === 'clean' ? '对齐原声·去空白' : '对齐原音频'} · ${fmt(meta.duration)}${meta.squeezed ? ` · ${meta.squeezed} 句读快了一点` : ''}</span></div>
      <div class="row" style="margin-top:6px">
        <button class="btn" id="zhPlay">▶ 试听</button>
        <a class="btn primary" href="audio?id=${id}&track=zh&download=1" download>${ico('down')}MP3</a>
        ${meta.flac ? `<a class="btn primary" href="audio?id=${id}&track=zh&fmt=flac&download=1" download>${ico('down')}FLAC（无损）</a>` : '<span class="faint">要 FLAC：重新生成一次</span>'}
      </div>` : ''}
    ${job ? `<div class="small muted" style="margin-top:8px">${job.state === 'queued' ? '排队中' : esc(job.stage)}${job.total ? ` ${job.done}/${job.total}` : ''}…</div>` : canMake ? `
      <div class="form">
        <label>语音</label><div class="chips">
          <button class="chip ${engine === 'kokoro' ? 'on' : ''}" data-zhengine="kokoro" title="100 种声音，离线">Kokoro（离线）</button>
          <button class="chip ${engine === 'edge' ? 'on' : ''}" data-zhengine="edge" title="14 种声音，要联网">微软 Edge（联网）</button>
          ${V.ming && V.ming.supported ? `<button class="chip ${engine === 'ming' ? 'on' : ''}" data-zhengine="ming" title="${V.ming.voices.length} 种声音，Apple 芯片上离线合成">Mac 本机 Ming</button>` : ''}
        </div>
        ${mingMissing ? `<label></label><div>${mingSetup(V.ming)}</div>` : edgeMissing ? `<label></label><div><div class="faint">Edge 语音要先装一个小组件（edge-tts，约 15 MB，装在插件自己的目录里，需要电脑上有 Python 3）。用的时候中文会发到微软的服务器；这不是微软公开的正式接口，以后可能失效。</div>
          <button class="btn" id="edgeInstall" style="margin-top:6px">安装 Edge 语音组件</button></div>` : `
        <label>音色</label><div class="row"><select id="zhVoice">${group('f', '女声')}${group('m', '男声')}</select><button class="btn ghost" id="zhTry">试听这个音色</button></div>
        <label>语速</label><div class="chips">${[0.9, 1, 1.1].map(x => `<button class="chip ${x === speed ? 'on' : ''}" data-zhspeed="${x}">${x === 1 ? '正常' : x < 1 ? '慢一点' : '快一点'}</button>`).join('')}</div>
        <label>时间对齐</label><div class="chips">${alignChips('zhalign')}</div>`}
      </div>
      ${missing ? '' : `<div class="faint" style="margin:6px 0 8px">对齐原音频：总长和原音频一样，可以和原音频对着听；对齐去空白：和「原声·去空白」一句对一句。${engine === 'kokoro' && !(V.zh && V.zh.ready) ? '第一次会先下载约 147 MB 中文语音模型。' : ''}${engine === 'ming' ? ` 本机 Ming 每句约 2 秒，一课要几分钟。${V.ming.shared ? '用的是 dsh-her 装好的本机 Ming。' : V.ming.own ? '<a href="#" class="link" id="mingRemove">卸载本机 Ming</a>（空出约 2 GB）。' : ''}` : ''}${engine === 'edge' && V.edge && V.edge.version ? ` Edge 组件 ${esc(V.edge.version)}，<a href="#" class="link" id="edgeUpdate">更新</a>。` : ''}</div>
      <button class="btn ${meta ? 'ghost' : 'primary'}" id="zhMake">${meta ? '换音色重新生成' : '生成中文配音'}</button>`}` : ''}
    </div>
    ${doc ? '' : audioCard(3)}
  </div>`
}

function bindZh(root, l) {
  const card = root.querySelector('#zhCard')
  if (!card) return
  const engine = zhEngineNow
  let speed = (S.cur.tracks.zh && S.cur.tracks.zh.speed) || store.get('zhSpeed', 1)
  const rerender = () => { const box = document.createElement('div'); box.innerHTML = zhCard(l); card.replaceWith(box.firstElementChild); bindZh(root, l) }
  card.querySelectorAll('[data-zhengine]').forEach(b => { b.onclick = () => { store.set('zhEngine', b.dataset.zhengine); stopZhAudio(); rerender() } })
  card.querySelectorAll('[data-zhspeed]').forEach(b => {
    b.onclick = () => { speed = Number(b.dataset.zhspeed); store.set('zhSpeed', speed); card.querySelectorAll('[data-zhspeed]').forEach(x => x.classList.toggle('on', x === b)) }
  })
  // 两处「时间对齐」共用一个选择
  card.querySelectorAll('[data-zhalign],[data-txalign]').forEach(b => {
    b.onclick = () => { store.set('zhAlign', b.dataset.zhalign || b.dataset.txalign); rerender() }
  })
  const voiceSel = card.querySelector('#zhVoice')
  if (voiceSel) voiceSel.onchange = () => store.set(ZH_VOICE_KEY[engine()], voiceSel.value)
  // 本机 Ming：安装在后台跑，装的时候每 2 秒看一次进度
  const mingInst = card.querySelector('#mingInstall')
  if (mingInst) mingInst.onclick = async () => {
    mingInst.disabled = true
    try { await api('ming/install', {}); S.voices = await api('voices'); rerender() } catch (e) { toast(e.message); mingInst.disabled = false }
  }
  if (S.voices && S.voices.ming && S.voices.ming.installing) {
    setTimeout(async () => {
      if (!card.isConnected) return
      try { S.voices = await api('voices') } catch { /* 下次再看 */ }
      if (!card.isConnected) return
      if (S.voices.ming && S.voices.ming.ready) toast('本机 Ming 装好了')
      rerender()
    }, 2000)
  }
  const mingRm = card.querySelector('#mingRemove')
  if (mingRm) mingRm.onclick = async e => {
    e.preventDefault()
    if (!confirm('卸载本机 Ming？会删掉它的程序和声音模型（约 2 GB）。已经生成的中文配音不受影响。')) return
    try { await api('ming/uninstall', {}); S.voices = await api('voices'); rerender() } catch (err) { toast(err.message) }
  }
  const install = async (btn) => {
    btn.disabled = true
    const old = btn.textContent
    btn.textContent = '正在安装…（第一次要一两分钟）'
    try {
      const r = await api('edge/install', {})
      toast(r.ready ? `Edge 语音组件已装好（${r.version}）` : '安装没成功')
      S.voices = null
      await loadLesson(l.id)
      rerender()
    } catch (e) { toast(e.message); btn.disabled = false; btn.textContent = old }
  }
  const inst = card.querySelector('#edgeInstall')
  if (inst) inst.onclick = () => install(inst)
  const upd = card.querySelector('#edgeUpdate')
  if (upd) upd.onclick = e => { e.preventDefault(); install(upd) }
  const tryBtn = card.querySelector('#zhTry')
  if (tryBtn) tryBtn.onclick = async () => {
    stopZhAudio()
    player.stop()
    tryBtn.disabled = true
    const first = engine() === 'kokoro' && !(S.voices && S.voices.zh && S.voices.zh.ready)
    tryBtn.textContent = first ? '第一次要下载中文语音模型，稍等…' : engine() === 'ming' ? '正在加载本机 Ming，约 10 秒…' : '正在生成试听…'
    try {
      const r = await fetch('voice-sample', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-tingdong': '1' }, body: JSON.stringify({ engine: engine(), voice: voiceSel.value }) })
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))).error) || `试听失败（${r.status}）`)
      zhAudio = new Audio(URL.createObjectURL(await r.blob()))
      zhAudio.play()
      if (first && S.voices && S.voices.zh) S.voices.zh.ready = true
    } catch (e) { toast(e.message) }
    tryBtn.disabled = false
    tryBtn.textContent = '试听这个音色'
  }
  const play = card.querySelector('#zhPlay')
  if (play) play.onclick = () => {
    if (zhAudio && !zhAudio.paused) { stopZhAudio(); play.textContent = '▶ 试听'; return }
    player.stop()
    const meta = S.cur.tracks.zh
    const first = Math.min(...Object.values(meta.items).map(x => x[0]))
    zhAudio = new Audio(`audio?id=${encodeURIComponent(l.id)}&track=zh&v=${meta.createdAt}`)
    zhAudio.currentTime = Math.max(0, first - 0.3)
    zhAudio.play().catch(() => toast('播放失败'))
    zhAudio.onpause = () => { play.textContent = '▶ 试听' }
    play.textContent = '❚❚ 停止'
  }
  const make = card.querySelector('#zhMake')
  if (make) make.onclick = async () => {
    make.disabled = true
    try {
      await api('track', { id: l.id, track: 'zh', engine: engine(), voice: voiceSel.value, speed, align: store.get('zhAlign', 'full') })
      toast('已开始生成中文配音，进度在顶部')
      S.jobs = (await api('jobs')).jobs
      render()
    } catch (e) { toast(e.message); make.disabled = false }
  }
}

// ———————————————————— 版本号（首页标题旁） ————————————————————
// 更新、卸载在 DSH 的「设置 → 听懂」里；这里只显示版本，有新版本时提醒一句。
let manageInfo = null
async function renderManage() {
  const box = $('#manage')
  if (!manageInfo) {
    try { manageInfo = await api('update') } catch { manageInfo = null }
  }
  const m = manageInfo
  if (!m || !m.managed) { box.hidden = true; return }
  box.hidden = route().view !== 'library'
  box.innerHTML = `<span class="faint ver">v${esc(m.running)}</span>${m.restartPending
    ? `<span class="badge warn">v${esc(m.restartPending)} 已装好，重启 DSH 生效</span>`
    : m.available ? `<span class="badge" title="在 DSH 的「设置 → 听懂」里点更新">有新版本 v${esc(m.latest)} · 设置 → 听懂 里更新</span>` : ''}`
}

// ———————————————————— 启动 ————————————————————

;(async () => {
  try { S.status = await api('status') } catch { S.status = null }
  await refreshLessons()
  render()
  pollJobs()
})()

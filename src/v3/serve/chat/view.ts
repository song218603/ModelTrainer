import { series } from '../../../deepseek/moe.ts'
import { num, percent } from '../../../shared/format.ts'
import { button, select } from '../../setup-view.ts'
import { kvBytes } from '../cluster.ts'
import { people, options, type Settings, type Turn } from './conversation.ts'
import { missions, editable, solved, type Chat } from './missions.ts'
import type { Dialogue } from './simulation.ts'

const safe = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const metric = (key: string, value: string | number) => `<div><small>${key}</small><b>${value}</b></div>`
const tag = (t: Turn) => people[t.user] + ' · 第 ' + (t.included.length + t.removed.length + 1) + ' 轮'
const label = (i: number) => (i ? 'Decode' : 'Prefill')
function controls(u: Chat, hint: boolean) {
  const { lesson: l, settings: x } = u
  const field = (key: keyof Settings, name: string, names?: string[]) =>
    editable(l, key) ? select('sv-c-' + key, name, options[key], x[key], names) : ''
  return `<section class="dsPanel btSetup"><div class="dsRow">
 ${button('sv-clesson:0', '自由观察', !l && !u.manual) + button('sv-cmanual', '亲自对话', !!u.manual)}
 ${missions
   .slice(1)
   .map((m, i) => button('sv-clesson:' + (i + 1), (u.wins[i] ? '✓ ' : '') + m.name, l === i + 1))
   .join('')}</div>
 <p>${u.manual ? '切换用户后发送消息。每次发送会跑完一条请求，可逐步回看。手动记录只保存在本浏览器。' : missions[l].task}</p>
 <div class="dsRow">
 ${field('cache', 'Prefix Caching', ['共享公共前缀', '按用户隔离', '关闭缓存'])}
 ${field('layout', '用户标记', ['不加标记', '放在指令之前', '放在指令之后'])}
 ${u.manual?.length ? '' : field('users', '对话用户')}
 ${field('window', '输入窗口 · token') + field('quota', '每池容量 · token') + field('size', '每页 token')}
 ${l ? button('sv-chint', hint ? '收起提示' : '需要提示') : ''}${button('sv-creset', u.manual ? '清空对话' : '重置本场')}
 </div>${hint ? `<p class="vWarn">${missions[l].hint}</p>` : ''}
 <small>${l ? `${x.users} 人 · 每池 ${x.quota} token · 页长 ${x.size} · 输入窗口 ${x.window}。` : ''}调参后从头重放。只有连续匹配的完整页能复用，私有消息按用户隔离。</small></section>`
}
function clock(d: Dialogue, u: Chat, playing: boolean) {
  const { s } = d,
    n = s.frame.number
  const wave = d.turns[Math.max(0, s.admitted - 1)]?.wave ?? 0
  const clear =
    !s.active.length &&
    s.completed &&
    s.completed === s.arrived &&
    !d.flushed &&
    d.pools.some((p) => p.idle.size)
  const shared = d.pools.some((p) => [...p.blocks.values()].some((e) => e.refs.size > 1))
  return `<section class="dsPanel"><div class="vLine"><h2>第 ${wave + 1} 轮对话　<small>调度步 ${n}　·　完成 ${s.completed}/${s.tasks.length} 条</small></h2>
 <div class="dsRow">
 ${button('sv-cback', '上一步', false, !n) + button('sv-step', '单步', false, s.finished) + button('sv-play', playing ? '暂停' : s.finished ? '重新播放' : '自动播放', true, !s.tasks.length)}
 ${button('sv-cshare', '到共享', false, s.finished || u.settings.cache !== 2 || u.settings.layout === 1 || !!u.manual || u.system.length + 2 < u.settings.size) + button('sv-cwave', '本轮结束', false, s.finished) + button('sv-cevict', '到淘汰', false, s.finished || !u.settings.cache) + button('sv-cend', '跑完本场', false, s.finished)}
 </div></div>
 <div class="btMetrics">${metric('已复用 / 实算 Prefill', d.reused + ' / ' + d.computed) + metric('输入 token 命中率', percent(d.rate)) + metric('单页峰值引用', d.peak) + metric('LRU 淘汰 · 各池合计', d.evictions + ' 页')}</div>
 <div class="vLine"><small>${d.flushed ? '已清空 KV。对话记录仍在，下次输入将按需重算。' : shared ? '同一物理块正在服务多个请求。点击带 ×2 或 ×3 的块查看引用人。' : n ? '本步实算 ' + s.frame.tokens + ' 个输入 token。复用减少 Prefill 工作，不省略 Decode。' : '预设场景首位用户先到，其他人在 0.01 ms 后到达。下一轮会等本轮全部回答结束。'}</small>
 ${button('sv-cclear', '清空 KV，保留记录', false, !clear || !!u.lesson)}</div></section>`
}
function prefixMap(d: Dialogue, u: Chat, t: Turn) {
  const { size, cache, layout } = u.settings
  const count = Math.floor(t.publicLength / size)
  const shared = cache === 2 ? count * size : 0
  const hit = (d.pre.hits.get(t.id)?.length ?? 0) * size
  const pages = series(Math.ceil(t.input / size))
    .map((i) => {
      const tokens = t.tokens.slice(i * size, Math.min(t.input, (i + 1) * size))
      const state = (i + 1) * size <= hit ? 'hit' : (i + 1) * size <= d.s.tasks[t.id].read ? 'fresh' : ''
      return `<div class="${state}" title="逻辑页 ${i} · ${safe(tokens.join(''))}"><span>${i}</span><code>${safe(tokens.join(''))}</code></div>`
    })
    .join('')
  const reason = !cache
    ? '已关闭复用，每次都要重新计算输入。'
    : cache === 1
      ? '按用户隔离，仅同一用户可以命中先前计算的页。'
      : layout === 1
        ? '用户标记在开头。第一块已不同，之后即使内容相同也不能跨用户复用。'
        : `系统指令加两个边界标记共 ${t.publicLength} token。每页 ${size} 个，最多可共享 ${count} 页（${shared} token）。${t.publicLength - shared ? '余下 ' + (t.publicLength - shared) + ' 个与用户内容同页，仅本用户可复用。' : ''}`
  return `<h3>输入如何分成页？</h3><small>${reason}</small>
 <div class="ccPrefix">${pages}</div>
 <small>按字符切分，尖括号中的角色标记各算一个 token。绿色是本次命中，蓝色是已重算的完整页。上限 ${u.settings.window}，本次使用 ${t.input} 个位置。</small>`
}
function thread(d: Dialogue, u: Chat, selected: Turn | undefined) {
  const { s } = d
  const rows = d.turns.filter((t) => t.user === u.user && s.tasks[t.id].arrival <= s.clock)
  const list = rows
    .map((t) => {
      const r = s.tasks[t.id]
      const removed = selected?.removed.includes(t.id)
      const content = r.sent
        ? Array.from(t.answer).slice(0, r.sent).join('')
        : r.read
          ? '正在预填充…'
          : '等待入批'
      return `<div class="ccMsg ${removed ? 'ccOut' : ''}"><small>${tag(t)}　·　${removed ? '已移出本轮输入' : t === selected ? '当前输入' : '已保留'}</small>
   <div>${safe(t.text)}</div><b>${safe(content)}</b></div>`
    })
    .join('')
  const form =
    u.manual && s.finished
      ? `<form id="ccForm">
 ${!u.manual.length ? `<label>共享系统提示词 · 最多 72 个字符<input id="ccHeader" required maxlength="72" value="${safe(u.system)}"></label>` : ''}
 <label>向助手提问 · 最多 32 条消息<input id="ccPrompt" required maxlength="28" autocomplete="off" placeholder="我的代号是青松"></label>
 <div class="dsRow"><button type="submit" id="ccSend" class="vOn" ${u.manual.length >= 32 ? 'disabled' : ''}>发送并运行 →</button><span class="vWarn" id="ccError" role="alert"></span></div>
 <small>支持「我的代号是青松」「我的代号是什么？」「8 × 8」「再乘 2」。回答由记忆模板和最终策略的乘法候选生成。</small></form>`
      : ''
  return `<section class="dsPanel"><h2>会话记录</h2><div class="dsRow">
 ${series(u.settings.users)
   .map((i) => button('sv-cuser:' + i, people[i], i === u.user))
   .join('')}</div>
 <div class="ccSystem"><small>系统指令 · ${Array.from(u.system).length} 字符</small><div>${u.settings.layout === 1 ? '【' + people[u.user] + '】' : ''}${safe(u.system)}${u.settings.layout === 2 ? '【' + people[u.user] + '】' : ''}</div></div>
 ${form}<div class="ccMessages">${list || '<p>等待这个用户的第一条消息。</p>'}</div>
 <small>灰色记录仍保存在浏览器，但已被移出当前模型输入。窗口超限时先裁掉最早的一整轮，保留系统指令。</small>${selected ? prefixMap(d, u, selected) : ''}</section>`
}
function memory(d: Dialogue, pool: number, block: number, t?: Turn) {
  const p = d.pools[pool],
    r = t ? d.s.tasks[t.id] : undefined
  const preferred = [...p.blocks].find(([, e]) => e.refs.size >= 2)?.[0]
  const b =
    block < 0
      ? (preferred ?? p.tables.get(t?.id ?? -1)?.[0] ?? p.idle.values().next().value ?? -1)
      : block
  const e = p.blocks.get(b)
  const hit = t ? (d.pre.hits.get(t.id)?.length ?? 0) * p.size : 0
  const left = p.free.length
  const holders = e ? [...e.refs].map((id) => tag(d.turns[id])) : []
  const excerpt = e
    ? d.turns[e.creator].tokens
        .slice(e.page * p.size, Math.min((e.page + 1) * p.size, p.valid.get(e.creator) ?? Infinity))
        .join('')
    : ''
  const list = d.s.active
    .filter((a) => p.tables.has(a.id))
    .map((a) => {
      const table = p.tables.get(a.id)!
      return `<div class="ccLine"><b>${people[d.turns[a.id].user]}</b><div>${table.map((n, i) => `<button data-v="sv-cblock:${n}" class="${b === n ? 'vOn' : ''}" title="逻辑页 ${i} → B${n}">B${n}</button>`).join('')}</div></div>`
    })
    .join('')
  const last = p.events.filter((v) => v.type === '淘汰').slice(0, 2)
  return `<section class="dsPanel">
 <div class="vLine"><h2>KV 物理页 · 引用计数</h2><div class="dsRow">${d.pools.map((_, i) => button('sv-cpool:' + i, d.s.c.split ? label(i) : '共用池', pool === i)).join('')}</div></div>
 <p>${r && t ? `${tag(t)}　·　输入 ${t.input} token，Prefill 命中 ${hit}，实算 ${Math.max(0, r.read - hit)}。${t.removed.length ? '已裁出 ' + t.removed.length + ' 轮。' : ''}` : '等待输入。'}</p>
 ${r && t ? `<div class="ccBar"><i style="width:${(100 * hit) / t.input}%"></i><i style="width:${(100 * (r.read - hit)) / t.input}%"></i></div>` : ''}
 ${t && r && r.read ? `<p>命中分解　模板 ${Math.min(hit, t.publicEnd)} · 历史 ${Math.max(0, Math.min(hit, t.input - Array.from(t.text).length - 2) - t.publicEnd)} · 本次提问 ${Math.max(0, hit - t.input + Array.from(t.text).length + 2)} token</p>` : ''}<small>绿色为复用，蓝色为新计算，深色为待处理。${d.s.c.split ? '两个池的块编号独立，交接只搬运 Decode 池缺少的部分。' : ''}</small>
 <h3>活跃请求 · 逻辑页从左到右排列</h3>
 ${list || '<small>暂无活跃页表。完整页可继续留在池中。</small>'}
 <div class="ccGrid">${p.owner
   .map((_, i) => {
     const entry = p.blocks.get(i),
       refs = entry?.refs.size ?? 0
     return `<button data-v="sv-cblock:${i}" class="${refs > 1 ? 'many' : refs ? 'one' : entry ? 'idle' : ''} ${i === b ? 'picked' : ''}">B${i}<small>${refs ? '×' + refs : entry ? '保留' : '空'}</small></button>`
   })
   .join('')}</div>
 <small>共享 ${[...p.blocks.values()].filter((a) => a.refs.size > 1).length}　·　活跃 ${p.blocks.size - p.idle.size}　·　零引用 ${p.idle.size}　·　空闲 ${left}　·　驻留 ${((p.blocks.size * p.size * kvBytes) / 1048576).toFixed(1)} MiB</small>
 <div class="ccDetail">${
   e
     ? `<b>B${b}　·　${e.refs.size} 个引用　·　由 ${tag(d.turns[e.creator])} 写入</b>
 <div>${holders.join('、') || '不再被使用，可命中或被淘汰。'}</div>
 <code>${safe(excerpt)}</code>`
     : b >= 0
       ? 'B' + b + ' 尚未使用。'
       : '选择物理块查看内容和引用。'
 }</div>
 <p>LRU 淘汰顺序　${
   [...p.idle]
     .slice(0, 7)
     .map((n) => 'B' + n)
     .join(' → ') || '无可淘汰页'
 }${p.idle.size > 7 ? '…' : ''}</p>
 ${last.map((v) => `<div class="vWarn">B${v.block} 淘汰了 ${tag(d.turns[v.creator])} 的页，改由 ${tag(d.turns[v.id])} 使用。</div>`).join('')}
 <small>先用空闲块，再淘汰最久未使用的零引用页。最后一页没填满时保持私有，释放后直接回收。</small>
 </section>`
}
function results(d: Dialogue, b: Dialogue, u: Chat) {
  const note = [
    '同一输入共 ' +
      num(b.computed) +
      ' token，少算了 ' +
      num(d.reused) +
      ' 个输入位置。两场均生成 ' +
      num(d.s.outputs) +
      ' 个输出位置（含结束标记）。',
    u.settings.layout === 0
      ? '公共页可以共享，但仍需保留业务要求的用户标记。'
      : '查看第一张逻辑页，比较不同用户开头的 token。',
    d.evictions ? '空间不足时，回看第一次淘汰的历史页。' : '已无淘汰，再试试能否降低配额。',
    d.recalled === 3
      ? '三人都记住了代号，还需满足窗口上限。'
      : '查看会话中灰色的第一轮，它还在本次输入里吗？',
  ]
  const row = (s: Dialogue, name: string) =>
    `<strong>${name}</strong><span>${num(s.computed)}</span><span>${num(s.historyHits)}</span><span>${s.s.metrics().first.toFixed(1)} ms</span><span>${s.recalled} 人</span>`
  return `<section class="dsPanel"><h2>${u.lesson ? (solved(u, d) ? '✓ 挑战完成' : '尚未达标 · 试试其他配置') : '同一段对话 · 缓存对照'}</h2>
 <div class="ptCompare"><b>策略</b><b>实算输入</b><b>复用历史</b><b>P95 首字</b><b>记起代号</b>${row(d, '本次') + row(b, '关闭缓存')}</div>
 <p>${note[solved(u, d) ? 0 : u.lesson]}</p>
 <small>复用历史只统计命中的旧问答 token。首字时间含排队，是同步调度模型的估计值。窗口、回答与到达顺序保持相同。</small></section>`
}
export function chatView(
  d: Dialogue,
  u: Chat,
  pool: number,
  block: number,
  playing: boolean,
  hint: boolean,
  baseline?: Dialogue,
) {
  const t = d.turns.filter((t) => t.user === u.user && d.s.tasks[t.id].arrival <= d.s.clock).at(-1)
  return (
    controls(u, hint) +
    clock(d, u, playing) +
    (baseline && d.s.finished ? results(d, baseline, u) : '') +
    `<div class="vSplit">${thread(d, u, t)}${memory(d, pool, block, t)}</div>`
  )
}

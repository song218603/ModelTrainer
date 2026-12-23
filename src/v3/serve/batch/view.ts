import { series } from '../../../deepseek/moe.ts'
import { num, percent } from '../../../shared/format.ts'
import { button, select } from '../../setup-view.ts'
import { kvBytes } from '../cluster.ts'
import { editable, lessons, type Session, type Targets } from './missions.ts'
import { options, type Scheduler, type Task, type Plan, type Metrics } from './scheduler.ts'

export type Focus = { pool: number; page: number; block: number; group: number; hint: boolean }
export const initialFocus = (): Focus => ({ pool: 0, page: 0, block: -1, group: 0, hint: false })
const idName = (id: number) => 'R' + String(id + 1).padStart(3, '0')
const color = (id: number) => `hsl(${(id * 137 + 166) % 360} 66% 65%)`
const ms = (n: number) => (n < 0 ? '—' : n.toFixed(1) + ' ms')
const show = (a: number[]) =>
  a.length ? a.slice(0, 4).map(idName).join('、') + (a.length > 4 ? ' 等 ' + a.length + ' 条' : '') : '—'
const poolName = (s: Scheduler, i: number) => (s.c.split ? (i ? 'Decode' : 'Prefill') : '共用')
const metric = (label: string, value: string) => `<div><small>${label}</small><b>${value}</b></div>`
function controls(session: Session, goal: Targets, hint: boolean) {
  const { lesson, plan: p } = session
  const field = (key: keyof Plan, label: string, names?: string[]) =>
    editable(lesson, key) ? select('sv-b-' + key, label, options[key], p[key], names) : ''
  const line = goal
    ? `<div class="vLine"><strong>目标　≥ ${num(goal.rate)} token/s　·　${lesson === 1 ? 'P95 首字 ≤ ' + goal.first + ' ms' : lesson === 2 ? '平均浪费 ≤ 20%' : 'P95 字间隔 ≤ ' + goal.gap + ' ms'}</strong>${button('sv-bhint', hint ? '收起提示' : '需要提示')}</div>`
    : ''
  return `<section class="dsPanel btSetup">
 <div class="dsRow">${lessons.map((l, i) => button('sv-blesson:' + i, (session.wins[i - 1] ? '✓ ' : '') + l.title, lesson === i)).join('')}</div>
 <p>${lessons[lesson].question}</p>${line}${hint ? '<p class="vWarn">' + lessons[lesson].hint + '</p>' : ''}
 <div class="dsRow">
 ${field('users', '请求数') + field('mix', '请求负载', ['长短混合', '短问答', '长文集中']) + field('interval', '到达间隔', ['同时到达', '2 ms', '10 ms', '40 ms'])}
 ${field('continuous', '批处理', ['固定批次', '连续入批']) + field('slots', '并发上限') + field('budget', '每轮 token 预算')}
 ${field('quota', '每池 KV 配额 · token') + field('size', '每页 token') + button('sv-breset', '重置本场') + (!lesson ? button('sv-withspec', '用这批流量测试投机解码 →') + button('sv-withpd', '追踪这批请求的 P/D 调度 →') + button('sv-withexperts', '追踪这批请求的专家负载 →') : '')}
 </div><small>${lesson ? `${p.users} 条请求同时到达 · 并发上限 ${p.slots} · 每池 ${num(p.quota)} token · ${p.continuous ? '连续入批' : '固定批次'} · 页长 ${p.size} · 预算 ${p.budget}。` : ''}调整调度参数会从头重放相同请求。沿用部署和最终策略，模拟合成流量。</small></section>`
}
function score(s: Scheduler, goal: Targets, other?: Metrics) {
  const v = s.metrics()
  const row = (title: string, m: Metrics) =>
    `<strong>${title}</strong><span>${Math.round(m.rate)}</span><span>${ms(m.first)}</span><span>${ms(m.gap)}</span><span>${ms(m.end)}</span><span>${percent(m.waste)}</span>`
  const passed = goal?.meets(v)
  return `<section class="dsPanel"><h2>${goal ? (passed ? '✓ 部署问题已解决' : '尚未达标 · 调整后再试') : '同流量对比 · 全部请求已结束'}</h2>
 <div class="btScore"><b>方案</b><b>token/s</b><b>P95 首字</b><b>P95 字间隔</b><b>P95 总延迟</b><b>平均浪费</b>
 ${row(s.plan.continuous ? '连续' : '固定', v)}${goal ? row('关卡初始', goal.base) : other ? row(s.plan.continuous ? '固定' : '连续', other) : ''}</div>
 <p>${goal && !passed ? `${v.rate < goal.rate ? '输出吞吐量未达标。' : ''}${v.first > goal.first && s.plan.mix === 0 ? '等待首个 token 太久。' : ''}${v.waste > 0.2 && s.plan.mix === 1 ? '检查短请求的最后一页。' : ''}${v.gap > goal.gap && s.plan.mix === 2 ? '一次 Prefill 占用迭代时间过长。' : ''}` : `已生成 ${num(s.outputs)} 个 token，耗时 ${ms(s.clock)}。所有 KV 块已归还。可回到之前的迭代检查页表。`}</p>
 <small>首字和总延迟从请求到达时算起，含排队。字间隔对所有相邻输出 token 取样。平均浪费是每轮已分配页空位占池配额的比例，跨池等权平均。</small></section>`
}
function dashboard(s: Scheduler, playing: boolean) {
  const f = s.frame,
    v = s.metrics(),
    n = s.tasks.length
  return `<section class="dsPanel"><div class="vLine"><h2>调度时钟 · 第 ${num(f.number)} 轮　<small>${ms(s.clock)}　/　本轮 ${ms(f.ms)}</small></h2>
 <div class="dsRow">${button('sv-bback', '上轮', false, !f.number) + button('sv-step', '单步', false, s.finished) + button('sv-play', playing ? '暂停' : s.finished ? '重新播放' : '自动播放', true) + button('sv-bchange', '到下次回收', false, s.finished) + button('sv-bfinish', '到下次完成', false, s.finished) + button('sv-bend', '跑完本场', false, s.finished)}</div></div>
 <div class="btMetrics">${metric('输出吞吐 · token/s', String(Math.round(v.rate))) + metric('P95 首字', s.ttft.length ? ms(v.first) : '—') + metric('P95 字间隔', s.itl.length ? ms(v.gap) : '—') + metric('P95 总延迟', s.latency.length ? ms(v.end) : '—')}</div>
 <div class="btTrack">${[n - s.arrived, s.arrived - s.admitted, s.active.length, s.completed].map((v) => `<i style="width:${(100 * v) / n}%"></i>`).join('')}</div>
 <div class="vLine"><span>未到 ${n - s.arrived}　·　排队 ${s.arrived - s.admitted}　·　在场 ${s.active.length}/${s.plan.slots}　·　完成 ${s.completed}/${n}</span><small>已生成 ${num(s.outputs)} token　·　KV 等待 ${num(s.waits)} 请求轮次</small></div>
 <div class="btRound">${[['新入批', show(f.added)], ['Prefill', f.prefills.length + ' 条 · ' + f.tokens + ' token'], ...(s.c.split ? [['KV 交接', f.moves.length + ' 条 · ' + (f.transfer / 1048576).toFixed(1) + ' MiB']] : []), ['Decode', f.decodes.length + ' 条 · 各 1 token'], ['本轮完成', show(f.done)]].map(([k, v]) => metric(k, v)).join('')}</div>
 <div class="btHistory">${s.recent.map((r) => `<button data-v="sv-bseek:${r.number}" title="第 ${r.number} 轮 · Prefill ${r.tokens} token · Decode ${r.decodes.length} 条 · 交接 ${r.moves.length} 条"><i style="height:${(100 * r.tokens) / s.plan.budget}%"></i><i style="height:${(100 * r.decodes.length) / s.plan.slots}%"></i></button>`).join('')}</div>
 <small>最近 36 轮，点柱子回看。<em>蓝色</em>为 Prefill 占 token 预算比例，<em>绿色</em>为 Decode 占并发上限比例。${s.c.split ? '分离部署的两池各有预算，并行处理后在轮末同步。' : '优先 Decode，剩余预算分块处理 Prefill。'}</small>
 ${f.blocked.length ? `<p class="vWarn">KV 空间不足，${show(f.blocked)} 本轮无法扩页。为最早持有页的请求保留完成空间。</p>` : !s.plan.continuous && s.active.length < s.plan.slots && s.admitted < s.arrived && s.active.length ? '<p class="vWarn">固定批次正在等待同批长请求结束，空位暂时不能给下一批。</p>' : ''}
 </section>`
}
const phase = (s: Scheduler, r: Task) =>
  r.arrival > s.clock
    ? '未到达'
    : { wait: '排队', prefill: '预填充', move: '等待交接', decode: '解码', done: '完成' }[r.phase]
function requests(s: Scheduler, u: Session, a: Focus) {
  const f = s.frame,
    r = s.tasks[u.selected],
    g = a.group
  const count = Math.ceil(s.tasks.length / 32)
  return `<section class="dsPanel"><div class="vLine"><h2>请求追踪</h2>${select(
    'sv-b-group',
    '用户分组',
    series(count),
    g,
    series(count).map((i) => idName(32 * i) + '–' + idName(32 * i + 31)),
  )}</div>
 <div class="btRequests">${s.tasks
   .slice(g * 32, g * 32 + 32)
   .map(
     (t) =>
       `<button data-v="sv-bid:${t.id}" class="${u.selected === t.id ? 'vOn' : ''} ${t.phase}" style="--user:${color(t.id)}">${idName(t.id)}<small>${phase(s, t)}</small></button>`,
   )
   .join('')}</div>
 <div class="vLine"><h3>${idName(r.id)} · ${phase(s, r)}</h3>${button('sv-bbusy', '定位活跃请求')}</div>
 <p>提示词 ${r.read} / ${r.prompt}　·　输出 ${r.sent} / ${r.length} token　·　等页 ${r.blocked} 轮</p>
 <div class="btRound">${metric('到达', ms(r.arrival)) + metric('首次入批', ms(r.start)) + metric('首个输出', ms(r.first)) + metric('完成', ms(r.end))}</div>
 <p>本轮　${f.blocked.includes(r.id) ? '申请页受阻' : f.moves.includes(r.id) ? '复制提示词 KV，归还 Prefill 页' : f.prefills.includes(r.id) ? (r.sent ? '完成 Prefill 并输出第一个 token' : '分块处理提示词') : f.decodes.includes(r.id) ? '复用历史 KV，追加一个位置并输出下一个 token' : phase(s, r)}</p>
 <small>每个格子代表一条请求。点击请求查看实际页表。完成后，页表立即清空。</small></section>`
}
function memory(s: Scheduler, u: Session, a: Focus) {
  const p = s.pools[a.pool],
    table = p.tables.get(u.selected) ?? [],
    valid = p.valid.get(u.selected) ?? 0
  const count = p.owner.length,
    offset = a.page * 64
  const allocated = count - p.free.length
  const block = a.block >= 0 ? a.block : (table.at(-1) ?? -1)
  const index = table.indexOf(block)
  const pos = index >= 0 ? Math.min(valid - 1, (index + 1) * p.size - 1) : -1
  const addr = pos < 0 ? null : p.address(u.selected, pos)
  const probe = valid ? p.attention(u.selected) : null
  const blocks = (a: number[]) =>
    a
      .slice(0, 5)
      .map((b) => 'B' + b)
      .join('、') + (a.length > 5 ? '…' : '') || '—'
  return `<section class="dsPanel"><div class="vLine"><h2>PagedAttention · KV 页池</h2><div class="dsRow">${s.pools.map((_, i) => button('sv-bpool:' + i, poolName(s, i), a.pool === i)).join('')}</div></div>
 <p>物理块 ${allocated} / ${count}　·　峰值 ${p.peak}　·　${((allocated * p.size * kvBytes) / 1048576).toFixed(1)} MiB</p>
 <div class="btRound">${metric('空闲块', String(p.free.length)) + metric('尾页空位', p.waste + ' token') + metric('本轮申请 / 归还', '+' + p.added.length + ' / −' + p.freed.length)}</div>
 <div class="vLine"><small>累计分配 ${num(p.allocated)}　·　回收 ${num(p.returned)}</small>${select(
   'sv-b-page',
   '物理块范围',
   series(Math.ceil(count / 64)),
   a.page,
   series(Math.ceil(count / 64)).map((i) => 'B' + i * 64 + '–' + (Math.min(count, (i + 1) * 64) - 1)),
 )}</div>
 <div class="btBlocks">${p.owner
   .slice(offset, offset + 64)
   .map((id, i) => {
     const b = i + offset
     return `<button title="B${b} · ${id < 0 ? '空闲' : idName(id)}" data-v="sv-bblock:${b}" class="${id === u.selected ? 'owned' : ''} ${b === block ? 'picked' : ''}" style="--owner:${id < 0 ? '#142439' : color(id)}">${b}</button>`
   })
   .join('')}</div>
 <small>灰色为空闲，彩色为占用，白框表示选中请求。点击物理块反查所属请求。<br>本轮申请　${blocks(p.added)}　·　归还　${blocks(p.freed)}</small>
 <h3>${idName(u.selected)} · 逻辑页 → 物理块</h3>
 <div class="btTable">${table.map((b, i) => button('sv-bblock:' + b, i + ' → B' + b, b === block)).join('') || '<small>在这个池中没有驻留页。</small>'}</div>
 <p>${addr ? `位置 ${pos} ÷ ${p.size} → 逻辑页 ${index}，查表得到 B${addr.block}，块内偏移 ${addr.offset}。该请求尾页剩余 ${table.length * p.size - valid} 个位置。` : block >= 0 && p.owner[block] === -1 ? `B${block} 可供下次分配。` : '按需扩页，物理块无需连续。'}</p>
${probe ? `<div class="btMass">${probe.mass.map((v, i) => `<i title="B${table[i]} · ${percent(v)}" style="flex:${v};background:${i === index ? '#faC675' : '#61c5e8'}"></i>`).join('')}</div><small>最后一个位置按逻辑顺序查表读取 ${valid} 个标量 KV，柱宽为每页注意力占比。${index < 0 ? '' : `B${block} 占 ${percent(probe.mass[index])}。`}合成加权结果 ${probe.value.toFixed(3)}。</small>` : ''}</section>`
}
export function batchView(
  s: Scheduler,
  u: Session,
  a: Focus,
  playing: boolean,
  goal: Targets,
  other?: Metrics,
) {
  return (
    controls(u, goal, a.hint) +
    dashboard(s, playing) +
    (s.finished ? score(s, goal, other) : '') +
    `<div class="vSplit vEqual">${requests(s, u, a)}${memory(s, u, a)}</div>`
  )
}

import { button, select } from '../../setup-view.ts'
import { num, percent } from '../../../shared/format.ts'
import { kvBytes, type Cluster } from '../cluster.ts'
import { bytes } from '../view.ts'
import { slots, stages, status, setupMs, type Run, type Route, type Layout } from './engine.ts'
import type { pageMap } from './pages.ts'
import {
  choices,
  editable,
  hardware,
  hints,
  objectives,
  splits,
  titles,
  instructions,
  type Session,
} from './settings.ts'
import type { Comparison } from './workspace.ts'

const ms = (n: number) => n.toFixed(2) + ' ms'
const req = (i: number) => 'R' + String(i + 1).padStart(3, '0')
const workloads = ['长短混合', '短问答', '长文集中', '长文摘要', '长回答']
const policies = ['租户绑定', '轮询', '最早可用']
const steps = [
  '到达',
  'P 开始',
  '首字',
  '预留接收页',
  '传输 25%',
  '传输 75%',
  '确认收齐',
  'D 开始',
  '第二字',
  '完成',
]
const stat = (label: string, v: string) => `<div><small>${label}</small><b>${v}</b></div>`
function config(c: Cluster, u: Session, run: Run, hint: boolean) {
  const { lesson: l, plan: a } = u
  const base = hardware(c, l)
  const budgets = [...new Set([8, 16, 44, base.pre + base.dec])]
    .sort((x, y) => x - y)
    .filter((n) => splits(base, n).length)
  const field = (key: keyof Layout, label: string, options: number[], labels?: string[]) =>
    editable(l, key) ? select('sv-p-' + key, label, options, a[key], labels) : ''
  const ratios = splits(base, a.nodes)
  const goals = objectives(l, run, a)
  const pass = goals.every((x) => x[1])
  return `<section class="dsPanel btSetup pdSetup">
 <div class="dsRow">${titles.map((t, i) => button('sv-plevel:' + i, (u.wins[i - 1] ? '✓ ' : '') + t, i === l)).join('')}</div>
 <p>${instructions[l]}</p>
 <div class="dsRow">
 ${field('mix', '请求类型', choices.mix, workloads) + field('users', '请求数', choices.users) + field('interval', '到达间隔 · ms', choices.interval)}
 ${
   field(
     'nodes',
     'GPU 总预算',
     budgets,
     budgets.map((i) => 8 * i + ' 卡'),
   ) +
   field(
     'pre',
     'P / D 卡数',
     ratios,
     ratios.map((p) => p * 8 + ' / ' + (a.nodes - p) * 8),
   )
 }
 ${field('route', '两池调度', choices.route, policies) + field('ib', '单链路 GB/s', choices.ib) + field('rails', '上行条数', choices.rails) + field('size', '每页 token', choices.size)}
 ${l ? button('sv-pcheck', '验收方案', true) + button('sv-phint', '提示') : ''}
 </div>
 <small>${l ? '关卡采用独立的 128 卡 FP8 方案' : c.split ? '沿用已部署的硬件参数，调整只影响本次推演' : '当前为共用集群，借用 352 卡参考方案推演分离部署'} · TP${base.tp} · ${a.users} 条${workloads[a.mix]} · P ${a.pre * 8} 卡 / D ${(a.nodes - a.pre) * 8} 卡 · ${policies[a.route]} · 总上行 ${a.ib * a.rails} GB/s</small>
 ${l ? `<div class="pdGoals">${goals.map(([key, ok]) => `<span class="${ok ? 'hit' : ''}">${ok ? '✓' : '○'} ${key}</span>`).join('')}${u.checked ? (pass ? '<strong>✓ 挑战完成</strong>' : '<b class="vWarn">尚未达标</b>') : ''}</div>` : ''}
 ${hint ? '<p class="vWarn">' + hints[l] + '</p>' : ''}</section>`
}
function explain(step: number, r: Route) {
  return [
    `租户 ${r.tenant} 的请求到达，分到 P${r.p}，排队 ${ms(r.start - r.arrival)}。`,
    `P${r.p} 并行处理 ${r.prompt} 个输入 token，生成首字和各层 KV。`,
    `首字已返回，选定 D${r.d}。交接前等待 ${ms(r.tx - r.first)}，阻塞来源 · ${r.cause}。`,
    `D${r.d} 预留本地页。P${r.p} 仍持有源页，传输建立开销 ${ms(setupMs)}。`,
    '正在按逻辑页序搬运 KV。D 已收到部分数据，整条请求尚不可读。',
    'KV 还在传输。两侧的物理页号可以不同，逻辑位置必须一致。',
    `D${r.d} 确认收齐并发布页表，P${r.p} 回收源页。接下来等生成槽 ${ms(r.startD - r.ack)}。`,
    `D${r.d} 的槽 ${r.slot} 读入首字，复用输入 KV，开始计算下一个字。`,
    `第二字返回，距首字 ${ms(r.second - r.first)}。后续约每 ${ms(r.itl)} 输出一个 token。`,
    `已发完 ${r.length} 个 token，D 释放缓存和生成槽。本请求总耗时 ${ms(r.end - r.arrival)}。`,
  ][step]
}
function replay(u: Session, r: Route, run: Run, playing: boolean) {
  const i = u.step
  return `<div class="vLine"><h2>请求追踪　<span>${req(r.id)} · ${ms(stages(r)[i])}</span></h2>
 <div class="dsRow">${button('sv-pprev', '上一步', false, !i) + button('sv-step', '下一步', false, i === 9) + button('sv-play', playing ? '暂停' : i === 9 ? '重新播放' : '自动播放') + button('sv-pjump:4', '看 KV 传输') + button('sv-pjump:9', '到完成')}</div></div>
 <div class="dsRow">${select(
   'sv-p-focus',
   '选择请求',
   run.rows.map((t) => t.id),
   u.focus,
   run.rows.map((t) => req(t.id) + '　' + t.prompt + ' → ' + t.length),
 )}
 ${button('sv-pfind:0', '最长 P 排队')} ${button('sv-pfind:1', '最长网络排队')} ${button('sv-pfind:2', '最长 D 排队')}</div>
 <div class="pdSteps">${steps.map((k, j) => button('sv-pjump:' + j, k, i === j)).join('')}</div>
 <p class="pdNote">${explain(i, r)}</p>`
}
function routeView(u: Session, r: Route, pages: ReturnType<typeof pageMap>, page: number) {
  const a = u.plan,
    i = u.step,
    time = stages(r)[i]
  const progress = status(r, time, a.size)
  const pct = i === 4 ? 25 : i === 5 ? 75 : i >= 6 ? 100 : 0
  const map = pages.mappings[u.focus]
  const j = page < 0 ? Math.min(r.pages - 1, progress.pages) : page
  const start = Math.max(0, Math.min(j - 5, r.pages - 12))
  const tokens = Math.min(a.size, r.prompt - j * a.size)
  const sent = progress.bytes
  const state =
    i < 3
      ? '未发送'
      : i >= 6
        ? '已确认'
        : j < progress.pages
          ? '已收到'
          : sent > j * a.size * kvBytes
            ? '传输中'
            : '等待发送'
  return `<div class="pdPath">
 <article><small>PREFILL · 8 GPU</small><b>P${r.p}</b><strong>${i < 1 ? '待处理' : i < 2 ? '计算中' : i >= 6 ? '源页已释放' : '保留源页'}</strong></article>
 <div class="pdWire"><small>IB · L${r.rail}　${a.ib} GB/s</small><div class="pdPipe"><i style="width:${pct}%"></i></div><b>${bytes(sent)} / ${bytes(r.bytes)}</b><small>${progress.pages} / ${r.pages} 页 · ${pct}%</small></div>
 <article><small>DECODE · 8 GPU</small><b>D${r.d}</b><strong>${i < 2 ? '预览去向' : i < 3 ? '等待接收' : i < 6 ? '接收中' : i === 6 ? 'KV 可读' : i === 9 ? '已释放' : '逐字生成'}</strong></article>
 </div>
 <div class="vLine"><b>逻辑 KV 页　·　每页 ${a.size} token</b><small>已返回 ${progress.sent} / ${r.length} token</small></div>
 <div class="pdPages">${button('sv-ppage:0', '«', false, !start)}${button('sv-ppage:' + Math.max(0, start - 1), '‹', false, !start)}
 ${Array.from({ length: Math.min(12, r.pages) }, (_, k) => {
   const b = start + k
   return `<button class="${b === j ? 'chosen ' : ''}${b < progress.pages ? 'done' : sent > b * a.size * kvBytes ? 'partial' : ''}" data-v="sv-ppage:${b}">${b}</button>`
 }).join('')}
 ${button('sv-ppage:' + Math.min(r.pages - 1, start + 12), '›', false, start + 12 >= r.pages)}${button('sv-ppage:' + (r.pages - 1), '»', false, start + 12 >= r.pages)}
 </div>
 <p>页 ${j}　P${r.p} / B${map.src[j]}　→　D${r.d} / B${map.dst[j]}　·　${tokens} token　·　${bytes(tokens * kvBytes)}　·　${state} ${page >= 0 ? button('sv-ppage:-1', '跟随进度') : ''}</p>
 <small>映射按整场回放展示。只搬有效内容，共 ${num(r.prompt)} × 61 × (512 + 64) × 2 = ${num(r.bytes)} B。接收完整后才切换所有权。</small>`
}
function fleet(a: Layout, run: Run, r: Route, time: number) {
  const wall = (d: boolean) => {
    const name = d ? 'D' : 'P',
      busy = d ? run.decBusy : run.preBusy
    const active = busy.map(() => 0),
      waiting = busy.map(() => 0),
      total = busy.map(() => 0)
    for (const t of run.rows) {
      const idx = d ? t.d : t.p
      total[idx]++
      if (d ? t.ack > time : t.arrival > time) continue
      if (time < (d ? t.startD : t.start)) waiting[idx]++
      else if (time < (d ? t.end : t.first)) active[idx]++
    }
    return `<h3>${d ? 'Decode' : 'Prefill'}　·　${busy.length} 台</h3>
 <div class="pdRack">${busy.map((b, n) => `<button data-v="sv-pnode:${n + (d ? a.pre : 0)}" ${!total[n] ? 'disabled' : ''} class="${(d ? r.d : r.p) === n ? 'chosen' : ''}" title="共 ${total[n]} 条，整场利用率 ${percent(b / run.metrics.end)}"><b>${name}${n}</b> ${active[n]}/${d ? slots : 1} <em>${waiting[n] ? '+' + waiting[n] : ''}</em><i style="width:${(100 * b) / run.metrics.end}%"></i></button>`).join('')}</div>`
  }
  return `<section class="dsPanel pdFleet"><h2>节点与链路　·　${ms(time)}</h2>
 <small>运行数 / 槽位　·　橙色 + 排队数　·　底条为整场利用率。点击节点跟踪最后完工的请求。</small>
 ${wall(false)}<h3>共享上行　·　${a.rails} 条</h3><div class="pdLinks">${run.wireBusy
   .map((b, n) => {
     const current = run.rows.find((t) => t.rail === n && t.tx <= time && t.ack > time)
     const queued = run.rows.filter((t) => t.rail === n && t.first <= time && t.tx > time).length
     return `<div class="${r.rail === n ? 'chosen' : ''}">L${n}　${current ? req(current.id) : '空闲'}　<em>${queued ? '+' + queued : ''}</em><i style="width:${(100 * b) / run.metrics.end}%"></i></div>`
   })
   .join('')}</div>${wall(true)}
 <p>派发记录　${req(r.id)} 落在 D${r.d}。按当时的网卡与槽位预约，${r.saving > 0 ? '选 D' + r.best + ' 可以早 ' + ms(r.saving) + ' 开始。' : '它属于最早能开工的节点。'}</p>
 <details><summary>为什么分给 D${r.d}？查看候选节点</summary>
 <p>${['租户号对 D 节点数取余。这种绑定会把同一租户的请求集中在一起。', '按首字生成顺序轮流派给各台 D 节点，不比较它们的剩余工作量。', '比较每个节点收齐 KV 和腾出槽位的时间，取两者较晚者。优先选能最早开工的节点，同一时刻优先剩余工作量小的。'][a.route]}</p>
 <small>首字发出后，各候选还要等待的时间，单位 ms。仅选中节点实际接收。</small>
 <div class="spScroll"><table><thead><tr><th>节点</th><th>KV 到齐</th><th>有空槽</th><th>可开工</th></tr></thead>
 <tbody>${r.deliveries.map((t, n) => `<tr class="${n === r.d ? 'picked' : ''}"><td>D${n}${n === r.d ? ' ✓' : ''}</td><td>${(t - r.first).toFixed(2)}</td><td>${Math.max(0, r.available[n] - r.first).toFixed(2)}</td><td>${(Math.max(t, r.available[n]) - r.first).toFixed(2)}</td></tr>`).join('')}</tbody></table></div>
 </details></section>`
}
function breakdown(r: Route) {
  const pieces: [string, number][] = [
    ['P 排队', r.start - r.arrival],
    ['Prefill', r.first - r.start],
    ['网络排队', r.tx - r.first],
    ['KV 传输', r.ack - r.tx],
    ['D 排队', r.startD - r.ack],
    ['首轮 Decode', r.itl],
  ]
  return `<h3>从到达到第二字　·　${ms(r.second - r.arrival)}</h3>
 <div class="pdTimes">${pieces.map(([k, t]) => `<div><small>${k}</small><b>${ms(t)}</b><i style="width:${(100 * t) / (r.second - r.arrival)}%"></i></div>`).join('')}</div>
 <p>首字 → 第二字　${ms(r.second - r.first)}　=　网络排队 + KV 传输 + D 排队 + 首轮 Decode</p>
 <small>传输耗时 = ${ms(setupMs)} + ${bytes(r.bytes)} ÷ 单链路带宽。等待时间另外算。</small>`
}
function score(u: Session, run: Run, baseline: Comparison, sweep: Comparison[]) {
  const v = run.metrics,
    a = u.plan
  const row = ({ plan: p, metrics: t }: Comparison, label: string) =>
    `<tr><td>${label}</td><td>${p.pre * 8} / ${(p.nodes - p.pre) * 8}</td><td>${policies[p.route]}</td><td>${p.rails} × ${p.ib}</td><td>${num(Math.round(t.rate))}</td>${[t.first, t.transfer, t.gap, t.latency].map((n) => '<td>' + n.toFixed(1) + '</td>').join('')}<td>${t.skew.toFixed(2)}</td></tr>`
  const util = [v.pre, v.wire, v.dec]
  const names = ['Prefill', '共享上行', 'Decode']
  const peak = util.indexOf(Math.max(...util))
  return `<section class="dsPanel pdScore"><div class="vLine"><h2>整场压测　·　${u.plan.users} 条请求</h2>
 <div class="dsRow">${!u.lesson ? button('sv-pbase', '记住当前基线') + button('sv-psweep', '比较所有配比', true) : ''}</div></div>
 <div class="btMetrics">${stat('有效 token/s', num(Math.round(v.rate))) + stat('P95 首字', ms(v.first)) + stat('P95 首二字间隔', ms(v.gap)) + stat('P95 总延迟', ms(v.latency))}</div>
 <div class="pdUtil">${names.map((k, i) => `<div>${k}　${percent(util[i])}<i style="width:${100 * util[i]}%"></i></div>`).join('')}</div>
 <p>平均利用率最高的是 ${names[peak]}。全场搬运 ${bytes(v.bytes)}，P95 交接 ${ms(v.transfer)}，D 节点忙时峰均比 ${v.skew.toFixed(2)}。</p>
 <div class="spScroll"><table><thead><tr>${['方案', 'P / D 卡数', '路由', '条数 × GB/s', 'token/s', '首字', '交接', '首二字间隔', '总延迟', 'D 峰均比'].map((k) => '<th>' + k + '</th>').join('')}</tr></thead>
 <tbody>${row(baseline, '基线') + row({ plan: a, metrics: v }, '当前') + sweep.map((t) => row(t, button('sv-papply:' + t.plan.pre, '试用', t.plan.pre === a.pre))).join('')}</tbody></table></div>
 <small>四列时延均为 P95，单位 ms。峰均比 = 最忙 D 节点的累计工作量 ÷ 所有 D 节点平均工作量。${sweep.length ? '按总延迟从低到高排列，只列出两池都能容纳模型的配比。' : '修改流量或总卡数会重置基线。'}</small>
 <details><summary>调度规则与模拟范围</summary><p>每台 8 卡，在池内共享 MoE 专家。P 节点串行接入请求，D 节点各有 4 个并发槽。租户绑定按编号取余，轮询按派发顺序，最早可用按 P 空闲时间和 D 预计开工时间选址。后者利用已预约任务的模拟时长，线上通常需要估计。</p>
 <p>首字由 P 返回。交接按首字时间先到先预约，独占两端网卡及一条上行，其他链路可并行。每条链路速度相同，无丢包，按 BF16 MLA 单份有效 KV 建模。未叠加前缀命中、投机解码、通信重叠优化或 MoE 流量。节点页池按需增长，配比仅校验权重与单请求显存，不模拟并发显存耗尽。所有时间为教学估算。</p></details></section>`
}
export function pdView(
  c: Cluster,
  u: Session,
  run: Run,
  pages: ReturnType<typeof pageMap>,
  baseline: Comparison,
  sweep: Comparison[],
  hint: boolean,
  page: number,
  playing: boolean,
) {
  const r = run.rows[u.focus]
  const report = score(u, run, baseline, sweep)
  return (
    config(c, u, run, hint) +
    (u.lesson ? report : '') +
    `<section class="dsPanel pdTrace">${replay(u, r, run, playing)}</section>
 <div class="pdGrid"><section class="dsPanel">${routeView(u, r, pages, page)}${breakdown(r)}</section>${fleet(u.plan, run, r, stages(r)[u.step])}</div>` +
    (u.lesson ? '' : report)
  )
}

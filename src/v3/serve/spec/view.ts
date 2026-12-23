import { button, select } from '../../setup-view.ts'
import { num, percent } from '../../../shared/format.ts'
import { kvBytes } from '../cluster.ts'
import { options, type Plan } from '../batch/scheduler.ts'
import { depths, levels, quality, type Comparison, type Experiment } from './settings.ts'
import { probability, type Moment, type Round, type Trace } from './trace.ts'

const metric = (title: string, v: string | number) => `<div><small>${title}</small><b>${v}</b></div>`
const titles = {
  prefill: '首个输出',
  draft: 'MTP 草拟',
  verify: '主模型并行验证',
  check: '按序验收',
  commit: '提交与回滚',
}
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const shown = (r: Round, x: Moment) =>
  x.phase === 'check' ? x.count : x.phase === 'commit' ? r.checks.length : 0
const dist = (a: Round['targets'][number]) => a.map((v) => v.t + ' ' + percent(v.prob)).join('　')
const goal = [
  '先看单请求如何验收，再用下方的同流量压测检查是否值得开启投机。',
  '故障演练 · 首轮有意让第二个草稿出错。定位拒绝，选择应该保留的主模型 KV 长度。',
  '草稿与业务不匹配。把每个输出的回滚量降到 0.85 个位置以内，同时保持普通解码至少 98% 的吞吐量。允许关闭投机。',
  '高并发下控制用户看到的停顿。保持投机开启，调节草稿数与每轮预算，同时达成吞吐和 P95 字间隔目标。',
]
function controls(u: Experiment) {
  return `<section class="dsPanel btSetup"><div class="dsRow">${levels.map((name, i) => button('sv-slevel:' + i, (u.wins[i - 1] ? '✓ ' : '') + name, u.lesson === i)).join('')}</div>
 <p>${goal[u.lesson]}</p>
 <div class="dsRow">${u.lesson === 1 ? '' : select('sv-s-depth', '草稿上限 K', depths, u.depth, ['0 · 普通解码', '1 · V3', '2 · 扩展', '4 · 扩展'])}
 ${u.lesson ? '' : select('sv-s-sample', '验收策略', [0, 1], u.sample, ['贪心匹配', '概率采样']) + select('sv-s-quality', '草稿匹配度', quality, u.quality, ['高 · 90%', '中 · 65%', '低 · 25%']) + button('sv-sseed', '换一个随机种子')}
 <small>匹配度设定 ${percent(u.quality)} · 种子 ${u.seed} · K = ${u.depth}</small></div>
 <small>公开 V3 只有一层额外 MTP，主模型预测下一词，再多提议一个。K = 2 或 4 是递归调用同一教学模块的扩展实验。匹配度控制模拟误差，实际接受率以验收结果为准。</small></section>`
}
function status(r: Round, x: Moment) {
  if (x.phase === 'prefill')
    return `主模型处理了 ${r.before} 个输入位置，返回「${r.pending}」。它已发给用户，下次前向才写入 KV。`
  if (x.phase === 'draft') return `已提议 ${x.count} 个候选。草稿依次依赖前一个 token，尚未返回给用户。`
  if (x.phase === 'verify')
    return `一次前向同时计算 ${r.inputs.length} 个位置的分布。每列只读取左边和当前位置，验收必须从左往右。`
  if (x.phase === 'check') {
    const a = r.checks[x.count - 1]
    return a.ok
      ? '接受「' + a.emitted + '」。先保留这个前缀，等本轮验收结束后提交。'
      : `第 ${x.count} 个草稿被拒绝。改用「${a.emitted}」，后续 ${r.draft.length - x.count} 个草稿随错误前缀失效。`
  }
  return `接受 ${r.accepted} 个草稿，${r.peak > r.keep ? '回滚 ' + (r.peak - r.keep) + ' 个临时 KV 位置。' : '没有需要撤销的 KV。'}${r.extra ? (r.accepted === r.draft.length ? (r.draft.length ? '额外输出' : '普通输出') : '纠正输出') + '「' + r.extra + '」。' : ''}${r.ended ? '遇到 EOS，生成结束。' : '最后一个输出将在下一轮写入 KV。'}`
}
function replay(u: Experiment, t: Trace, playing: boolean, locked: boolean) {
  const x = t.moments[u.step],
    r = t.rounds[x.round]
  const end = u.step === t.moments.length - 1
  const reject = t.moments.some(
    (y, i) => i > u.step && y.phase === 'check' && !t.rounds[y.round].checks[y.count - 1].ok,
  )
  const output = x.phase === 'commit' ? r.out : r.prefix
  return `<section class="dsPanel">
 <div class="vLine"><h2>第 ${x.round + 1} 轮 · ${titles[x.phase]}</h2>
 <div class="dsRow">${button('sv-sback', '上一步', false, !u.step) + button('sv-step', '下一步', false, end || locked) + button('sv-play', playing ? '暂停' : end ? '重新播放' : '自动播放', true, locked) + button('sv-sreject', '定位拒绝', false, !reject || locked) + button('sv-send', '执行到底', false, end || locked)}</div></div>
 <div class="svTimeline">${t.moments.map((a, i) => button('sv-sjump:' + i, a.phase === 'prefill' ? '首字' : a.phase === 'draft' ? '草' + a.count : a.phase === 'verify' ? '并验' : a.phase === 'check' ? '验' + a.count : '提交', i === u.step)).join('')}</div>
 <p>请求　${escape(t.text)}</p><div class="svStream"><small>已提交</small><strong>${output}</strong><span>主模型 Decode 前向 ${x.round + Number(x.phase !== 'prefill' && x.phase !== 'draft')} 次</span></div>
 <p>${status(r, x)}</p>
 ${end ? `<small>结束前共提议 ${t.rounds.reduce((s, a) => s + a.draft.length, 0)} 个，接受 ${t.rounds.reduce((s, a) => s + a.accepted, 0)} 个。本次用 ${t.rounds.length} 次主模型 Decode 前向生成至 EOS。逐个生成同样长度需要 ${t.out.length} 次，均不计 Prefill。保留最后一轮快照供检查。</small>` : ''}</section>`
}
function evidence(u: Experiment, r: Round, x: Moment, inspect: number) {
  const checked = shown(r, x)
  const visible = x.phase === 'draft' ? x.count : x.phase === 'prefill' ? 0 : r.draft.length
  const verify = x.phase !== 'prefill' && x.phase !== 'draft'
  const failed = checked > 0 && !r.checks[checked - 1].ok
  const columns = verify ? r.targets.length : Math.max(visible, 1)
  const index = inspect >= 0 && inspect < columns ? inspect : Math.max(0, (checked || visible) - 1)
  const proposal = r.draft[index]
  const proof = checked > index ? r.checks[index] : undefined
  const result = r.targets[index]
  const skipped = failed && index >= checked
  const draft = (i: number) => r.draft[i]
  const cells = Array.from({ length: columns }, (_, i) => {
    const check = i < checked ? r.checks[i] : null
    const skip = failed && i >= checked
    const bonus = i >= r.draft.length
    const color = skip ? 'muted' : check ? (check.ok ? 'ok' : 'bad') : ''
    const showTarget = verify && !skip
    return `<button data-v="sv-sinspect:${i}" class="${color} ${index === i ? 'focus' : ''}">
   <small>${i + 1}</small><b>${i < visible ? draft(i).token : verify && bonus ? '＋' : '·'}</b>
   <span>${showTarget ? r.targets[i][0].t : '—'}</span>
   <small>${skip ? '作废' : check ? (check.ok ? '接受' : '拒绝') : verify ? (bonus ? '另取' : '待验') : '草拟'}</small></button>`
  }).join('')
  const body =
    x.phase === 'prefill' || (!visible && !verify)
      ? '<p>点击「下一步」观察首个候选如何产生。</p>'
      : skipped
        ? '<p>这个位置以错误的草稿为条件，即使算出了分布也不能沿用。</p>'
        : `
 ${proposal ? `<p>输入「${proposal.prior}」 · 前序隐藏值 ${proposal.h.toFixed(3)} · 嵌入 ${proposal.embedding.toFixed(3)} → MTP 状态 ${proposal.state.toFixed(3)}</p><p>草稿 q　${dist(proposal.q)}</p>` : ''}
 ${verify ? `<p>主模型 p　${dist(result)}</p>` : ''}
 ${proof && proposal ? (u.sample ? `<p>接受概率 min(1, ${probability(result, proposal.token).toFixed(3)} / ${probability(proposal.q, proposal.token).toFixed(3)}) = ${percent(proof.ratio)}<br>随机数 ${proof.u.toFixed(3)}　${proof.ok ? '接受' : '拒绝，按剩余分布补采'}${proof.residual.length ? '　' + dist(proof.residual) : ''}</p>` : `<p>贪心比较　草稿「${proposal.token}」 ${proof.ok ? '＝' : '≠'} 主模型首选「${result[0].t}」</p>`) : ''}`
  return `<section class="dsPanel"><h2>草稿与验证 · 点击列看概率</h2>
 <div class="spColumns" style="--cols:${columns}"><div><small>列号</small><b>草稿</b><span>主模型首选</span><small>决策</small></div>${cells}</div>
 <small>${verify ? '输入块　' + r.inputs.join('　→　') + '　·　共用一次 61 层前向。＋ 是全接受后可用的额外输出位。' : '草稿还没经过主模型验证。'}</small>
 <div class="spNote">${body}</div>
 <details><summary>训练时 MTP 学什么？</summary><p>在位置 i，主干用 hᵢ 预测第 i+1 个 token。训练时把 hᵢ 和真实的第 i+1 个 token 的嵌入分别归一化、拼接投影，经过额外模块和共享输出头，监督目标是第 i+2 个 token。推理时这里使用刚输出的 token。教学模块用标量和扰动近似。</p><p>贪心验收只比较首选。采样模式下，用 p / q 截断到 1 做验收，拒绝后按 max(p − q, 0) 归一化重采。保持目标分布不要求两次随机输出逐字一致。</p></details></section>`
}
function ledger(u: Experiment, r: Round, x: Moment, locked: boolean) {
  const verified = x.phase !== 'prefill' && x.phase !== 'draft',
    commit = x.phase === 'commit'
  const n = commit ? r.keep : verified ? r.peak : r.before
  const start = Math.max(0, Math.floor((r.before - 1) / 8) * 8)
  const prefix = Array.from(u.text).concat(Array.from(r.prefix.slice(0, -1)))
  const values = prefix.concat(verified ? r.inputs : [])
  const cells = values
    .slice(start)
    .map((t, k) => {
      const i = k + start,
        removed = commit && i >= r.keep
      return `<div class="${removed ? 'bad' : i >= r.before ? (commit ? 'ok' : 'temp') : ''}"><small>${i}</small><b>${escape(t === ' ' ? '␣' : t)}</b><small>B${r.blocks[Math.floor(i / 8)]}</small></div>`
    })
    .join('')
  return `<section class="dsPanel"><h2>主模型 KV · 页长 8</h2>
 <div class="btMetrics spStats">${metric('验证前', r.before) + metric('临时长度', verified ? r.peak : '—') + metric('当前有效', n)}</div>
 <div class="spCells">${cells}</div><small>仅展示尾部。金色是临时写入，绿色为保留，红色为失效。B 表示物理块，位置从 0 开始。</small>
 <p>${verified ? '主模型读入已输出的「' + r.pending + '」和非 EOS 草稿。' : '当前输出「' + r.pending + '」还没有写入 KV。'}${commit ? `本轮失效 ${num((r.peak - r.keep) * kvBytes)} B，${r.freed.length ? '归还 ' + r.freed.map((b) => 'B' + b).join('、') + '。' : '未归还整页。'}` : ''}</p>
 ${locked ? `<div class="spNote"><h3>回滚后应保留多少个位置？</h3><div class="dsRow">${[r.before + r.accepted, r.keep, r.peak].map((v) => button('sv-sanswer:' + v, v + ' 个')).join('')}</div>${u.guess >= 0 ? '<p class="vWarn">再检查上轮已输出的 token，以及被拒绝后的临时位置。</p>' : ''}</div>` : ''}
 ${u.lesson === 1 && u.guess === r.keep && commit && x.round === 0 ? '<p>✓ 回滚正确。纠正 token 还没做前向，不能提前写入。</p>' : ''}
 ${
   verified
     ? `<h3>同一次前向 · 因果掩码</h3><div class="spMask" style="--n:${r.inputs.length}">
 ${r.inputs.map((_, i) => `<b>列 ${i + 1}</b>${r.inputs.map((token, j) => (j <= i ? '<span>' + token + '</span>' : '<i>×</i>')).join('')}`).join('')}
 </div><small>每行对应左侧的一个预测位置。除已有缓存外，主模型只能读取有字的格子，× 表示未来位置。后面的错猜不影响前面的判断。</small>`
     : '<small>验证开始后，这里会展开每个预测位置能读到的输入。</small>'
 }
 </section>`
}
function benchmark(u: Experiment, result?: Comparison) {
  const field = (k: keyof Plan, label: string) => select('sv-s-' + k, label, options[k], u.plan[k])
  const h = `<section class="dsPanel"><div class="vLine"><h2>并发压测 · 相同请求对照</h2>${u.lesson ? '' : button('sv-sload', '沿用多用户压测配置')}</div>
 <div class="dsRow">${!u.lesson ? field('users', '请求数') + field('slots', '并发上限') + field('quota', '每池 KV 配额') : ''}
 ${u.lesson === 2 ? '' : field('budget', '每轮 token 预算') + ''}
 ${button('sv-sbench', '运行四组对照', true)}</div>
 <small>${u.plan.users} 请求 · 上限 ${u.plan.slots} · 预算 ${u.plan.budget} · 页长 ${u.plan.size} · ${u.plan.continuous ? '连续入批' : '固定批次'} · ${u.plan.interval ? u.plan.interval + ' ms 间隔' : '同时到达'} · ${['长短混合', '短问答', '长文集中'][u.plan.mix]}</small>`
  if (!result)
    return (
      h +
      '<p>固定输入和输出长度，比较普通解码与不同草稿长度。这里使用现有调度器与合成匹配率，独立于单条回放。</p></section>'
    )
  const { rows, current: v, base, pass, gap, rate } = result
  const changes = (a: number, b: number) => ((a / b - 1) * 100).toFixed(1) + '%'
  return (
    h +
    `<div class="spScroll"><table><thead><tr>${['方案', '接受 / 提议', '有效 token/s', 'P95 首字', 'P95 字间隔', 'P95 总延迟', '回滚位置', '主模型轮数'].map((k) => '<th>' + k + '</th>').join('')}</tr></thead>
 <tbody>${rows.map((a) => `<tr class="${a === v ? 'picked' : ''}"><td>${a.depth ? 'K = ' + a.depth : '普通'}</td><td>${a.proposed ? percent(a.accepted / a.proposed) : '—'}</td><td>${a.rate.toFixed(1)}</td><td>${a.first.toFixed(1)} ms</td><td>${a.gap.toFixed(1)} ms</td><td>${a.end.toFixed(1)} ms</td><td>${num(a.rolled)}</td><td>${num(a.calls)}</td></tr>`).join('')}</tbody></table></div>
 <p>当前方案相对普通解码　吞吐变化 ${changes(v.rate, base.rate)}　·　P95 总延迟变化 ${changes(v.end, base.end)}。共输出 ${num(v.outputs)} 个 token，拒绝 ${num(v.rejected)} 次，截断 ${num(v.rolled)} 个位置，归还 ${num(v.freed)} 个整页。因预算或 KV 空间缩短草稿 ${num(v.throttled)} 次。</p>
 ${u.lesson >= 2 ? `<div class="spNote"><b>${pass ? '✓ 挑战完成' : '尚未达标'}</b><p>吞吐目标 ≥ ${rate} token/s　·　${u.lesson === 2 ? '每个输出回滚 ≤ 0.85，当前 ' + (v.rolled / v.outputs).toFixed(2) : 'K ≥ 1 且 P95 字间隔 ≤ ' + gap + ' ms'}</p></div>` : ''}
 <small>接受率分母包含首个错误之后作废的草稿。主模型轮数只计 Decode 批次。一次提交多字时，同批内部间隔为零。这里使用模拟负载，非硬件实测。</small></section>`
  )
}
export function specView(
  u: Experiment,
  t: Trace,
  inspect: number,
  playing: boolean,
  report: Comparison | undefined,
  locked: boolean,
) {
  const x = t.moments[u.step],
    r = t.rounds[x.round]
  const traceView =
    replay(u, t, playing, locked) +
    `<div class="vSplit vEqual">${evidence(u, r, x, inspect)}${ledger(u, r, x, locked)}</div>`
  const bench = benchmark(u, report)
  return controls(u) + (u.lesson >= 2 ? bench + traceView : traceView + (u.lesson === 1 ? '' : bench))
}

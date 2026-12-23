import { num, percent } from '../../shared/format.ts'
import type { Job } from '../job.ts'
import type { Config } from '../plan.ts'
import { button, select, stats } from '../setup-view.ts'
import { answers, frequency, policy, retrieval, type Features } from './model.ts'
import {
  blocker,
  checkpoints,
  controls,
  limits,
  resources,
  titles,
  type Post,
  type Settings,
} from './progress.ts'

type Stage = Post['stages'][number]
const field = (s: Stage, key: keyof Settings, label: string, names?: string[]) =>
  select('post-' + key, label, controls[key], s.settings[key], names)
const bar = (v: number) =>
  `<div class="vBar"><i style="width:${Math.max(0, Math.min(100, 100 * v))}%"></i></div>`
function chart(s: Stage, rl: boolean) {
  const a = s.series
  if (!a.length) return '<p class="ptEmpty">执行一次更新，观察第一组数据。</p>'
  const low = rl ? 0 : Math.min(...a.map((p) => p.value)) * 0.99,
    high = rl ? 1 : Math.max(...a.map((p) => p.value)) * 1.01
  const x = (i: number) => 65 + (505 * (a[i].at - 1)) / Math.max(s.step - 1, 1)
  const y = (v: number) => 125 - (108 * (v - low)) / (high - low)
  return `<svg class="ptChart" viewBox="0 0 590 154" role="img" aria-label="${rl ? '组平均奖励' : '损失'}曲线">
${[0, 0.5, 1].map((t) => `<text x="1" y="${21 + 108 * t}">${(high - (high - low) * t).toFixed(3)}</text><path d="M65 ${17 + 108 * t} H573" stroke="#364964" stroke-dasharray="5 5"/>`).join('')}
<polyline fill="none" stroke="#6ce9c8" stroke-width="2.5" points="${a.map((v, i) => x(i) + ',' + y(v.value)).join(' ')}"/>
${a.map((v, i) => `<circle cx="${x(i)}" cy="${y(v.value)}" r="2.7" fill="#8affde"><title>${v.at} · ${v.value.toFixed(5)}</title></circle>`).join('')}
<text x="65" y="149">1</text><text x="572" y="149" text-anchor="end">${num(s.step)} ${rl ? '组' : '步'}</text></svg>`
}
function context(s: Stage, length: number, memory: number, x: Features) {
  const scale = s.settings.scale
  return `<h2>在长文中找回一条信息</h2><p>把识别码「青松 74」放进文档，在末尾提问。距离越远，模型越需要保留早期位置的信息。下方是代理模型选对识别码的概率。</p>
<div class="vFields">${field(s, 'chunks', '激活分块 · 主机卸载')}${field(s, 'scale', 'YaRN 缩放 s', ['1 · 不缩放', '8 · 对照', '40 · 论文'])}</div>
<div class="vLine"><h3>单卡显存估算</h3><b class="${memory > 80 ? 'vWarn' : ''}">${memory.toFixed(1)} / 80 GB</b></div>${bar(memory / 80)}
<small>分块越多，驻留显存越低，搬运数据的时间越长。沿用原集群，每个局部微批按一条序列估算。</small>
<h3>检索距离 · 合成探针</h3>
${[0.25, 0.5, 0.75, 1]
  .map((t) => {
    const p = retrieval(x, s.net, length * t, scale)
    return `<div class="ptMeter"><span>${(length * t) / 1024}K</span>${bar(p)}<b>${percent(p)}</b></div>`
  })
  .join('')}
<details><summary>为什么还需要 YaRN？</summary><p>对解耦共享键的旋转位置分量调整频率，保留高频，降低部分低频。以第 25 对旋转分量为例，频率从 ${frequency(24, 1).toExponential(2)} 变为 ${frequency(24, scale).toExponential(2)}。本演示用频率偏移构造距离惩罚，未运行完整注意力或真实长文测试。</p></details>`
}
function instruction(s: Stage) {
  return `<h2>打包样本与监督标签</h2><p>一条训练序列可以放入多个问答。注意力掩码决定能读哪些位置，损失掩码决定哪些位置参与监督。</p>
<div class="vFields">${field(s, 'mix', '数值正确性样本占比', ['20% · 偏重格式', '50% · 均衡', '80% · 偏重计算'])}${field(s, 'mask', '样本之间的注意力', ['互相可见 · 排错', '隔离 · 块对角'])}</div>
<div class="ptPack"><span>A 问 · 8 × 8</span><b>A 答 · 64</b><span>B 问 · 按格式算 8²</span><b>B 答 · 答案：64</b></div>
<small>灰色提问不算 Loss，绿色回答提供标签。每个方块代表一段文本。</small>
<h3>因果注意力 · 行读取列</h3>
<div class="ptMask"><i></i>${['A 问', 'A 答', 'B 问', 'B 答'].map((v) => '<i>' + v + '</i>').join('')}
${['A 问', 'A 答', 'B 问', 'B 答'].map((v, i) => '<i>' + v + '</i>' + [0, 1, 2, 3].map((j) => (j > i ? '<span>—</span>' : i >= 2 && j < 2 ? (s.settings.mask ? '<span>隔离</span>' : '<b class="leak">泄漏</b>') : '<b>可读</b>')).join('')).join('')}</div>
<p>样本共 150 万条，训练 2 轮。模拟器每步按 1,500 条折算，目标函数用上方两类标签的加权交叉熵。</p>`
}
function reinforcement(s: Stage) {
  const g = s.group
  return `<h2>同题采样 · 8 台机器各有 8 张卡</h2><p>请按「答案：数字」报告总卡数。旧策略对同一问题采样一组回答，用数值与格式分别打分。允许重复采样。</p>
<div class="dsRow">${field(s, 'count', '每组回答数')}${field(s, 'style', '格式奖励权重', ['0%', '20%', '90%'])}${field(s, 'beta', 'KL 系数 β')}</div>
${
  g
    ? `<div class="ptGroup"><b>采样回答</b><b>旧概率</b><b>奖励</b><b>优势 A</b>
${g.ids.map((id, k) => `<span>${answers[id]}</span><span>${percent(g.old[id])}</span><span>${g.rewards[k].toFixed(1)}</span><b class="${g.advantages[k] < 0 ? 'vWarn' : ''}">${g.advantages[k].toFixed(2)}</b>`).join('')}</div>
<p>组均值 ${g.mean.toFixed(3)}，标准差 ${g.std.toFixed(3)}。末次更新触发裁剪 ${g.clipped} 项。${g.std < 1e-9 ? '本组奖励相同，优势全为零。此时仍可能有 KL 梯度和优化器动量。' : '高于组均值的回答获得正优势。'}</p>`
    : '<p class="ptEmpty">先执行一组，看看答对但没按格式输出的样本能得多少分。</p>'
}
<details><summary>GRPO 如何更新参数？</summary><p>A = (奖励 − 组均值) ÷ 组标准差。每组固定旧策略，用新旧概率比计算裁剪目标，区间为 0.8–1.2，再用 KL 约束策略与冻结的 SFT 模型之间的距离。每组更新 4 次。这里将整条回答视作一个动作，直接对四个候选计算 KL。</p></details>`
}

export function compare(job: Job, post: Post, x: Features, done: boolean) {
  const rows = [job.checkpoint, ...post.stages.map((s) => s.net)]
  const last = post.stages.at(-1)!
  const probs = policy(x, last.net)
  const best = probs.indexOf(Math.max(...probs))
  return `<section class="dsPanel"><div class="vLine"><h2>${done ? '最终模型 · 同题评测' : '检查点对照 · 同一组探针'}</h2>${done ? button('pt-export', '导出最终模拟检查点') + button('page:5', '部署推理服务 →', true) : ''}</div>
<p>固定提问「8 台机器，每台 8 张卡，请按指定格式输出总数」。表中展示代理策略概率，正确且合规的目标回答为「答案：64」。</p>
<div class="ptCompare"><b>检查点</b><b>128K 检索</b><b>数值正确</b><b>格式合规</b><b>最可能回答</b>
${rows
  .map((p, i) => {
    const a = policy(x, p)
    const score = i < 2 ? '未开放' : percent(retrieval(x, p, 131072, post.stages[1].settings.scale))
    return `<strong>${i === rows.length - 1 && !done && last.step < limits[i - 1] ? '当前' : checkpoints[i]}</strong><span>${score}</span><span>${percent(a[0] + a[1])}</span><span>${percent(a[0] + a[2])}</span><span>${answers[a.indexOf(Math.max(...a))]}</span>`
  })
  .join('')}</div>
${done ? `<h3>最终策略分布 · 首选「${answers[best]}」</h3>${answers.map((a, i) => `<div class="ptMeter"><span>${a}</span>${bar(probs[i])}<b>${percent(probs[i])}</b></div>`).join('')}` : ''}
${done ? '<p>想知道只奖励正确答案会怎样？点「重做 GRPO」，将格式奖励权重改为 0%，再看「格式合规」一列。两次结果可在训练基地的「实验记录」对照。</p>' : ''}
<small>预训练检查点始终保留。评测仅在四个固定候选和一个检索探针上进行，不能代表真实模型的答题能力。</small></section>`
}

export function postView(c: Config, job: Job, post: Post, x: Features, playing: boolean) {
  const i = post.stages.length - 1,
    s = post.stages[i],
    limit = limits[i]
  const finished = s.step === limit,
    done = finished && i === 3
  const ms = job.rows.at(-1)!.ms
  const r = resources(c, i, s.settings, ms)
  const warning = blocker(c, i, s.settings)
  const last = s.series.at(-1)
  const previous = post.stages[i - 1]?.net ?? job.checkpoint
  const delta = Math.hypot(...s.net.w.map((w, k) => w - previous.w[k]))
  const hours =
    (job.state.seconds + job.overhead + post.stages.reduce((a, b) => a + b.seconds, 0)) / 3600
  return `<section class="dsPanel"><div class="ptRoad">${titles.map((v, k) => `<div class="${k === i ? 'current' : ''} ${k < i || done ? 'won' : ''}"><b>${k < i || (k === i && finished) ? '✓' : '0' + (k + 1)}　${v}</b><small>${num(post.stages[k]?.step ?? 0)} / ${num(limits[k])} ${k === 3 ? '组' : '步'}</small></div>`).join('')}</div>
<div class="vLine"><h2>${done ? '✓ 全流程完成' : checkpoints[i] + ' → ' + checkpoints[i + 1]}　<small>${finished ? '阶段完成' : warning ? '等待调整' : playing ? '训练中' : '可继续'} · ${percent(s.step / limit)}</small></h2>
<div class="dsRow">
${finished ? (done ? ['32K', '128K', 'SFT'].map((name, k) => button('pt-retry:' + k, '重做 ' + name)).join('') : button('pt-next', '继续 · ' + titles[i + 1] + ' →', true)) : button('pt-one', i === 3 ? '采样并更新一组' : '单步更新', false, !!warning || playing) + button('pt-play', playing ? '暂停' : '跑完本阶段', true, !!warning)}
${button('pt-retry', done ? '重做 GRPO' : '从上个检查点重试', false, !s.step || playing)}</div></div>${bar(s.step / limit)}
${warning ? '<p class="vWarn">' + warning + '</p>' : ''}
<small>起点为预训练 Step ${num(job.checkpoint.step)} · 累计模拟 ${hours.toFixed(2)} h · ${num(Math.round(hours * c.nodes * 8))} GPU·h · 当前阶段权重变化 ‖Δw‖₂ = ${delta.toExponential(3)}</small></section>
${done ? compare(job, post, x, true) : ''}
<div class="vSplit vEqual"><section class="dsPanel" id="ptLab">${i < 2 ? context(s, r.length, r.memory, x) : i === 2 ? instruction(s) : reinforcement(s)}</section>
<section class="dsPanel"><h2>${['长距离检索损失', '长距离检索损失', 'SFT · 回答损失', 'GRPO · 组平均奖励'][i]}</h2>
${stats([i === 3 ? '奖励' : 'Loss', last ? last.value.toFixed(5) : '—'], ['学习率', last ? last.lr.toExponential(2) : '—'], [i === 3 ? 'KL / SFT' : '阶段耗时', i === 3 ? (last?.kl.toFixed(4) ?? '—') : (s.seconds / 3600).toFixed(2) + ' h'])}
${chart(s, i === 3)}
${i < 2 ? `<h3>批次是怎样变化的？</h3><p>${num(r.batch)} 条 × ${num(r.length)} token = ${num(r.tokens)} token / 步。序列变长 4 倍时，全局序列数从 1,920 降到 480，两段的每步 token 数保持一致。</p><p>延续上一阶段 AdamW 动量，学习率 7.3 × 10⁻⁶。已计入 ${num(s.step * r.tokens)} token。</p>` : i === 2 ? `<h3>第 ${s.step > 1000 ? 2 : 1} 轮 · 已读 ${num(s.step * 1500)} 条次</h3><p>继承 128K Base 参数，切换到指令目标并重置优化器动量。学习率从 5 × 10⁻⁶ 余弦下降到 1 × 10⁻⁶。</p>` : `<h3>规则奖励的取舍</h3><p>奖励 = ${percent(1 - s.settings.style)} × 数值正确 ＋ ${percent(s.settings.style)} × 格式合规。格式权重过高时，写错数字也可能得到较高奖励。参考策略始终固定为 SFT 终点。</p>`}
<small>首步后设置锁定。可从上个检查点重试。沿用集群与路由偏置，训练目标和时间是教学估算，详细假设见作业手册。</small></section></div>
${done ? '' : compare(job, post, x, false)}`
}

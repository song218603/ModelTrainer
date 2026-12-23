import { num, percent, pad } from '../shared/format.ts'
import { phases } from '../deepseek/dualpipe.ts'
import { button, stats, type Focus } from './setup-view.ts'
import { peak, tokensPerStep, layerRank, type Config } from './plan.ts'
import { phaseName, target, type Frame, type Row } from './engine.ts'
import type { Job } from './job.ts'

function curve(rows: Row[]) {
  const values = rows.map((r) => r.total),
    max = Math.max(...values) + 0.001,
    min = Math.min(...rows.map((r) => r.loss)) - 0.001
  const x = (i: number) => 62 + (i * 510) / Math.max(1, values.length - 1)
  const y = (n: number) => 160 - (142 * (n - min)) / (max - min)
  return `<svg viewBox="0 0 600 193" role="img" aria-label="采样目标随训练进度变化">
${[0, 0.5, 1].map((t) => `<path d="M60 ${18 + 142 * t}H575" stroke="#324966" stroke-dasharray="4 4"/><text x="1" y="${23 + 142 * t}">${(max - (max - min) * t).toFixed(4)}</text>`).join('')}
<polyline points="${rows.map((r, i) => x(i) + ',' + y(r.loss)).join(' ')}" fill="none" stroke="#79afff" stroke-width="2.8"/>
<polyline points="${values.map((v, i) => x(i) + ',' + y(v)).join(' ')}" fill="none" stroke="#54eac3" stroke-width="2.8"/>
${rows.map((r, i) => `<circle cx="${x(i)}" cy="${y(r.total)}" r="3.4" fill="#70f9ce"><title>Step ${r.step} · Loss ${r.total.toFixed(6)}</title></circle>`).join('')}
<text x="60" y="185">首次更新</text><text x="572" y="185" text-anchor="end">第 ${rows.length} 个窗口</text></svg>`
}
export function monitor(c: Config, job: Job, playing: boolean) {
  const { state: s, rows, checkpoint: cp } = job
  const r = rows.at(-1)
  const done = s.seen === target
  const hours = (s.seconds + job.overhead) / 3600
  return `<section class="dsPanel"><div class="vLine"><h2>${done ? '✓ 预训练完成 · 最终检查点已保存' : job.outage ? '节点掉线 · 作业中断' : playing ? '预训练中' : '作业已暂停'}　<small>Step ${num(s.step)} / ${num(Math.ceil(target / tokensPerStep(c)))}</small></h2>
<div class="dsRow">${job.outage ? button('recover', '替换故障节点并恢复') : done ? button('page:4', job.post ? '查看续训进度 →' : '开始长上下文扩展 →', true) + button('edit', '再试一套配置') : button('one', '执行 1 步', false, playing) + button('play', playing ? '暂停' : '快进至 14.8T', true) + button('save', '保存检查点', false, playing || !s.step) + button('fault', '模拟掉卡', false, !s.step)}</div></div>
<div class="vBar"><i style="width:${(s.seen * 100) / target}%"></i></div>
<div class="vLine"><small>${num(s.seen)} / 14.8T token　·　${percent(s.seen / target)}</small><small>检查点 Step ${num(cp.step)}　·　回滚 ${num(job.lost)} 步</small></div>
${job.outage ? `<p class="vWarn">一张卡失联，全组等待。恢复到 Step ${num(cp.step)} 将丢失 ${num(s.step - cp.step)} 步。换机和加载合计 420 秒。</p>` : ''}
${stats(['全局吞吐 · tok/s', r ? num(Math.round((tokensPerStep(c) * 1000) / r.ms)) : '—'], ['单步估算', r ? (r.ms / 1000).toFixed(2) + ' s' : '—'], ['累计机时', num(Math.round(hours * c.nodes * 8)) + ' GPU·h'], ['模拟历时', hours.toFixed(2) + ' h'], ['峰值显存', peak(c).gb.toFixed(1) + ' GB'])}
${done ? `<p>本轮使用 ${num(c.nodes * 8)} 张 ${c.chip}，累计 ${(hours / 24).toFixed(2)} 天，恢复 ${job.failures} 次，检查点与故障额外占用 ${(job.overhead / 3600).toFixed(2)} 小时。最后一个不足整批的窗口按整步计时，仅统计有效 token。</p>` : ''}
<small>「执行 1 步」仅更新一次。快进保留最初 3 步，随后跳到预热结束，按最多 5,000 亿 token 一段估算时间。每段只在 128 个样本上执行一次教学模型更新，每 5 个窗口自动保存检查点。</small></section>
${
  r
    ? `<div class="vSplit vEqual"><section class="dsPanel"><div class="vLine"><h2>Loss · 二分类教学模型</h2><b>${r.total.toFixed(6)}</b></div>
<div class="vCurve">${curve(rows)}</div><small><b style="color:#79afff">蓝线 · 主目标 CE</b>　<b style="color:#54eac3">绿线 · 总 Loss</b>　每点代表一次采样。<br>更新前 CE ${r.loss.toFixed(5)} ＋ ${r.lambda} × MTP ${r.mtp.toFixed(5)}。10T 后辅助权重从 0.3 降至 0.1，绿线会出现阶跃。两条线均为教学计算。</small></section>
<section class="dsPanel"><h2>${phaseName(r.step, job.previous.seen)} · AdamW</h2>
${stats(['学习率', r.lr.toExponential(2)], ['梯度范数', r.norm.toFixed(3)], ['裁剪后', Math.min(1, r.norm).toFixed(3)])}
<p>本窗口计入 ${num(r.step - job.previous.step)} 步。二分类头 w 从 ${job.previous.w[61].toPrecision(5)} 更新到 ${s.w[61].toPrecision(5)}。路由偏置更新速度 γ = ${job.previous.seen < 14.3e12 ? '0.001' : '0'}。</p>
<p>查看下方轨迹，或切到「专家分配」检查本窗口的激活路径。切换时会暂停训练。</p></section></div>`
    : ''
}`
}

export function trace(c: Config, frame: Frame, f: Focus, cursor: number, phase: number) {
  const { pipeline: pipe, parts, sync, update } = frame.timing
  const slot = pipe.events[cursor] ?? pipe.events[0]
  const layer = f.layer
  const load = frame.loads[layer - 3]
  const rank = layerRank(c, layer)
  const index = new Map(pipe.events.map((s, i) => [s, i]))
  const labels = [
    '读取批次',
    'MLA 与稠密层',
    '门控分发',
    '专家合并',
    'CE ＋ MTP',
    '反向传播',
    '梯度同步',
    '参数更新',
  ]
  const detail = [
    `从两个方向各投递 ${c.batches / 2} 个微批。每条序列 ${c.seq} 个 token，全局 ${num(tokensPerStep(c))} 个。Embedding 将 token ID 映射到 7,168 维。`,
    `每层 RMSNorm → MLA → 残差。128 个注意力头，Q 压缩至 1,536，KV 压缩至 512，旋转位置分量 64。L00–02 使用稠密 SwiGLU。教学模型用标量残差近似这些运算。`,
    `L${pad(layer)} · 128 个样本各取 8 个路由专家，1,024 个调用合并为 ${load.copies} 份跨机向量，机内转发 ${load.forwarded} 份。最忙 EP 负载为平均的 ${load.skew.toFixed(2)} 倍。`,
    `L${pad(layer)} · T${pad(f.t)} 的代理激活 ${frame.input[layer][f.t].toFixed(5)} → ${frame.input[layer + 1][f.t].toFixed(5)}。共享输出加上 8 项加权和，经 tanh 后进入残差。正向 P${rank} 每微批 All-to-All 约 ${parts[rank].a2a.toFixed(2)} ms。`,
    `最后一层输出接预测头。对下一个及再下一个标签计算交叉熵。主目标 ＋ ${frame.row.lambda} × 辅助目标 = ${frame.row.total.toFixed(6)}。`,
    `从输出头梯度 ${frame.grad.toFixed(5)} 反向穿过 61 层。X 先回传激活梯度，W 可延后求权重梯度。专家梯度沿分发与合并的反向路径传递。`,
    `累积 ${c.batches} 个微批后，同步两个方向、每端 ${c.dp} 路稠密副本及 ${c.dp / c.ep} 路专家副本。ZeRO-1 分摊优化器状态。估算同步尾部 ${sync.toFixed(1)} ms。`,
    `全局范数裁剪到 1 以内。AdamW 用 β₁=0.9、β₂=0.95、权重衰减 0.1 更新 62 个代理参数，另更新路由偏置。估算参数更新 ${update.toFixed(1)} ms。`,
  ]
  return `<section class="dsPanel"><div class="vLine"><h2>本窗口的代表步 · 计算回放</h2>${button('inspect', '查看 L' + pad(layer) + ' 收发 →')}</div>
<div class="dsRow">${labels.map((v, i) => button('phase:' + i, i + 1 + ' ' + v, i === phase)).join('')}</div><p>${detail[phase]}</p>
<div class="vLine"><h3>DualPipe · ${c.pp} 段 · ${c.batches} 微批</h3><small>排程 ${(pipe.span / 1000).toFixed(2)} s　空闲 ${percent(pipe.idle)}　配对 ${num(pipe.pairCount)} 次</small></div>
<div class="vTimeline">${pipe.lanes.map((lane, p) => `<div><b>P${p}</b><div>${lane.map((s) => `<button data-v="event:${index.get(s)}" title="${s.jobs.map((j) => j.kind + j.id).join('+')}" class="${s === slot ? 'marked' : ''}" style="left:${(100 * s.start) / pipe.span}%;width:${(100 * (s.end - s.start)) / pipe.span}%">${s.jobs.map((j) => `<i class="ds${j.kind}"></i>`).join('')}</button>`).join('')}</div></div>`).join('')}</div>
<div class="dsRow">${button('event:' + Math.max(0, cursor - 1), '上一个')}${button('event:' + Math.min(pipe.events.length - 1, cursor + 1), '下一个')}${button('pair', '首个配对')}<small>P${slot.rank} · ${phases[slot.part]} · ${slot.start.toFixed(1)} – ${slot.end.toFixed(1)} ms</small></div>
<div class="dsRow">${slot.jobs
    .map((j) => {
      const a = parts[j.dir ? c.pp - 1 - slot.rank : slot.rank]
      return button(
        'follow:' + j.dir + ':' + Math.max(3, a.first),
        `${j.kind}${j.dir ? '←' : '→'} 微批 ${j.id} · L${pad(a.first)}–${pad(a.end - 1)}${a.end > 3 ? ' ↗' : ''}`,
        false,
        a.end <= 3,
      )
    })
    .join('')}</div>
<small>绿 F 前向　蓝 B 反向　紫 X 输入梯度　黄 W 权重梯度。上下两色同时执行。点时间块，再点微批跟随对应分段的首个 MoE 层。该层各微批共用本窗口采样。</small></section>`
}

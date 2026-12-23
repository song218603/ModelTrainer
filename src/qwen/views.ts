import { num, pad as fmt } from '../shared/format.ts'
import { placement, device, qwen, type Plan, type Setup, type operations } from './model.ts'

export const ms = (v: number) => v.toFixed(2) + ' ms'

const backward = [
  [
    '从交叉熵到输出头',
    '单个监督位置的 logits 梯度是 softmax(logits) − one_hot(目标词)。屏蔽位置为 0，取平均时再除以有效位置数。输出头按词表分片，各片对隐藏状态的梯度需要相加。',
  ],
  [
    '残差与前馈网络',
    'z = y + g Wdown，故 dy 先得到一份 dz，dg = dz Wdownᵀ。若 g = SiLU(a) ⊙ b，则 db = dg ⊙ SiLU(a)，da = dg ⊙ b ⊙ σ(a) ⊙ [1 + a(1 − σ(a))]。两路投影的输入梯度相加，再通过归一化回传。',
  ],
  [
    '从注意力输出到分数',
    '令 U = AV，dV = Aᵀ dU，dA = dU Vᵀ。对每行做 softmax 反传，dS = A ⊙ (dA − sum(A ⊙ dA))。被掩码的位置没有贡献。',
  ],
  [
    '从分数到 Q、K',
    'S = q kᵀ / √128，dq = dS k / √128，dk = dSᵀ q / √128。同一个 KV 头的梯度要合并 4 个 Q 头的贡献。再对旋转应用逆旋转并经过 Q、K 的 RMSNorm。',
  ],
  [
    '穿过 RMSNorm',
    '设 r = √(mean(x²) + ε)，u = γ ⊙ x / r，a = du ⊙ γ。则 dx = a / r − x × mean(a ⊙ x) / r³。每个 token 的缩放参数梯度贡献是 du ⊙ x / r。',
  ],
  [
    '反向跨卡',
    '列并行的 Q/K/V 分片需要把 dX 部分和相加。层层回传到段首，再把整段输入梯度发回前一段。每个副本在本地累积，最后同步相同分片的梯度。',
  ],
]

export function topology(c: Setup, plan: Plan, rank: number, layer: number) {
  const { ranks, dp, blocked } = plan
  const { tp } = c
  const layerButtons = Array.from({ length: qwen.n }, (_, i) => {
    const p = plan.edge.findIndex((x) => x > i) - 1
    return `<button data-layer="${i}" class="p${p}" aria-pressed="${layer === i}" title="第 ${i} 层 · PP ${p}">${fmt(i)}</button>`
  }).join('')
  const stages = plan.edge
    .slice(1)
    .map((end, i) => {
      const r = ranks[i * tp * dp]
      return `<button class="qStage p${i}" data-rank="${r.rank}"><b>P${i}</b> L${fmt(r.first)} – ${fmt(end - 1)}<small>${r.input ? '含 Embedding ' : ''}${r.output ? '含 Norm + LM Head' : ''}</small></button>`
    })
    .join('')
  const pick =
    '<select aria-label="选择 GPU" id="qRank">' +
    ranks
      .map(
        (g) =>
          `<option ${g.rank === rank ? 'selected' : ''} value="${g.rank}">GPU ${fmt(g.rank)} · ${g.chip}</option>`,
      )
      .join('') +
    '</select>'
  const notice = blocked
    ? '<div class="qWarn">模型状态已超过部分卡的显存，无法启动。增大 TP 或 PP，或使用更大显存的卡。DP 在这里会复制状态。</div>'
    : ''

  return { layerButtons, stages, pick, notice, layer, rank, r: ranks[rank] }
}
type Topology = ReturnType<typeof topology>
export function placementView(
  c: Setup,
  plan: Plan,
  { stages, layerButtons, pick, notice, rank, r, layer }: Topology,
) {
  const { gpus, tp, pp } = c
  const { ranks, dp } = plan

  const groups = (name: string, ids: number[]) =>
    '<div class="qPeers"><span>' +
    name +
    '</span>' +
    ids
      .map(
        (id) =>
          '<button data-rank="' + id + '" aria-pressed="' + (id === rank) + '">' + fmt(id) + '</button>',
      )
      .join('') +
    '</div>'
  const nodes = Array.from({ length: gpus / 8 }, (_, i) => {
    const chips = ranks.slice(8 * i, 8 * i + 8)
    return (
      '<div class="qServer"><div><b>节点 ' +
      fmt(i) +
      '</b><small>' +
      chips[0].chip +
      '</small></div>' +
      chips
        .map(
          (g) =>
            '<button data-rank="' +
            g.rank +
            '" class="p' +
            g.p +
            '" aria-pressed="' +
            (rank === g.rank) +
            '"><b>' +
            fmt(g.rank) +
            '</b><small>P' +
            g.p +
            '</small></button>',
        )
        .join('') +
      '</div>'
    )
  }).join('')
  const row = (k: string, v: string) =>
    '<div class="qBetween"><span>' + k + '</span><b>' + v + '</b></div>'
  const range = (n: number) =>
    n === tp ? String(r.t) : num((n * r.t) / tp) + ' – ' + num((n * (r.t + 1)) / tp - 1)
  return `<div class="qLayout"><div class="qPanel"><div class="qBetween"><h2>36 层怎样分？</h2><small>模型共 ${num(qwen.total)} 个参数</small></div>
      <div class="qStages">${stages}</div><div class="qLayers">${layerButtons}</div>
      <p>点层号追踪计算。每种颜色是一段流水线，每段由 ${dp} 个副本、每副本 ${tp} 张卡承担。</p>
      <div class="qBetween qDivider"><h2>物理布局</h2><small>点选 GPU 查看分片</small></div>${nodes}
      <p>一个副本用 ${tp * pp} 张卡。先按流水线阶段分组，再排数据副本，最后排同层分片。每组 TP 在同一台机器里。</p>
      </div><div class="qPanel"><div class="qBetween"><h2>单卡清单</h2>${pick}</div>
      <div class="qSummary"><b>P${r.p}　L${fmt(r.first)} – L${fmt(r.last)}</b><small>第 ${r.replica + 1} 份副本　·　层内第 ${r.t + 1} / ${tp} 片</small></div>
      ${row('Q 头编号', range(32))}${row('K / V 头编号', range(8))}${row('前馈中间维编号', range(12288))}${r.input || r.output ? row('词表行编号', range(151936)) : ''}
      ${row('本卡持有参数', num(r.elements))}${row('常驻状态 / 显存', r.stateGB.toFixed(2) + ' / ' + r.cap + ' GB')}
      <details><summary>显存与参数怎么算？</summary><p>每层注意力 ${num(qwen.attention)}、前馈 ${num(qwen.mlp)}、归一化 ${num(qwen.norms)} 个参数。输入和输出的权重不共享，各 ${num(qwen.table)} 个。归一化在 TP 卡间复制，其余矩阵均分。按 BF16 参数和梯度各 2 字节、FP32 主权重与两份 Adam 状态各 4 字节，无 ZeRO。未计激活、缓存、参考模型或奖励模型，低于容量也可能 OOM。</p></details>
      ${notice}
      <h3 class="qDivider">通信对象 · 包含本卡</h3>${groups('TP 层内', r.tensor)}${groups('PP 接力', r.pipe)}${groups('DP 同步', r.data)}
      <p>PP 仅与前后相邻阶段直连。TP 和 DP 列出参与者，实际传输次序取决于通信算法。</p>
      <button class="qAction" id="traceQ">追踪第 ${layer} 层计算 →</button></div></div>`
}
export function operationsView(
  rows: ReturnType<typeof operations>,
  op: number,
  { pick, layerButtons, rank, r, layer }: Topology,
) {
  const [title, formula, explain] = rows[op]
  return `<div class="qLayout qTrace"><div class="qPanel"><div class="qBetween"><h2>一条样本的路径</h2>${pick}</div><div class="qLayers">${layerButtons}</div><p>聚焦 L${fmt(layer)}。下列算子 2–9 在每一层重复，首尾操作按当前阶段展示。</p>
     <div class="opList">${rows.map(([t], i) => '<button data-op="' + i + '" aria-pressed="' + (i === op) + '">' + fmt(i + 1) + '　' + t + '</button>').join('')}</div></div>
     <div class="qPanel"><div class="qBetween"><span class="qTag">GPU ${fmt(rank)}　·　P${r.p}　·　L${fmt(layer)}</span><small>${op + 1} / ${rows.length}</small></div>
     <h2 class="qDivider">${title}</h2><code>${formula}</code><p>${explain}</p>
     <div class="qButtons"><button id="qPrev" ${!op ? 'disabled' : ''}>← 上一步</button><button class="qAction" id="qNext">${op === rows.length - 1 ? '去训练监控' : '下一步'} →</button></div>
     ${op === 11 ? '<div class="backward">' + backward.map(([k, v], i) => '<details ' + (!i ? 'open' : '') + '><summary>' + k + '</summary><p>' + v + '</p></details>').join('') + '</div>' : ''}
     ${op === 9 && !r.output ? '<button id="nextStage">跟随激活到 GPU ' + fmt(r.pipe[r.p + 1]) + ' →</button>' : op === 11 && !r.input ? '<button id="prevStage">跟随梯度到 GPU ' + fmt(r.pipe[r.p - 1]) + ' →</button>' : ''}
     <h3 class="qDivider">算一个注意力头</h3><p>只有两个可见位置。拖动第二个分数，观察概率怎样改变输出。这里的分数已完成缩放，V 只取一个分量。</p>
     <label for="scoreQ">第一个分数固定为 0，第二个为 <b id="scoreVal"></b></label><input type="range" id="scoreQ" min="-5" max="5" step=".1" value="1">
     <div id="attBars"><i></i></div><code id="attOutput"></code><small>若第二个位置在未来，因果掩码会把它的权重置零，输出只剩第一个值 2。</small>
     <p>形状省略批次维 1。前向、反向均为算子说明，分数实验只计算上面的标量示例。</p></div></div>`
}
export function hardwareView(c: Setup, plan: Plan, { stages, notice }: Topology) {
  const { ranks, blocked } = plan
  const { tp, pp } = c
  const high = Math.max(...ranks.map((g) => g.time))
  const base = placement({ ...c, cut: 18 })
  const delta = base.ms / plan.ms
  const compare = pp === 2 && c.hardware === 'mix'
  const groups = ranks.filter(
    (g) => g.t === 0 && (g.replica === 0 || g.chip !== ranks[g.rank - tp]?.chip),
  )
  const bars = groups
    .map(
      (g) =>
        '<div class="qSpan"><div class="qBetween"><b>P' +
        g.p +
        '　' +
        g.chip +
        '　' +
        g.layers +
        ' 层</b><span>' +
        ms(g.time) +
        '</span></div><div><i style="width:' +
        (g.compute / high) * 100 +
        '%"></i><em style="width:' +
        (g.tpMs / high) * 100 +
        '%"></em></div><small>计算 ' +
        ms(g.compute) +
        '　TP 通信 ' +
        ms(g.tpMs) +
        '</small></div>',
    )
    .join('')
  return `<div class="qLayout"><div class="qPanel"><div class="qBetween"><h2>混跑挑战</h2><button id="retryQ">重做混跑挑战</button></div><p>用一台 H100 和一台 B200，分配 36 层。试着让估算吞吐比均分提高 15%。保持同机型做 TP，让不同节点通过网络传递激活和梯度。</p>
     ${pp === 2 ? '<label>前一段的层数 <b id="qCutLabel">' + c.cut + '</b>　·　后一段 <b id="qRest">' + (36 - c.cut) + '</b></label><input id="qCut" type="range" min="1" max="35" value="' + c.cut + '" aria-label="前段层数">' : '<p>选择 PP = 2 可移动两段的分界。</p>'}
     <div class="qStages">${stages}</div>${bars}${notice}
     <div class="qNumbers"><div><small>预训练步时</small><b>${blocked ? '—' : (plan.ms / 1000).toFixed(3) + ' s'}</b></div><div><small>千 token/s</small><b>${blocked ? '—' : (plan.rate / 1000).toFixed(1)}</b></div><div><small>DP 尾部</small><b>${ms(plan.tail)}</b></div><div><small>最长的段</small><b>P${plan.bottleneck.p}</b></div></div>
     <div class="qNote">${compare && !blocked ? '相对 18 / 18 分层，吞吐 ' + delta.toFixed(3) + '×。' + (delta >= 1.15 ? '挑战完成！再换一个序列长度试试。' : '观察最长的条形，把它的部分层移到另一段。') : pp === 1 && c.hardware === 'mix' ? '此时两个机型各跑数据副本，梯度同步前快的一方要等慢的一方。' : '点击「重做混跑挑战」回到 16 卡混合配置。'}</div>
     <details><summary>步时如何估算？</summary><p>固定 64 条序列，每个副本按大小 1 分成 ${plan.micro} 个微批。采用先前向后反向的简化流水线。每段按 F 与 B 比 1∶2，单微批总耗时由矩阵计算和 4 次每层 TP 归约组成。每个副本用各段总和加上（微批数 − 1）乘最长段，再加首尾传输。取最慢副本，追加一次最慢 DP 梯度同步。</p><p>矩阵项用每 token 约 6 倍线性层参数量，另加每层 12 × 序列长度² × 4096 的注意力工作量。假设 H100 / B200 有效算力分别 ${device.H100.effective} / ${device.B200.effective} TFLOP/s，机内有效带宽 350 / 650 GB/s，节点间 40 GB/s。未计真实拥塞、内核差异、优化器更新时间和通信重叠。这些是教学假设。</p></details></div>
     <div class="qPanel"><h2>H100 里发生了什么？</h2><div class="qChip"><span>HBM3　存储参数和激活</span><b>↕　L2 缓存　↕</b><div>流式多处理器 SM<strong>寄存器 · 共享内存</strong><strong>Tensor Core　矩阵乘加</strong><strong>CUDA Core　通用运算</strong></div><span>NVLink　↔　同节点 GPU</span></div>
     <p>以 Q 投影为例，矩阵块从显存经缓存进入片上存储，线程束协作执行乘加。RMSNorm 与逐元素运算也会消耗带宽。片内访存和跨卡传输走不同路径。</p>
     <div class="qSpec"><b>每卡</b><b>H100 SXM</b><b>DGX B200</b><span>架构</span><span>Hopper</span><span>Blackwell</span><span>显存</span><span>80 GB</span><span>180 GB</span><span>NVLink</span><span>第四代</span><span>第五代</span></div>
     <p>B200 按 DGX B200 整机 1,440 GB ÷ 8。这里按整台同型服务器混编，跨机通过网络通信。实际部署还需验证驱动、框架、两代内核支持、集合通信与共同精度。实验统一采用 BF16。</p></div></div>`
}

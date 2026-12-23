// Qwen/Qwen3-8B, HF config + Qwen3DecoderLayer. Weight counts are elements.
// No linear biases. Q and K head norms share one vector across heads.
const d = 4096,
  kv = 1024,
  ff = 12288,
  vocab = 151936,
  n = 36
const attention = 2 * d * (d + kv),
  mlp = 3 * d * ff,
  norms = 2 * d + 2 * 128
const block = attention + mlp + norms,
  table = vocab * d
export const qwen = {
  d,
  kv,
  ff,
  vocab,
  n,
  attention,
  mlp,
  norms,
  block,
  table,
  total: 2 * table + n * block + d,
}
export type Chip = 'H100' | 'B200'
export type Setup = {
  gpus: number
  tp: number
  pp: number
  cut: number
  hardware: Chip | 'mix'
  seq: number
}
export const initial: Setup = { gpus: 16, tp: 8, pp: 2, cut: 18, hardware: 'mix', seq: 2048 }
// Capacity in decimal GB. The other fields are assumptions, NOT peak rates.
export const device = {
  H100: { cap: 80, effective: 360, link: 350 },
  B200: { cap: 180, effective: 675, link: 650 },
}
export function placement(c: Setup) {
  const { gpus, tp, pp, hardware, seq } = c
  const dp = gpus / (tp * pp)
  if (
    ![8, 16, 32, 64].includes(gpus) ||
    ![1, 2, 4, 8].includes(tp) ||
    ![1, 2, 4].includes(pp) ||
    !Number.isInteger(dp) ||
    dp < 1 ||
    (hardware === 'mix' && gpus < 16) ||
    !Number.isInteger(c.cut) ||
    c.cut < 1 ||
    c.cut > 35
  )
    throw Error('Invalid topology')
  const edge = pp === 2 ? [0, c.cut, n] : Array.from({ length: pp + 1 }, (_, i) => (i * n) / pp)
  const ranks = Array.from({ length: gpus }, (_, rank) => {
    // Pipeline-major, replica-major, contiguous TP shards on a single host.
    const p = Math.floor(rank / (dp * tp)),
      replica = Math.floor(rank / tp) % dp,
      t = rank % tp
    const first = edge[p],
      last = edge[p + 1] - 1,
      layers = last - first + 1
    const chip: Chip = hardware === 'mix' ? (rank < gpus / 2 ? 'H100' : 'B200') : hardware
    const hw = device[chip]
    const input = first === 0,
      output = last === n - 1
    const replicated = layers * norms + (output ? d : 0)
    const unique = (layers * (attention + mlp) + Number(input) * table + Number(output) * table) / tp
    const elements = unique + replicated
    const stateGB = (elements * 16) / 1e9
    const flops =
      (6 * (layers * (attention + mlp) + (output ? table : 0)) * seq + 12 * layers * d * seq * seq) / tp
    const compute = flops / hw.effective / 1e9
    const tpMs =
      4 * layers * ((((2 * (tp - 1)) / tp) * seq * d * 2) / hw.link / 1e6 + 2 * (tp - 1) * 0.002)
    const group = rank - t
    const stride = dp * tp
    const tensor = Array.from({ length: tp }, (_, i) => group + i)
    const data = Array.from({ length: dp }, (_, i) => p * stride + i * tp + t)
    const pipe = Array.from({ length: pp }, (_, i) => i * stride + replica * tp + t)
    const net = Math.floor(data[0] / 8) === Math.floor(data[dp - 1] / 8) ? hw.link : 40
    const dpMs = (((2 * (dp - 1)) / dp) * elements * 2) / net / 1e6
    return {
      rank,
      p,
      replica,
      t,
      chip,
      first,
      last,
      layers,
      input,
      output,
      elements,
      stateGB,
      cap: hw.cap,
      compute,
      tpMs,
      dpMs,
      time: compute + tpMs,
      tensor,
      data,
      pipe,
    }
  })
  // One sequence per microbatch, global batch 64. A simple fill/drain model:
  // serialize all forward waves then all backward waves, constant F:B split.
  const micro = 64 / dp
  const replicas = Array.from({ length: dp }, (_, i) => {
    const stages = ranks[i * tp].pipe.map((id) => ranks[id])
    const slow = Math.max(...stages.map((s) => s.time))
    const hop = stages.slice(1).reduce((a, r, i) => {
      const net = Math.floor(r.rank / 8) === Math.floor(stages[i].rank / 8) ? device[r.chip].link : 40
      return a + (2 * seq * d * 2) / net / 1e6
    }, 0)
    const span = stages.reduce((a, s) => a + s.time, 0) + (micro - 1) * slow + hop
    return { span, slow }
  })
  const span = Math.max(...replicas.map((r) => r.span)),
    tail = Math.max(...ranks.map((r) => r.dpMs))
  const ms = span + tail
  const blocked = ranks.some((r) => r.stateGB >= r.cap)
  const bottleneck = ranks.reduce((a, b) => (a.time >= b.time ? a : b))
  return { ranks, edge, span, tail, ms, micro, dp, blocked, bottleneck, rate: (64 * seq * 1000) / ms }
}
export type Plan = ReturnType<typeof placement>
export type Rank = Plan['ranks'][number]
export function operations(c: Setup, r: Rank, layer: number) {
  const { seq: s, tp } = c,
    t = s.toLocaleString('en-US'),
    h = 32 / tp,
    k = 8 / tp
  const hidden = '[' + t + ', 4096]',
    heads = '[' + h + ', ' + t + ', 128]'
  const prev = r.pipe[r.p - 1],
    next = r.pipe[r.p + 1]
  const collective = tp > 1 ? 'TP 组对部分和做 All-Reduce。' : '单卡完成，无需 TP 归约。'
  const head = 'L' + layer + ' · '
  const rows = [
    r.input
      ? [
          '词嵌入',
          'lookup(E, ids) → ' + hidden,
          '词表按行切分。每个位置只在持有对应词的卡上查表，其他卡贡献零。' + collective,
        ]
      : [
          '接收激活',
          'GPU ' + prev + ' → ' + r.rank + '　' + hidden,
          '从上一段对应的 TP 编号接收上一段的输出。',
        ],
    [
      head + '输入归一化',
      'u = γ ⊙ x / √(mean(x²) + 10⁻⁶)',
      '沿最后 4096 维做 RMSNorm，控制数值尺度。γ 是可学习的缩放向量。',
    ],
    [
      'Q、K、V 投影',
      'Q ' + heads + '　K/V [' + k + ', ' + t + ', 128]',
      'u 分别右乘 Wq、Wk、Wv。本卡矩阵为 4096 × ' +
        4096 / tp +
        '、4096 × ' +
        1024 / tp +
        '、4096 × ' +
        1024 / tp +
        '。按输出列切，每个 KV 头供 4 个 Q 头共用。',
    ],
    [
      'QK 归一化和位置编码',
      'q = RoPE(RMSNorm(Q))　k = RoPE(RMSNorm(K))',
      '沿每个头的 128 维分别归一化 Q 和 K，再按位置旋转成对分量，θ 基数为 1,000,000。V 不旋转。',
    ],
    [
      '因果注意力',
      'A = softmax(q kᵀ / √128 + mask)　→　A V',
      '每个查询头逻辑上产生 ' +
        t +
        ' × ' +
        t +
        ' 的分数矩阵。未来位置加负无穷，逐行归一化再加权 V。分块实现可以不写出完整矩阵。',
    ],
    [
      '输出投影与残差',
      'y = x + Σᵢ (AV)ᵢ Wₒᵢ　→ ' + hidden,
      'Wₒ 沿输入行切，本卡权重 ' + 4096 / tp + ' × 4096。' + collective + '把结果加回原始输入。',
    ],
    ['第二次 RMSNorm', 'v = RMSNorm(y)　→ ' + hidden, '前馈网络读归一化后的 v，原始 y 留给残差支路。'],
    [
      'SwiGLU 门控',
      'g = SiLU(v Wgate) ⊙ (v Wup)',
      'gate 与 up 投影各自输出 [' +
        t +
        ', ' +
        12288 / tp +
        ']。SiLU(a) = a × sigmoid(a)，与另一支逐元素相乘。',
    ],
    [
      '降维与残差',
      'z = y + Σᵢ gᵢ Wdownᵢ　→ ' + hidden,
      '本卡 Wdown 为 ' + 12288 / tp + ' × 4096。' + collective + '这一层结束。',
    ],
    r.output
      ? [
          '末层归一化与输出头',
          'logits = RMSNorm(z₃₅) Wlm',
          '完成剩余层后，用单独的输出权重得到每卡 [' +
            t +
            ', ' +
            151936 / tp +
            '] 的词表分片。跨卡汇总最大值、指数和与目标词分数，可求全词表对数概率。',
        ]
      : [
          '发送激活',
          'GPU ' + r.rank + ' → ' + next + '　' + hidden,
          '完成本段剩余层后，发送末层输出到下一段。此处每份 BF16 激活为 ' +
            (2 * s * 4096) / 1048576 +
            ' MiB。',
        ],
    r.output
      ? [
          '训练目标',
          'ℓ = −log p(目标 token | 前文)',
          '预训练对有效位置求平均，SFT 可只监督回答。偏好训练会先累加回答的对数概率。具体目标见训练监控。',
        ]
      : [
          '接收上游梯度',
          'GPU ' + next + ' → ' + r.rank + '　∂L / ∂z',
          '最后一段先算训练目标。梯度沿流水线逆向传回，形状和对应前向激活一致。',
        ],
    [
      '反向传播',
      'Y = XW　→　dW = Xᵀ dY，dX = dY Wᵀ',
      '从后往前求导。残差支路的梯度相加。列并行投影的输入梯度要在 TP 组内求和。' +
        (r.input ? '继续更新词嵌入的梯度。' : '将输入梯度传回 GPU ' + prev + '。'),
    ],
    [
      '梯度累积与同步',
      'g = Σᵢ gᵢ / DP',
      '每个副本处理完全部微批，再对相同权重分片的梯度求平均。' +
        (r.data.length === 1
          ? '此配置只有一份模型，不需要 DP 通信。'
          : '本卡同步组为 ' + r.data.join('、') + '。'),
    ],
    [
      'AdamW 更新示意',
      'w ← (1 − ηλ)w − η m̂ / (√v̂ + ε)',
      'm 和 v 跟踪梯度与梯度平方的指数滑动平均，帽号表示偏差修正。更新后清空梯度。这里只展示典型优化器，监控页的小实验用梯度下降，未执行 8B 权重更新。',
    ],
  ]
  return rows
}

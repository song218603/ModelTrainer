export const models = {
  '7B': { size: 7, layers: 32, hidden: 4096 },
  '70B': { size: 70, layers: 80, hidden: 8192 },
  '405B': { size: 405, layers: 126, hidden: 16384 },
}
export interface Strategy {
  gpus: number
  model: keyof typeof models
  seq: number
  global: number
  tp: number
  pp: number
  micro: number
  recompute: boolean
}
export const base: Strategy = {
  gpus: 8192,
  model: '70B',
  seq: 4096,
  global: 2048,
  tp: 8,
  pp: 8,
  micro: 2,
  recompute: false,
}
export type Segment = {
  stage: number
  backward: boolean
  micro: number
  start: number
  end: number
  mathEnd: number
}
export const missions = [
  {
    name: '万卡扩容挑战',
    goal: '把 8,192 张卡扩到 16,384 张。保持全局批次不变，让吞吐量达到原来的 1.60 倍。',
    start: base,
    target: 1.6,
  },
  {
    name: '单卡显存告急',
    goal: '只用 64 张卡训练 70B 模型，把单卡峰值显存压到 80 GB 以内。',
    start: { ...base, gpus: 64, pp: 1, micro: 4 },
    target: 0,
  },
  {
    name: '十万卡冲刺',
    goal: '将 405B 模型扩至 131,072 卡，让吞吐达到 65,536 卡基线的 2.00 倍。',
    start: { ...base, model: '405B' as const, gpus: 65536, global: 16384, pp: 8, recompute: true },
    target: 2,
  },
  {
    name: '自由实验室',
    goal: '自选模型、集群和训练配方，比较不同并行策略的成本和吞吐。',
    start: { ...base, gpus: 16384 },
    target: 0,
  },
]
export const sandbox = missions.length - 1
export const gpuCounts = [64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072]

// Non-interleaved, blocking 1F1B. Build ordered stage queues and walk the
// dependencies once. A microbatch cannot overtake its activation or gradient.
export function schedule(p: number, m: number, f: number, b: number, collective: number, hop: number) {
  const order = Array.from({ length: p }, (_, s) => {
    const warm = Math.min(m, p - s - 1)
    const queue: number[] = []
    for (let i = 0; i < warm; i++) queue.push(i)
    for (let i = warm; i < m; i++) queue.push(i, m + i - warm)
    for (let i = m - warm; i < m; i++) queue.push(m + i)
    return queue
  })
  const finish = order.map(() => new Float64Array(2 * m).fill(-1))
  const lanes: Segment[][] = order.map(() => [])
  const ready = order.map(() => 0)
  let remaining = 2 * p * m
  while (remaining) {
    const last = remaining
    for (let s = 0; s < p; s++) {
      const i = lanes[s].length
      if (i === 2 * m) continue
      const op = order[s][i],
        backward = op >= m
      const peer = backward ? s + 1 : s - 1
      let start = ready[s]
      if (peer >= 0 && peer < p) {
        const end = finish[peer][op]
        if (end === -1) continue
        start = Math.max(start, end + hop)
      }
      const mathEnd = start + (backward ? b : f)
      const end = mathEnd + collective
      lanes[s].push({ stage: s, backward, micro: op % m, start, mathEnd, end })
      finish[s][op] = end
      ready[s] = end
      remaining--
    }
    if (last === remaining) throw Error('Unresolved pipeline dependency')
  }
  return { lanes, span: Math.max(...ready) }
}

// Teaching assumptions, decimal GB, milliseconds. These are deliberately
// editable coefficients, not measured H100 performance.
export function simulate(c: Strategy) {
  const { tp, pp, micro, gpus, model, seq, global, recompute } = c
  const { layers, hidden, size } = models[model]
  const dp = gpus / (tp * pp),
    m = global / (dp * micro)
  const tokens = global * seq
  const partial = { dp, m, tokens }
  if (dp < 1 || !Number.isInteger(dp))
    return { ...partial, error: '并行组放不下。请降低 TP 或 PP，或增加 GPU。' } as const
  if (m < 1 || !Number.isInteger(m))
    return { ...partial, error: '全局批次不够分。请减小微批，或提高 TP、PP，减少数据副本数。' } as const
  const perGpu = size / (tp * pp)
  const weights = perGpu * 4
  const optimizer = (perGpu * 12) / dp
  const message = (micro * seq * hidden * 2) / 1e9
  const activation = (message * (layers / pp) * Math.min(pp, m) * (recompute ? 2 : 12)) / tp
  const reserved = 5
  const memory = weights + optimizer + activation + reserved
  // 2N FLOPs per token forward; 4N backward. Full recompute adds 2N.
  const f = (2 * perGpu * micro * seq) / (360 * (micro === 1 ? 0.88 : 1))
  const b = f * (recompute ? 3 : 2)
  // Two exposed TP reductions per layer per pass, plus a stage boundary transfer.
  const collective =
    ((2 * layers) / pp) *
    (((((2 * (tp - 1)) / tp) * message) / 350) * 1000 + 2 * (tp - 1) * 0.002) *
    0.45
  const hop = (message / tp / 40) * 1000 + 0.006
  const dpTail = (((((2 * (dp - 1)) / dp) * 2 * perGpu) / 40) * 1000 + 2 * (dp - 1) * 0.004) * 0.35
  const { lanes, span } = schedule(pp, m, f, b, collective, hop)
  const math = m * (f + b)
  const wait = Math.max(0, span - math - 2 * m * collective)
  const time = span + dpTail
  const speed = (tokens * 1000) / time
  return {
    ...partial,
    error: null,
    lanes,
    span,
    time,
    speed,
    memory,
    activation,
    weights,
    optimizer,
    reserved,
    dpTail,
    collective,
    math,
    wait,
    hop,
    bubble: wait / span,
    oom: memory > 80,
    gpuHours: (gpus * 1e9) / speed / 3600,
  } as const
}
export type Estimate = Extract<ReturnType<typeof simulate>, { error: null }>
export function solved(index: number, c: Strategy, r: Estimate) {
  if (index === sandbox || r.oom) return false
  const task = missions[index]
  if (index === 1) return c.gpus === 64
  const original = simulate(task.start)
  return (
    c.gpus === task.start.gpus * 2 && original.error === null && r.speed >= task.target * original.speed
  )
}

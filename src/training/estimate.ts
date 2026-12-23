export const models = {
  '1B': { size: 1, layers: 16, hidden: 2048 },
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
export type Segment = {
  stage: number
  backward: boolean
  micro: number
  start: number
  end: number
  mathEnd: number
}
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
  // One host can use the same local links for DP and PP as for TP.
  const bandwidth = gpus <= 8 ? 350 : 40
  const hop = (message / tp / bandwidth) * 1000 + 0.006
  const dpTail =
    (((((2 * (dp - 1)) / dp) * 2 * perGpu) / bandwidth) * 1000 + 2 * (dp - 1) * 0.004) * 0.35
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

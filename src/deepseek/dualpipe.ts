// DualPipe phase order follows DeepSeek's published step algorithm.
// Copyright (c) 2025 DeepSeek, MIT. See public/DualPipe-LICENSE.txt.
// The dependency solver and unit-time resource model are for this simulator.
export type Job = { dir: number; id: number; kind: 'F' | 'B' | 'X' | 'W' }
export type Slot = { rank: number; part: number; jobs: Job[]; start: number; end: number }
export const phases = [
  '预热',
  '双向前向',
  '分离权重梯度',
  '稳态配对',
  '退出稳态',
  '反向收尾',
  '交替补算',
  '清空权重队列',
]
const work = { F: 4, B: 6, X: 4, W: 2 }
function queue(p: number, m: number, rank: number) {
  const distance = Math.min(rank, p - 1 - rank)
  const outer = p / 2 - distance - 1,
    inner = distance + 1
  const side = Number(rank >= p / 2)
  const counter = [
    [0, 0],
    [0, 0],
  ]
  const held: Job[] = []
  const items: Slot[] = []
  function job(kind: Job['kind'], local = 0): Job {
    if (kind === 'W') return held.shift()!
    const dir = side ^ local
    const id = counter[dir][Number(kind !== 'F')]++
    if (kind === 'X') held.push({ kind: 'W', id, dir })
    return { kind, id, dir }
  }
  const emit = (part: number, ...jobs: Job[]) => items.push({ rank, part, jobs, start: 0, end: 0 })
  for (let i = 0; i < 2 * outer; i++) emit(0, job('F'))
  for (let i = 0; i < inner; i++) {
    emit(1, job('F'))
    emit(1, job('F', 1))
  }
  for (let i = 0; i < outer; i++) {
    emit(2, job('X', 1))
    emit(2, job('W'))
    emit(2, job('F', 1))
  }
  for (let i = 0; i < m / 2 - p + inner; i++) {
    if (!i && !outer) {
      emit(3, job('F'))
      emit(3, job('B', 1))
    } else emit(3, job('F'), job('B', 1))
    emit(3, job('F', 1), job('B'))
  }
  for (let i = 0; i < outer; i++) {
    emit(4, job('B', 1))
    emit(4, job('F', 1), job('B'))
  }
  for (let i = 0; i < inner * 2; i++) emit(5, job(i < inner ? 'B' : 'X', 1 - (i % 2)))
  for (let i = 0; i < outer; i++) {
    emit(6, job('W'))
    emit(6, job('X'))
  }
  for (let i = 0; i < inner; i++) emit(7, job('W'))
  return items
}
export function dual(p: number, m: number, overlap = true, duration?: (slot: Slot) => number) {
  if (![2, 4, 8, 16].includes(p) || !Number.isInteger(m) || m % 2 || m < 2 * p || m > 128)
    throw Error('Invalid pipeline size')
  const lanes = Array.from({ length: p }, (_, i) => queue(p, m, i))
  const done = new Map<string, number>()
  const key = (rank: number, job: Job, forward: boolean) => [rank, job.dir, job.id, forward].join('/')
  const cursor = lanes.map(() => 0),
    time = lanes.map(() => 0)
  let remaining = lanes.reduce((a, row) => a + row.length, 0)
  while (remaining) {
    const before = remaining
    for (let rank = 0; rank < p; rank++) {
      const slot = lanes[rank][cursor[rank]]
      if (!slot) continue
      let start = time[rank]
      for (const j of slot.jobs) {
        if (j.kind === 'W') continue
        const forward = j.kind === 'F'
        const dir = j.dir ? -1 : 1
        const previous = rank + (forward ? -dir : dir)
        if (previous >= 0 && previous < p)
          start = Math.max(start, done.get(key(previous, j, forward)) ?? Infinity)
        if (!forward) start = Math.max(start, done.get(key(rank, j, true)) ?? Infinity)
      }
      if (!Number.isFinite(start)) continue
      slot.start = start
      const cost = duration
        ? duration(slot)
        : overlap && slot.jobs.length === 2
          ? 6
          : slot.jobs.reduce((a, j) => a + work[j.kind], 0)
      slot.end = start + cost
      for (const j of slot.jobs) if (j.kind !== 'W') done.set(key(rank, j, j.kind === 'F'), slot.end)
      time[rank] = slot.end
      cursor[rank]++
      remaining--
    }
    if (remaining === before) throw Error('Blocked dependency')
  }
  const span = Math.max(...time)
  const busy = lanes.flat().reduce((a, s) => a + s.end - s.start, 0)
  const events = lanes.flat().sort((a, b) => a.start - b.start || a.rank - b.rank)
  return {
    lanes,
    events,
    span,
    idle: 1 - busy / (span * p),
    pairCount: events.filter((e) => e.jobs.length > 1).length,
  }
}
// One illustrative ordering. Each item is [compute, communication].
export function detail(s: Slot, overlap: boolean) {
  const fw = [
    ['F · 注意力', ''],
    ['', 'F · 分发'],
    ['F · 专家 MLP', ''],
    ['', 'F · 合并'],
  ]
  const dx = [
    ['', 'B · 分发'],
    ['B · MLP 输入梯度', ''],
    ['', 'B · 合并'],
    ['B · 注意力输入梯度', ''],
  ]
  const dw = [
    ['B · MLP 权重梯度', ''],
    ['B · 注意力权重梯度', ''],
  ]
  if (overlap && s.jobs.length === 2)
    return [...fw.map((a, i) => [a[0] || dx[i][0], a[1] || dx[i][1]]), ...dw]
  return s.jobs.flatMap((j) =>
    j.kind === 'F' ? fw : j.kind === 'W' ? dw : j.kind === 'X' ? dx : [...dx, ...dw],
  )
}

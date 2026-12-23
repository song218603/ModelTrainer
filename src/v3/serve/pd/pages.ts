import type { Run } from './engine.ts'

// Node-local page names are independent. Reserve enough room on D for the
// remaining output too. Use a high-water mark rather than dropping requests.
export function pageMap(run: Run, size: number) {
  const mappings = run.rows.map(() => ({ src: [] as number[], dst: [] as number[] }))
  const pools = new Map<string, { free: number[]; peak: number }>()
  const events = run.rows.flatMap((r) => [
    { time: r.start, node: 'P' + r.p, table: mappings[r.id].src, delta: r.pages },
    { time: r.ack, node: 'P' + r.p, table: mappings[r.id].src, delta: 0 },
    {
      time: r.tx,
      node: 'D' + r.d,
      table: mappings[r.id].dst,
      delta: Math.ceil((r.prompt + r.length - 1) / size),
    },
    { time: r.end, node: 'D' + r.d, table: mappings[r.id].dst, delta: 0 },
  ])
  for (const e of events.sort((x, y) => x.time - y.time || Number(x.delta > 0) - Number(y.delta > 0))) {
    const pool = pools.get(e.node) ?? { free: [], peak: 0 }
    pools.set(e.node, pool)
    if (e.delta === 0) pool.free.push(...e.table)
    else for (let i = 0; i < e.delta; i++) e.table.push(pool.free.pop() ?? pool.peak++)
  }
  return { mappings, pools }
}

// A separate synchronous data-parallel trace. Waiting is derived from the
// last arrival at a barrier, so victims appear slow in the collective.
export function buildIncident(slow: number) {
  const ranks = Array.from({ length: 64 }, (_, i) => {
    const clock = i === slow ? 1100 : 1800
    const compute = Math.round(((394 + ((i * 7) % 13)) * 1800) / clock)
    return { clock, compute }
  })
  const last = Math.max(...ranks.map((x) => x.compute))
  return ranks.map((r) => ({ ...r, waiting: last - r.compute }))
}

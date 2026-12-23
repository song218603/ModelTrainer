export type Parallel = 'DP' | 'TP'
export const stepSeconds = 2
export const stepCount = 14
export const blockMiB = 32
export type Transfer = ReturnType<typeof transfer>

// Keep the same example ring order when switching between lab views.
// DP peers share a local rank. TP peers share a node.
export function transfer(id: number, parallel: Parallel, step: number) {
  const group =
    parallel === 'DP'
      ? [0, 1, 3, 5, 7, 6, 4, 2].map((node) => node * 8 + (id % 8))
      : [0, 1, 2, 3, 7, 6, 5, 4].map((slot) => id - (id % 8) + slot)
  const rank = group.indexOf(id)
  // On each hop, forward the block received in the preceding step.
  // At hop 7 it contains all eight contributions and no longer needs addition.
  const sendBlock = (rank - step + 16) % 8
  return {
    group,
    rank,
    id,
    parallel,
    step,
    previous: group[(rank + 7) % 8],
    next: group[(rank + 1) % 8],
    sendBlock,
    receiveBlock: (sendBlock + 7) % 8,
    reducing: step < 7,
  }
}
export function role(t: Transfer, id: number) {
  if (id === t.id) return 'self'
  if (id === t.previous) return 'receive'
  if (id === t.next) return 'send'
  if (t.group.includes(id)) return 'member'
  return 'outside'
}

// Follow one scalar at a fixed offset in every block. The eight inputs
// are 1..8 in ring order, independent of the global GPU numbers.
export function reductionExample(t: Transfer) {
  const local = t.rank + 1
  const count = t.reducing ? t.step + 1 : 8
  let incoming = 0
  for (let distance = 1; distance <= count; distance++) {
    incoming += ((t.rank - distance + 8) % 8) + 1
  }
  return { local, incoming, result: t.reducing ? incoming + local : incoming, count }
}

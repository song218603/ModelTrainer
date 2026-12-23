export type Parallel = 'DP' | 'TP'
export const stepSeconds = 2
export const stepCount = 14
export const blockMiB = 32
export const tones = { receive: '#54bdff', send: '#ffb458', self: '#dcfff7', member: '#3ac8b2' }
export type Transfer = ReturnType<typeof transfer>

// Traverse the physical rows in a loop to keep logical links legible.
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

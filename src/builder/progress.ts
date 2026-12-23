import { readSaved, save } from '../shared/storage.ts'

const key = 'mt-workshop-1'
export const start = () => ({
  stage: 0,
  slots: 0,
  connected: false,
  model: '' as '' | '1B' | '7B' | '70B',
  micro: 0,
  phase: 0,
  lr: 1,
  done: false,
})

export type Progress = ReturnType<typeof start>
export function read() {
  const v = readSaved(key) as Progress | null
  if (
    v &&
    Number.isInteger(v.slots) &&
    v.slots >= 0 &&
    v.slots <= 255 &&
    [0, 1, 2, 3].includes(v.stage) &&
    ['', '1B', '7B', '70B'].includes(v.model) &&
    [0, 1, 2, 4, 8].includes(v.micro) &&
    [0, 1, 2, 3, 4].includes(v.phase) &&
    [0.1, 1, 16].includes(v.lr) &&
    typeof v.done === 'boolean' &&
    typeof v.connected === 'boolean'
  )
    return v
  return start()
}
export const persist = (state: Progress) => save(key, state)

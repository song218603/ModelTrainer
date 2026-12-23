import { readSaved, save } from '../shared/storage.ts'
import type { Strategy } from '../training/estimate.ts'
import { sandbox, missions, modelNames, gpuCounts, batches, lengths } from './missions.ts'

type Run = { index: number; c: Strategy }

type Progress = { records: Run[]; awards: number[]; diagnosed: boolean }
const key = 'mt-lab-1'
export const persist = (progress: Progress) => save(key, { version: 2, ...progress })
export function readProgress(): Progress {
  const stored = readSaved(key) as (Partial<Progress> & { version?: number }) | null
  const migrate = (n: number) => (stored?.version === 2 ? n : [4, 1, 5, sandbox][n])
  const awards = Array.isArray(stored?.awards)
    ? stored.awards.map(migrate).filter((i) => Number.isInteger(i) && !!missions[i])
    : []
  const records = Array.isArray(stored?.records)
    ? stored.records
        .filter(Boolean)
        .map((r) => ({ ...r, index: migrate(r.index) }))
        .filter(
          (entry: Run) =>
            Number.isInteger(entry.index) &&
            missions[entry.index] &&
            entry.c &&
            modelNames.includes(entry.c.model) &&
            gpuCounts.includes(entry.c.gpus) &&
            [entry.c.tp, entry.c.pp, entry.c.micro].every((x) => [1, 2, 4, 8].includes(x)) &&
            batches.includes(entry.c.global) &&
            lengths.includes(entry.c.seq) &&
            typeof entry.c.recompute === 'boolean',
        )
        .slice(0, 25)
    : []
  return { awards, records, diagnosed: stored?.diagnosed === true }
}

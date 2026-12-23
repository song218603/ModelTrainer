import { initial, simulate, target, type Row, type State } from './engine.ts'
import { type Config, validConfig, issues, peak } from './plan.ts'
import { readSaved, save } from '../shared/storage.ts'
import { type Service, validService } from './serve/engine.ts'
import { validSession } from './serve/batch/missions.ts'
import { validChat } from './serve/chat/missions.ts'
import { validExperts } from './serve/experts/settings.ts'
import { validPD } from './serve/pd/settings.ts'
import { validExperiment } from './serve/spec/settings.ts'
import { type Post, validPost, complete } from './post/progress.ts'

export function createJob() {
  const state = initial()
  return {
    post: undefined as Post | undefined,
    service: undefined as Service | undefined,
    state,
    checkpoint: state,
    checkpointPrevious: state,
    checkpointOne: false,
    rows: [] as Row[],
    previous: state,
    one: false,
    outage: false,
    lost: 0,
    overhead: 0,
    failures: 0,
  }
}
export type Job = ReturnType<typeof createJob>
export function advance(c: Config, job: Job, one: boolean) {
  if (job.outage) throw Error('Restore a checkpoint before running')
  const frame = simulate(c, job.state, one)
  job.previous = job.state
  job.one = one
  job.state = frame.next
  job.rows.push(frame.row)
  if (job.state.round % 5 === 0 || job.state.seen === target) checkpoint(job)
  return frame
}
export function checkpoint(job: Job) {
  job.checkpoint = job.state
  job.checkpointPrevious = job.previous
  job.checkpointOne = job.one
  job.overhead += 60
}
export function recover(job: Job) {
  if (!job.outage) return
  job.lost += job.state.step - job.checkpoint.step
  job.overhead += job.state.seconds - job.checkpoint.seconds + 420
  job.state = job.checkpoint
  job.previous = job.checkpointPrevious
  job.one = job.checkpointOne
  job.rows.length = job.state.round
  job.outage = false
  job.failures++
}
const key = 'mt-v3-run-1'
export function persist(c: Config, job: Job | null) {
  return save(key, { c, job })
}
function valid(s: State) {
  return (
    s &&
    Number.isSafeInteger(s.step) &&
    s.step >= 0 &&
    s.seen >= 0 &&
    s.seen <= target &&
    Number.isInteger(s.round) &&
    [s.w, s.m, s.v].every((a) => a.length === 62 && a.every(Number.isFinite)) &&
    s.bias.length === 58 &&
    s.bias.every((a) => a.length === 256 && a.every(Number.isFinite))
  )
}
export function restore() {
  try {
    const data = readSaved(key) as { c: Config; job: Job | null }
    if (!validConfig(data?.c)) return null
    const j = data.job
    if (
      j &&
      (issues(data.c).length > 0 ||
        peak(data.c).gb > 80 ||
        !valid(j.state) ||
        !valid(j.checkpointPrevious) ||
        !valid(j.previous) ||
        !valid(j.checkpoint) ||
        j.rows.length !== j.state.round ||
        j.checkpoint.step > j.state.step)
    )
      return null
    // Keep a valid pretraining checkpoint even if the optional continuation is unreadable.
    if (j?.post) {
      try {
        if (j.outage || j.state.seen !== target || j.checkpoint.seen !== target || !validPost(j.post))
          j.post = undefined
      } catch {
        j.post = undefined
      }
    }
    if (j?.service && (!j.post || !complete(j.post) || !validService(j.service))) j.service = undefined
    if (
      j?.service?.batch &&
      ((!j.service.online && j.service.batch.open) || !validSession(j.service.batch))
    )
      j.service.batch = undefined
    if (j?.service?.chat) {
      try {
        if (!validChat(j.service.chat) || (!j.service.online && j.service.chat.open))
          j.service.chat = undefined
        else if (j.service.chat.open && j.service.batch) j.service.batch.open = false
      } catch {
        j.service.chat = undefined
      }
    }
    if (j?.service?.spec) {
      const s = j.service
      if (!validExperiment(s.spec!) || (!s.online && s.spec!.open)) s.spec = undefined
      else if (s.spec!.open) {
        if (s.chat) s.chat.open = false
        if (s.batch) s.batch.open = false
      }
    }
    if (j?.service?.pd) {
      const s = j.service
      if (!validPD(s.pd!, s.cluster) || (!s.online && s.pd!.open)) s.pd = undefined
      else if (s.pd!.open) {
        if (s.chat) s.chat.open = false
        if (s.batch) s.batch.open = false
        if (s.spec) s.spec.open = false
      }
    }
    if (j?.service?.experts) {
      const s = j.service
      if (!validExperts(s.experts!, s.cluster) || (!s.online && s.experts!.open)) s.experts = undefined
      else if (s.experts!.open)
        for (const other of [s.spec, s.pd, s.batch, s.chat]) if (other) other.open = false
    }
    return data
  } catch {
    return null
  }
}

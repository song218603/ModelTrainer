const saveSeconds = 60,
  restoreSeconds = 120,
  replaceSeconds = 300,
  detectSeconds = 606

export const retrySeconds = 600
export function planJob(tokens: number, ms: number, gpus: number, interval: number) {
  const steps = Math.ceil(1e12 / tokens)
  const fault = Math.floor(steps * 0.376)
  const saved = Math.floor(fault / interval) * interval
  const hours = (seconds: number) => (seconds * gpus) / 3600
  function snapshot(step: number, from?: number, retries = 0) {
    const redoing = from !== undefined
    const lost = redoing ? fault - from : 0
    const saves = Math.floor(step / interval) + (redoing ? (saved - from) / interval : 0)
    const overhead =
      (step >= fault || redoing ? detectSeconds : 0) +
      saves * saveSeconds +
      retries * retrySeconds +
      (redoing ? replaceSeconds + (from ? restoreSeconds : 0) : 0)
    const elapsed = ((step + lost) * ms) / 1000 + overhead
    return { saves, elapsed, hours: hours(elapsed), lost, extra: hours(overhead + (lost * ms) / 1000) }
  }
  return { steps, fault, saved, snapshot, hours }
}

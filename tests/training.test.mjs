import test from 'node:test'
import assert from 'node:assert/strict'
import { schedule, missions, simulate, solved, base } from '../src/training.ts'
import { planJob } from '../src/job.ts'

test('balanced 1F1B follows the ideal fill and drain formula without transfers', () => {
  for (const p of [1, 2, 4, 8])
    for (const m of [1, 2, 4, 8, 12, 16]) {
      const { span } = schedule(p, m, 2, 4, 1, 0)
      assert.equal(span, (p + m - 1) * 8)
    }
})
test('each operation follows local work and remote data dependencies', () => {
  for (const m of [1, 3, 8, 12]) {
    const { lanes } = schedule(8, m, 2, 5, 1, 0.75)
    lanes.forEach((lane, i) => {
      assert.equal(lane.length, 2 * m)
      const get = (stage, micro, backward) =>
        lanes[stage].find((e) => e.micro === micro && e.backward === backward)
      for (let j = 0; j < m; j++) {
        const f = get(i, j, false),
          b = get(i, j, true)
        assert(b.start >= f.end)
        if (i) assert(f.start >= get(i - 1, j, false).end + 0.75)
        if (i < 7) assert(b.start >= get(i + 1, j, true).end + 0.75)
      }
      lane.forEach((e, k) => {
        if (k) assert(e.start >= lane[k - 1].end)
      })
    })
  }
})
test('fixed-batch scale-out can hurt efficiency, but each challenge is achievable', () => {
  const doubled = simulate({ ...base, gpus: 16384 })
  assert.equal(doubled.m, 4)
  assert(doubled.bubble > simulate(base).bubble)
  assert(doubled.speed / simulate(base).speed < 1.6)
  assert(simulate({ ...base, gpus: 131072 }).error)
  assert(simulate(missions[1].start).oom)
  for (const [index, changes] of [
    { micro: 2 },
    { micro: 2 },
    { pp: 1 },
    { tp: 4 },
    { gpus: 16384, micro: 1 },
    { gpus: 131072, micro: 1, recompute: false },
  ].entries()) {
    const start = missions[index].start
    const before = simulate(start)
    if (!before.error) assert(!solved(index, start, before))
    const c = { ...missions[index].start, ...changes }
    const r = simulate(c)
    assert.equal(r.error, null)
    assert(solved(index, c, r))
    assert(Math.abs(r.time - r.math - r.wait - r.collective * 2 * r.m - r.dpTail) < 1e-7)
    assert(Math.abs(((c.gpus / r.speed) * 1e9) / 3600 - r.gpuHours) < 1e-7)
  }
})
test('checkpoint replay charges saved steps once, lost steps twice and includes downtime', () => {
  const { fault, steps, saved, snapshot } = planJob(1e7, 1000, 3600, 2000)
  assert.equal(fault, 37600)
  assert.equal(saved, 36000)
  const at = snapshot(fault)
  const resume = snapshot(saved, saved)
  assert.equal(resume.elapsed - at.elapsed, 420)
  const completed = snapshot(steps, saved)
  assert.equal(completed.lost, 1600)
  assert.equal(completed.extra, 1600 + 606 + 420 + 50 * 60)
  assert.equal(snapshot(steps, saved, 1).hours - completed.hours, 600)
  assert.equal(snapshot(steps, 0).saves, 68)
  assert(snapshot(steps, 0).elapsed > completed.elapsed)
})
import { buildIncident } from '../src/diagnosis.ts'
test('only the straggler arrives with zero waiting, all ranks synchronize', () => {
  for (let slow = 0; slow < 64; slow++) {
    const ranks = buildIncident(slow)
    assert.deepEqual(
      ranks.filter((r) => r.waiting === 0),
      [ranks[slow]],
    )
    assert(ranks.every((r) => r.compute + r.waiting === ranks[slow].compute))
  }
})
import { miniStep } from '../src/lesson.ts'
test('eight replica gradients average to the per-batch gradient and excessive LR overshoots', () => {
  const r = miniStep(0, 1)
  assert.equal(r.gradient, -0.25)
  assert.equal(r.updated, 0.25)
  assert.equal(r.before.toFixed(3), '0.693')
  assert.equal(r.after.toFixed(3), '0.638')
  assert.equal(miniStep(0, 16).after.toFixed(3), '1.018')
  for (const model of ['1B', '7B', '70B']) {
    const c = { ...base, tp: 1, pp: 1, micro: 4, model, gpus: 8, global: 32, seq: 2048 }
    assert.equal(simulate(c).oom, model === '70B')
    assert(simulate({ ...c, micro: 8 }).error)
  }
})

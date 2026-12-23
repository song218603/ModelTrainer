import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initial, placement, qwen, operations } from '../src/qwen.ts'
import { defaults, train, initialState, modes, rewardModel } from '../src/alignment.ts'

test('Qwen3 shapes and unique weights agree with the untied 36-layer config', () => {
  assert.equal(qwen.total, 8190735360)
  assert.equal(qwen.block, 192946432)
  for (const gpus of [8, 16, 32, 64])
    for (const pp of [1, 2, 4])
      for (const tp of [1, 2, 4, 8]) {
        if (gpus < pp * tp) continue
        const c = { ...initial, gpus, tp, pp, hardware: gpus === 8 ? 'H100' : 'mix', cut: 14 }
        const plan = placement(c)
        const replica = plan.ranks.filter((r) => r.replica === 0)
        const replicated = 36 * qwen.norms + 4096
        assert.equal(replica.reduce((s, r) => s + r.elements, 0) - (tp - 1) * replicated, qwen.total)
        assert.equal(plan.dp * plan.micro, 64)
        for (const r of plan.ranks) {
          assert.equal(new Set(r.tensor.map((i) => Math.floor(i / 8))).size, 1)
          assert(r.data.every((i) => plan.ranks[i].p === r.p && plan.ranks[i].t === r.t))
          assert.deepEqual(
            r.pipe.flatMap((i) =>
              Array.from({ length: plan.ranks[i].layers }, (_, j) => plan.ranks[i].first + j),
            ),
            Array.from({ length: 36 }, (_, i) => i),
          )
          assert(!JSON.stringify(operations(c, r, r.last)).includes('undefined'))
        }
      }
})
test('mixed-node cut changes stage costs, with smaller throughput when split equally', () => {
  const base = placement(initial)
  const split = placement({ ...initial, cut: 14 })
  assert(split.ms * 1.15 < base.ms)
  assert.equal(split.ranks[8].first, 14)
  assert.equal(split.ranks[0].last, 13)
  assert(placement({ ...initial, tp: 1, pp: 1 }).blocked)
  assert.throws(() => placement({ ...initial, gpus: 8 }))
})
test('CE, SFT and DPO match central difference gradients, only pretraining uses prefix labels', () => {
  for (const mode of modes.slice(0, 3)) {
    const run = (w) => train(mode, { ...initialState(), w }, defaults).row
    const eps = 1e-5
    const g = (run(0.4 + eps).loss - run(0.4 - eps).loss) / (2 * eps)
    assert(Math.abs(g - run(0.4).grad) < 1e-8)
    assert.equal(run(0.4).contextGrad === 0, mode !== '预训练')
  }
})
test('preference reversal changes direction for both DPO and PPO', () => {
  for (const mode of ['DPO', 'RLHF'])
    for (const preferA of [true, false]) {
      const { row, next } = train(mode, initialState(), { ...defaults, preferA })
      assert.equal(rewardModel(preferA) > 0, preferA)
      assert.equal(next.w > 0, preferA)
      assert.equal(row.kl, 0)
    }
})
test('all modes and learning rates stay finite over complete runs and keep a frozen reference', () => {
  for (const mode of modes)
    for (const lr of [0.05, 0.2, 0.5, 1, 4])
      for (const preferA of [true, false]) {
        let state = initialState({ prefix: 0, w: 1.5 })
        for (let n = 0; n < 200; n++) {
          const { next, row } = train(mode, state, { ...defaults, lr, preferA, kl: 2, beta: 2 })
          assert(Object.values(row).every(Number.isFinite))
          assert(row.kl >= -1e-9)
          assert.equal(next.ref, 1.5)
          state = next
        }
      }
})

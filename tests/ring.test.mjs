import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stepCount, transfer, role } from '../src/ring.ts'

for (const parallel of ['DP', 'TP']) {
  test(parallel + ' — validate every peer and block for all GPUs in all steps', () => {
    for (let id = 0; id < 64; id++) {
      for (let step = 0; step < stepCount; step++) {
        const t = transfer(id, parallel, step)
        assert.equal(new Set(t.group).size, 8)
        assert.equal(role(t, id), 'self')
        assert.equal(role(t, t.previous), 'receive')
        assert.equal(role(t, t.next), 'send')
        for (const peer of t.group) {
          assert.ok(peer >= 0 && peer < 64)
          if (parallel === 'DP') assert.equal(peer % 8, id % 8)
          else assert.equal(peer >> 3, id >> 3)
        }
        const receiver = transfer(t.next, parallel, step)
        assert.equal(receiver.previous, id)
        assert.equal(receiver.receiveBlock, t.sendBlock)
        if (step < stepCount - 1)
          assert.equal(transfer(t.next, parallel, step + 1).sendBlock, t.sendBlock)
      }
    }
  })
  test(parallel + ' — replay actual sums and verify all eight final blocks on every rank', () => {
    // Give each rank a unique bit and each block a unique weight.
    const buffers = Array.from({ length: 64 }, (_, id) =>
      Array.from({ length: 8 }, (_, j) => (j + 1) * 2 ** transfer(id, parallel, 0).rank),
    )
    for (let step = 0; step < stepCount; step++) {
      const outgoing = buffers.map((blocks, id) => {
        const { next, sendBlock, reducing } = transfer(id, parallel, step)
        return { next, block: sendBlock, value: blocks[sendBlock], reducing }
      })
      for (const { next, block, value, reducing } of outgoing) {
        if (reducing) buffers[next][block] += value
        else buffers[next][block] = value
      }
    }
    for (const blocks of buffers)
      assert.deepEqual(
        blocks,
        Array.from({ length: 8 }, (_, j) => (j + 1) * 255),
      )
  })
}

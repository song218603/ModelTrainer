import test from 'node:test'
import assert from 'node:assert/strict'
import { model, place, adjust, traffic, series, experts, tokens, nodeOf } from '../src/moe.ts'
import { dual, detail } from '../src/dual.ts'

test('Top-2 group scoring and top-8 routing use corrected scores, never the output weights', () => {
  for (const layer of [3, 24, 60]) {
    const b = adjust(model(layer), 0.02)
    assert.equal(
      b.hits.reduce((a, x) => a + x, 0),
      1024,
    )
    for (const r of b.routes) {
      assert.equal(r.scores.length, 256)
      const sorted = r.scores.map((s) => s.adjusted)
      const groups = series(8)
        .map((g) => sorted.slice(g * 32, g * 32 + 32).sort((a, b) => b - a))
        .map(([a, b], i) => ({ i, total: a + b }))
        .sort((a, b) => b.total - a.total)
      assert.deepEqual(
        r.groups.map((g) => g.node),
        groups.map((g) => g.i),
      )
      const eligible = new Set(groups.slice(0, 4).map((g) => g.i))
      const top = experts
        .filter((i) => eligible.has(i >> 5))
        .sort((a, b) => sorted[b] - sorted[a])
        .slice(0, 8)
      assert.deepEqual(
        r.picks.map((p) => p.id),
        top,
      )
      const sum = top.reduce((v, e) => v + r.scores[e].raw, 0)
      for (const p of r.picks) assert(Math.abs(p.weight - (2.5 * p.raw) / sum) < 1e-10)
      assert(Math.abs(r.picks.reduce((s, p) => s + p.weight, 0) - 2.5) < 1e-10)
    }
  }
})
test('each expert is hosted once without changing its group, assignment preserves all tasks', () => {
  const b = model()
  for (const layout of ['block', 'stripe', 'balance']) {
    const pl = place(b, layout)
    assert.equal(pl.cards.length, 64)
    assert.equal(new Set(pl.cards.flat()).size, 256)
    for (const [i, card] of pl.cards.entries()) {
      assert.equal(card.length, 4)
      assert(card.every((e) => pl.gpu[e] === i && e >> 5 === nodeOf(i)))
    }
    assert.equal(
      pl.load.reduce((s, n) => s + n),
      1024,
    )
  }
  assert(Math.max(...place(b, 'block').load) > 36)
  assert(Math.max(...place(b, 'stripe').load) <= 36)
  let r = b
  for (let i = 0; i < 10; i++) r = adjust(r, 0.005)
  assert(Math.max(...b.hits) > 12 && Math.max(...r.hits) <= 12)
})
test('hierarchical dispatch conserves token outputs and counts remote node copies once', () => {
  for (const limit of [4, 8]) {
    const b = model(3, limit)
    const pl = place(b, 'stripe')
    const t = traffic(b, pl, true)
    const unmerged = traffic(b, pl, false)
    assert.equal(unmerged.local + unmerged.copies, tokens.length * 8)
    assert.equal(
      t.matrix.flat().reduce((s, x) => s + x),
      t.copies,
    )
    assert.equal(t.combine, 2 * t.dispatch)
    assert(t.copies < unmerged.copies)
    assert.equal(t.copies <= 480, limit === 4)
    for (const [i, r] of b.routes.entries()) {
      const sums = Array(8).fill(0)
      const remote = new Set()
      r.picks.forEach((p, k) => {
        const leg = t.legs[i][k]
        assert.equal(leg.bridge, leg.to * 8 + (r.source % 8))
        assert.equal(leg.dest, pl.gpu[p.id])
        sums[leg.to] += p.weight * p.value
        if (leg.remote) remote.add(leg.to)
      })
      assert(Math.abs(r.shared + sums.reduce((a, v) => a + v) - r.output) < 1e-10)
      assert.equal(remote.size, t.legs[i].filter((l) => l.ib).length)
    }
  }
})
test('DualPipe covers both directions and waits for activation and gradient dependencies', () => {
  for (const p of [2, 4, 8, 16])
    for (const m of new Set([p * 2, p * 2 + 4, p * 3, p * 4]))
      for (const overlap of [true, false]) {
        const result = dual(p, m, overlap)
        const seen = new Map()
        const key = (rank, j, kind) => [rank, j.dir, j.id, kind].join('/')
        for (const row of result.lanes) {
          let end = 0
          const fifo = []
          for (const s of row) {
            assert(s.start >= end)
            assert.equal(detail(s, overlap).length, s.end - s.start)
            end = s.end
            for (const j of s.jobs) {
              assert(j.id < m / 2)
              const names = j.kind === 'B' ? ['X', 'W'] : [j.kind]
              if (j.kind === 'X') fifo.push([j.dir, j.id])
              if (j.kind === 'W') assert.deepEqual(fifo.shift(), [j.dir, j.id])
              for (const kind of names) {
                const id = key(s.rank, j, kind)
                assert(!seen.has(id))
                seen.set(id, s)
              }
            }
          }
          assert(!fifo.length)
        }
        assert.equal(seen.size, 3 * p * m)
        for (const s of result.events)
          for (const j of s.jobs) {
            if (j.kind === 'W') continue
            const f = j.kind === 'F',
              prev = s.rank + (f ? -1 : 1) * (j.dir ? -1 : 1)
            if (!f) assert(seen.get(key(s.rank, j, 'F')).end <= s.start)
            if (prev >= 0 && prev < p) assert(seen.get(key(prev, j, f ? 'F' : 'X')).end <= s.start)
          }
      }
  const a = dual(4, 16, true)
  assert(a.idle < 0.05 && dual(4, 16, false).span / a.span >= 1.25)
  assert.throws(() => dual(4, 6))
})
test('a manual swap moves work between GPUs without changing admission or cross-node bytes', () => {
  const b = model()
  const pl = place(b, 'block')
  const map = pl.gpu.slice()
  ;[map[0], map[5]] = [map[5], map[0]]
  const next = place(b, 'block', map)
  assert.equal(next.load[0], pl.load[0] - b.hits[0] + b.hits[5])
  assert.equal(next.load[1], pl.load[1] + b.hits[0] - b.hits[5])
  assert.equal(traffic(b, pl, true).dispatch, traffic(b, next, true).dispatch)
  ;[map[0], map[35]] = [map[35], map[0]]
  assert.throws(() => place(b, 'block', map))
})

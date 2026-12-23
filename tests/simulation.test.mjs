import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sample, snapshot, nodeName, gpuName, layerColor, colors } from '../src/simulation.ts'

test('every global rank maps to a unique node and local rank', () => {
  const samples = snapshot(0)
  assert.equal(samples.length, 64)
  samples.forEach((s, i) => {
    assert.equal(s.id, i)
    assert.equal(8 * s.node + s.local, i)
    assert.equal(gpuName(s.id), 'GPU ' + String(i).padStart(2, '0'))
    assert.equal(nodeName(s.id), 'Node 0' + (Math.floor(i / 8) + 1))
  })
})

test('live samples and chart history stay within prototype limits', () => {
  for (let t = -60; t < 192; t++) {
    for (const s of snapshot(t)) {
      assert.ok(s.util >= 0 && s.util <= 100)
      assert.ok(s.memory > 0 && s.memory <= 80)
      assert.ok(s.temp > 0 && s.temp <= 100)
      assert.ok(s.power > 0 && s.power <= 700)
      assert.equal(layerColor(s, 0), colors[s.status])
    }
  }
})

test('time jumps produce deterministic data; all three states are present', () => {
  for (const s of snapshot(60)) assert.deepEqual(s, sample(s.id, 60))
  assert.deepEqual([...new Set(snapshot(0).map((s) => s.status))], [0, 1, 2])
  assert.notDeepEqual(snapshot(0), snapshot(18))
})

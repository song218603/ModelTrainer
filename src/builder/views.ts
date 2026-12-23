import { counts, type miniStep } from './lesson.ts'
import type { Progress } from './progress.ts'

const slots = counts.map((_, i) => i)
export function options(key: string, values: (string | number)[], current: string | number) {
  const buttons = values.map(
    (v) => `<button data-${key}="${v}" aria-pressed="${v === current}">${v}</button>`,
  )
  return `<div class="buildOptions">${buttons.join('')}</div>`
}

export function rack(s: Progress, filled: number) {
  const sockets = slots.map((i) => {
    const on = !!(s.slots & (1 << i))
    return `<button data-slot="${i}" aria-label="卡槽 ${i} ${on ? '卸下' : '装入'}" aria-pressed="${on}"><small>0${i}</small><b>${on ? 'GPU' : '+'}</b></button>`
  })
  return `<div class="rack ${s.connected ? 'connected' : ''}">
<div class="rackHead"><i></i> NODE 01 <span>H100　/　80 GB</span></div>
<div class="sockets">${sockets.join('')}</div>
<div class="rail">NVLink　·　${s.connected ? '已连通' : '待连接'}</div></div>
<p>点击卡槽可装入或卸下。合计 ${filled * 80} GB，每张卡仍有自己的 80 GB 上限。</p>`
}

export function batches(micro: number) {
  const rows = slots.map((i) => {
    const samples = Array.from({ length: 4 }, (_, j) => {
      const gap = j && micro && j % micro === 0 ? 10 : 1
      return `<span style="--gap:${gap}px">${i * 4 + j + 1}</span>`
    })
    return `<div><b>GPU 0${i}</b><div>${samples.join('')}</div></div>`
  })
  return `<div class="batches">${rows.join('')}</div>`
}

export function replicas(ex: ReturnType<typeof miniStep>, phase: number) {
  const cells = counts.map((tea, i) => {
    const value =
      phase < 2
        ? `${tea} 茶 ${4 - tea} 水`
        : phase === 2
          ? ex.local[i].toFixed(3)
          : phase === 3
            ? ex.gradient.toFixed(3)
            : 'w ' + ex.updated.toFixed(3)
    return `<div><small>GPU 0${i}</small><b>${value}</b></div>`
  })
  return `<div class="replicas">${cells.join('')}</div>`
}

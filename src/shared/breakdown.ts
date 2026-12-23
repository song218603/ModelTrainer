import { percent } from './format.ts'

export function bars(items: [string, number][], total: number, unit: string) {
  return items
    .map(([label, value]) => {
      const width = percent(Math.min(1, value / total))
      return `<div class="breakdown"><div class="row">${label}<span>${value.toFixed(1)} ${unit}</span></div>
 <div class="meter"><div style="width:${width}"></div></div></div>`
    })
    .join('')
}

type Memory = { weights: number; optimizer: number; activation: number; reserved: number }
export function memoryBars(r: Memory, scale: number, activationLabel: string) {
  return bars(
    [
      ['参数与梯度', r.weights],
      ['优化器与主权重', r.optimizer],
      [activationLabel, r.activation],
      ['运行时预留', r.reserved],
    ],
    scale,
    'GB',
  )
}

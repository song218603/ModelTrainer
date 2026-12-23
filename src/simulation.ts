export const statusNames = ['计算中', '通信中', '等待中'] as const
export const colors = ['#35e3b2', '#50a6ff', '#ffba55']
export const pad = (n: number) => String(n).padStart(2, '0')
export const nodeName = (id: number) => 'Node ' + pad(Math.floor(id / 8) + 1)
export const gpuName = (id: number) => 'GPU ' + pad(id)
export const layers = ['运行状态', 'GPU 利用率', '显存占用', '温度'] as const
export type Sample = ReturnType<typeof sample>
export function sample(id: number, time: number) {
  // Each node represents a TP group. Stagger the illustrative workloads by group.
  const node = Math.floor(id / 8),
    local = id % 8
  const cycle = (Math.floor(time / 6) + node * 2 + 1 + 16) % 16
  const status = cycle < 12 ? 0 : cycle < 15 || local < 4 ? 1 : 2
  const wave = (t: number) =>
    Math.sin(id * 3.6 + t * 0.37) * 0.53 +
    Math.cos(id * 1.3 + t * 0.9) * 0.22 +
    Math.sin(id * 8 + t * 1.79) * 0.25
  const util = Math.round([92, 51, 12][status] + wave(time) * [7, 18, 10][status])
  const memory = +(54 + ((id * 17 + 6) % 18) + 2.7 * wave(time / 5)).toFixed(1)
  const power = Math.round(76 + 5.95 * util + 21 * wave(time / 3))
  const temp = Math.round(49 + (14 * ((id * 7) % 11)) / 10 + util * 0.12 + wave(time / 5) * 3)
  const op =
    status === 0
      ? ['Attention · FWD', 'MLP · FWD', 'MLP · BWD', 'Attention · BWD'][Math.floor(cycle / 3)]
      : status === 1
        ? ['All-Reduce', 'Reduce-Scatter', 'All-Gather'][cycle % 3]
        : 'Barrier'
  return { id, node, local, status, op, util, memory, power, temp }
}
export const snapshot = (time: number) => Array.from({ length: 64 }, (_, id) => sample(id, time))
export function layerColor(s: Sample, layer: number) {
  if (!layer) return colors[s.status]
  const value = [0, s.util / 100, (s.memory - 48) / 32, (s.temp - 45) / 35][layer]
  const hue = layer === 3 ? 53 - 50 * value : 218 - 62 * value
  return 'hsl(' + Math.round(hue) + ', 86%, ' + (32 + value * 29).toFixed(1) + '%)'
}

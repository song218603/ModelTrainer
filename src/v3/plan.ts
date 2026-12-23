import { model, place, series, traffic, type Layout } from '../deepseek/moe.ts'

export const choices = {
  dp: [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536],
  tp: [1, 2, 4, 8],
  pp: [2, 4, 8, 16],
  ep: [8, 16, 32, 64],
  micro: [1, 2, 4],
  batches: [4, 8, 16, 24, 32, 48, 64, 96, 120, 128],
  seq: [1024, 2048, 4096],
  chip: ['H800', 'H100'],
  layout: ['block', 'stripe', 'balance'],
}
export type Config = {
  nodes: number
  linked: boolean
  chip: 'H800' | 'H100'
  dp: number
  tp: number
  pp: number
  ep: number
  micro: number
  batches: number
  seq: number
  overlap: boolean
  layout: Layout
  maps: Record<number, number[]>
}
export const reference = (): Config => ({
  nodes: 256,
  linked: true,
  chip: 'H800',
  dp: 128,
  tp: 1,
  pp: 16,
  ep: 64,
  micro: 1,
  batches: 120,
  seq: 4096,
  overlap: true,
  layout: 'block',
  maps: {},
})
export const empty = (): Config => ({ ...reference(), nodes: 0, linked: false })
export function issues(c: Config) {
  const bad: string[] = []
  if (!c.nodes) bad.push('先装入一台八卡服务器。')
  else if (!c.linked) bad.push('请接通机内 NVLink 和跨机 InfiniBand。')
  const need = c.dp * c.tp * c.pp
  if (need !== 8 * c.nodes)
    bad.push(`DP × TP × PP 需要 ${need} 卡，当前 ${8 * c.nodes} 卡。调整 DP 或节点数。`)
  if (c.dp % c.ep) bad.push('EP 必须整除稠密层 DP，才能组成完整的专家副本。')
  if (c.ep * c.tp > 64)
    bad.push('本模拟器把 8 组专家各放在同一台机器内，需 EP × TP ≤ 64。请减小 TP 或 EP。')
  if (c.batches < 2 * c.pp)
    bad.push(`DualPipe 每端至少注入 ${c.pp} 个微批，请把总微批调到 ${2 * c.pp} 以上。`)
  return bad
}
export const chunks = (c: Config) =>
  series(c.pp).map((p) => {
    const first = Math.floor((p * 61) / c.pp),
      end = Math.floor(((p + 1) * 61) / c.pp)
    return {
      first,
      end,
      moe: Math.max(0, end - Math.max(first, 3)),
      dense: Math.max(0, Math.min(end, 3) - first),
    }
  })
export const layerRank = (c: Config, layer: number) => Math.ceil(((layer + 1) * c.pp) / 61) - 1
export const tokensPerStep = (c: Config) => c.dp * c.batches * c.micro * c.seq
export const expertSize = 3 * 7168 * 2048
const attention = 7168 * 1536 + 1536 * 128 * 192 + 7168 * 576 + 512 * 128 * 256 + 128 * 128 * 7168
// Stage weights per TP shard. Both directions own a physical copy; ZeRO-1 splits optimizer states only.
export function capacity(c: Config) {
  const parts = chunks(c).map(({ first, end, dense, moe }) => {
    const trunk =
      ((end - first) * attention +
        dense * 3 * 7168 * 18432 +
        moe * (expertSize + 7168 * 256) +
        Number(first === 0 || end === 61) * 129280 * 7168) /
      c.tp
    const routed = (moe * expertSize * 256) / c.ep / c.tp
    const params = (trunk + routed) / 1e9
    const states = (12 * (trunk + routed * c.ep)) / (2 * c.dp * 1e9)
    return { params, states }
  })
  return parts.map((a, p) => {
    const b = parts[c.pp - 1 - p]
    const params = a.params + b.params,
      optimizer = a.states + b.states
    const activation = (2 * c.micro * c.seq * 7168 * (Math.ceil(61 / c.pp) + 2) * (c.pp + 1)) / 1e9
    return { p, params, optimizer, activation, gb: 4 * params + optimizer + activation + 6 }
  })
}
export const peak = (c: Config) => capacity(c).reduce((a, b) => (a.gb > b.gb ? a : b))

export function inspect(c: Config, layer: number, bias?: number[], window = 0) {
  const b = model(layer, 4, bias, window)
  const frozen =
    c.maps[layer] ??
    (window && c.layout === 'balance'
      ? place(model(layer), c.layout, undefined, c.ep, c.tp).gpu
      : undefined)
  const pl = place(b, c.layout, frozen, c.ep, c.tp)
  // The drawing follows TP lane zero. The remaining lanes hold identical route IDs.
  for (const [i, r] of b.routes.entries()) r.source = (i % c.ep) * c.tp
  const net = traffic(b, { ...pl, gpu: pl.gpu.map((e) => e * c.tp) }, true)
  return { b, pl, net }
}
export function exchange(c: Config, layer: number, first: number, second: number) {
  const gpu = inspect(c, layer).pl.gpu
  ;[gpu[first], gpu[second]] = [gpu[second], gpu[first]]
  const next = { ...c, maps: { ...c.maps, [layer]: gpu } }
  inspect(next, layer)
  return next
}
export type Sample = ReturnType<typeof inspect>
function validMap(c: Config, map: number[]) {
  if (!Array.isArray(map) || map.length !== 256) return false
  const count = series(c.ep).map(() => 0)
  return map.every(
    (rank, id) =>
      Number.isInteger(rank) &&
      rank >= 0 &&
      rank < c.ep &&
      Math.floor((rank * c.tp) / 8) === Math.floor((Math.floor(id / 32) * c.ep * c.tp) / 64) &&
      ++count[rank] <= 256 / c.ep,
  )
}
export function validConfig(value: unknown): value is Config {
  const c = value as Config
  return (
    !!c &&
    Number.isInteger(c.nodes) &&
    c.nodes >= 0 &&
    c.nodes <= 16384 &&
    typeof c.overlap === 'boolean' &&
    typeof c.linked === 'boolean' &&
    Object.entries(choices).every(([key, values]) =>
      (values as unknown[]).includes(c[key as keyof Config]),
    ) &&
    !!c.maps &&
    Object.entries(c.maps).every(
      ([key, map]) => Number.isInteger(+key) && +key >= 3 && +key <= 60 && validMap(c, map),
    )
  )
}

import { nodeOf, series } from '../../deepseek/moe.ts'
import { num, pad } from '../../shared/format.ts'
import { button, select } from '../setup-view.ts'
import { payload, pool, residents, type Cluster, type Network, type Pool } from './cluster.ts'
import type { Token, Frame } from './engine.ts'

export type Focus = {
  layer: number
  pos: number
  reverse: boolean
  lane: number
  node: number
  rank: number
}
export const initialFocus = (): Focus => ({
  layer: 3,
  pos: 0,
  reverse: false,
  lane: 0,
  node: -1,
  rank: -1,
})
const name = (id: number) => (id < 0 ? '共享' : 'E' + id)
const gpu = (p: Pool, i: number) => 'G' + (p.offset + i)
function wires(net: Network, source: number, p: Pool, focus: Focus) {
  const { reverse, lane } = focus
  const links = net.lanes
    .map((a, i) => {
      const y = 22 + i * 38,
        dest = gpu(p, a.dest)
      const rgb = a.remote ? '#61b4ff' : a.dest === source ? '#d0a2ff' : '#5be2be'
      const path = `M 100 174 C 182 174 190 ${y} 296 ${y}`
      return `<g data-v="sv-lane:${i}" class="svWire" opacity="${lane === i ? 1 : 0.78}">
    <path d="${path}" stroke="${rgb}" stroke-width="${lane === i ? 3 : 1.4}" fill="none"/>
    <circle r="3.6" fill="${rgb}"><animateMotion dur="${1.35 + 0.09 * i}s" repeatCount="indefinite" path="${path}" keyPoints="${reverse ? '1;0' : '0;1'}" keyTimes="0;1" calcMode="linear"/></circle>
    <rect x="296" y="${y - 16}" rx="6" width="237" height="32" stroke="${lane === i ? rgb : '#304660'}" fill="${lane === i ? '#203c53' : '#101e31'}"/>
    <text x="307" y="${y + 5}" fill="${rgb}">${reverse ? '←' : '→'} ${name(a.id)}　${dest}</text>
    <text x="521" y="${y + 5}" text-anchor="end" fill="${rgb}">${a.remote ? 'IB' : a.dest === source ? '本卡' : 'NVLink'}</text></g>`
    })
    .join('')
  return `<svg class="svMap" viewBox="0 0 540 350" aria-label="一个 token 对应的 8 个路由专家和共享专家">${links}
 <rect x="3" y="138" width="97" height="72" rx="10" fill="#13363f" stroke="#52d6ba"/>
 <text x="51" y="167" fill="#9cebdc" text-anchor="middle">${reverse ? '汇聚' : '分发'}</text>
 <text x="51" y="191" fill="#fff" text-anchor="middle">${gpu(p, source)}</text></svg>`
}
function device(net: Network, p: Pool, focus: Focus, source: number) {
  const rank = focus.rank < 0 ? net.lanes[focus.lane].dest : focus.rank
  const node = focus.node < 0 ? nodeOf(rank) : focus.node
  const used = net.lanes.filter((a) => a.dest === rank)
  return `<h3>检查一张 GPU</h3>
 <div class="svDevices">${select(
   'sv-node',
   '节点',
   series(p.ep / 8),
   node,
   series(p.ep / 8).map((n) => 'N' + (n + p.offset / 8)),
 )}
 <div class="svCards">${series(8)
   .map((i) => {
     const id = node * 8 + i
     return button(
       'sv-rank:' + id,
       gpu(p, id) + (net.lanes.some((a) => a.dest === id) ? ' •' : ''),
       rank === id,
     )
   })
   .join('')}</div></div>
 <p>${gpu(p, rank)} · ${source === rank ? '源卡 · ' : ''}${used.length ? '选中 ' + used.map((a) => name(a.id)).join('、') : net.lanes.some((a) => a.via === rank) ? '中转本次激活' : '本次没有专家任务'}<br>本层驻留　${residents(p, rank).join('、')}</p>`
}
export function networkView(c: Cluster, row: Token, focus: Focus, f: Frame) {
  const layer = row.layers[focus.layer]
  const p = pool(c, f.phase === 'decode'),
    src = row.source
  const heading = `<div class="vLine"><h2>位置 ${row.pos} · ${f.phase === 'decode' ? 'Decode' : 'Prefill'} 专家通信</h2>
 ${select(
   'sv-layer',
   '选择层',
   series(61),
   focus.layer,
   series(61).map((l) => 'L' + pad(l) + (l < 3 ? ' · Dense' : ' · MoE')),
 )}</div>`
  if (!layer.net)
    return `<section class="dsPanel">${heading}<p>L00–02 使用稠密 FFN，无跨专家通信。选择 L03–60 查看 Top-8 路由。</p></section>`
  const net = layer.net,
    a = net.lanes[focus.lane]
  const path = [
    src,
    ...(a.via !== src && a.via !== a.dest ? [a.via] : []),
    ...(a.dest === src ? [] : [a.dest]),
  ]
  if (focus.reverse) path.reverse()
  const hops = path
    .map(
      (rank, i) =>
        (i === 0 ? '' : nodeOf(path[i - 1]) === nodeOf(rank) ? ' ─ NVLink → ' : ' ─ IB → ') +
        gpu(p, rank),
    )
    .join('')
  return `<section class="dsPanel">${heading}
 <div class="vSplit vEqual">
 <div><div class="dsRow">${button('sv-dir:0', 'Dispatch · 发出', !focus.reverse) + button('sv-dir:1', 'Combine · 回传', focus.reverse)}</div>
 ${wires(net, src, p, focus)}
 <small>点击右侧任一专家追踪链路。蓝色为跨节点，绿色为机内，紫色为本卡。共享专家始终参与，不占 Top-8 名额。</small></div>
 <div><h3>All-to-All · 单个 token 的路径</h3>
 <p>${p.direct ? '跨机直接点对点收发，含独立的共享专家 GPU。' : '同一目标节点共用一份跨机激活，由目标节点的同号卡经 NVLink 转发。回传先做节点内合并。'}</p>
 <div class="svHop"><b>${name(a.id)}　${hops}</b><p>门控权重 ${a.weight.toFixed(3)} × 输出 ${a.value.toFixed(3)} = ${(a.weight * a.value).toFixed(3)}<br>8 个加权输出 + 共享专家 = ${layer.combined!.toFixed(3)}</p></div>
 <p>本层单向 IB ${net.ib} 份 · NVLink ${net.nv} 份，每份 ${num(payload)} B。<br>对应前向 · ${f.size - f.from} 个 token · 58 层 MoE 双向总计　IB ${num(2 * f.ib * payload)} B　NVLink ${num(2 * f.nv * payload)} B</p>
 ${device(net, p, focus, src)}</div></div></section>`
}

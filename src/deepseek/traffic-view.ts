import { pad } from '../shared/format.ts'
import { nodes, nodeOf, tokens, type Batch, type traffic } from './moe.ts'
import { btn, eName, n3, metric } from './controls.ts'

type Traffic = ReturnType<typeof traffic>
const flowStages = [
  '① 路由',
  '② 跨机分发',
  '③ 机内转发',
  '④ 专家计算',
  '⑤ 机内汇合',
  '⑥ 跨机回传',
  '⑦ 合并',
]
export function flowSVG(b: Batch, net: Traffic, t: number, stage: number, merge: boolean) {
  const r = b.routes[t],
    legs = net.legs[t]
  const order = nodes.slice().sort((a, z) => legs[a].dest - legs[z].dest)
  const mint = '#5ae5bc',
    blue = '#83b4ff',
    orange = '#ffd38b'
  const colors = [mint, blue, orange, '#e399fa', '#8cd5ef', '#fca4bc', '#cecf84', '#97ed96']
  const vals = [...new Set(order.map((i) => legs[i].to))]
  const y = (i: number) => 60 + i * 38
  const groupY = (i: number) => {
    const rows = order.flatMap((j, k) => (legs[j].to === legs[i].to ? [k] : []))
    return y((rows[0] + rows.at(-1)!) / 2)
  }
  const label = (x: number, y: number, str: string, fill = '#b3cbe7') =>
    '<text x="' +
    x +
    '" y="' +
    y +
    '" text-anchor="middle" dominant-baseline="central" fill="' +
    fill +
    '">' +
    str +
    '</text>'
  function box(x: number, y: number, str: string, color: string, w = 84) {
    return (
      '<rect x="' +
      (x - w / 2) +
      '" y="' +
      (y - 14) +
      '" width="' +
      w +
      '" height="28" rx="5" fill="#102439" stroke="' +
      color +
      '"/>' +
      label(x, y, str, color)
    )
  }
  function path(x: number, a: number, z: number, b: number, color: string, highlight: boolean) {
    const line =
      'M' + x + ' ' + a + ' C' + (x + z) / 2 + ' ' + a + ' ' + (x + z) / 2 + ' ' + b + ' ' + z + ' ' + b
    return (
      '<path d="' +
      line +
      '" stroke="' +
      color +
      '" stroke-opacity="' +
      (highlight ? 1 : 0.33) +
      '" stroke-width="' +
      (highlight ? 2.2 : 1.5) +
      '" fill="none"/>' +
      (highlight
        ? '<circle r="4" fill="' +
          color +
          '"><animateMotion dur="1.5s" repeatCount="indefinite" path="' +
          line +
          '"/></circle>'
        : '')
    )
  }
  const back = stage > 3
  let lines = '',
    boxes = ''
  const wire = (x: number, a: number, z: number, b: number, color: string, lit: boolean) =>
    (lines += back ? path(z, b, x, a, color, lit) : path(x, a, z, b, color, lit))
  const byGpu = new Set<number>(),
    byNode = new Set<number>()
  order.forEach((i, k) => {
    const leg = legs[i],
      p = r.picks[i],
      color = colors[vals.indexOf(leg.to)]
    const mid = merge ? groupY(i) : y(k)
    const same = order.flatMap((j, u) => (legs[j].dest === leg.dest ? [u] : []))
    const gy = merge ? y((same[0] + same.at(-1)!) / 2) : y(k)
    if (!merge || !byNode.has(leg.to)) {
      wire(109, 193, 215, mid, color, leg.remote && (stage === 1 || stage === 5))
      boxes += box(
        265,
        mid,
        leg.remote ? 'N' + leg.to + ' · G' + pad(leg.bridge) : '本机 N' + leg.to,
        color,
        100,
      )
      byNode.add(leg.to)
    }
    if (!merge || !byGpu.has(leg.dest)) {
      wire(315, mid, 411, gy, color, leg.bridge !== leg.dest && (stage === 2 || stage === 4))
      boxes += box(453, gy, 'GPU ' + pad(leg.dest), color)
      byGpu.add(leg.dest)
    }
    wire(495, gy, 565, y(k), color, stage === 3)
    boxes +=
      box(605, y(k), eName(p.id), stage === 3 ? '#ffffff' : color, 80) +
      label(704, y(k), n3(p.weight), color)
  })
  return `<svg viewBox="0 0 750 375" role="img" aria-label="选中 token 的八条专家路径"><g font-size="15" font-family="Consolas, monospace">${lines}${boxes}
 ${box(60, 193, 'GPU ' + pad(r.source), mint, 98)}${label(60, 165, 'T' + String(t).padStart(3, '0'), mint)}
 ${label(60, 22, back ? '回到源卡' : '源卡')}${label(265, 22, '节点入口')}${label(453, 22, '专家所在卡')}${label(605, 22, '路由专家')}${label(704, 22, '权重')}
 ${label(158, 352, back ? '← IB' : 'IB →', blue)}${label(362, 352, back ? '← NVLink' : 'NVLink →', mint)}${label(586, 352, back ? '← 加权结果' : '→ 输入向量', orange)}
 </g></svg>`
}
function trafficTable(net: Traffic, stage: number, t: number) {
  const from = nodeOf(t % 64),
    reverse = stage >= 4
  const max = Math.max(1, ...net.matrix.flat())
  const active = net.legs[t].filter((l) => l.ib).map((l) => l.to)
  return (
    '<div class="dsMatrix"><em>源＼目</em>' +
    nodes.map((n) => '<b>N' + n + '</b>').join('') +
    nodes
      .map(
        (i) =>
          '<b>N' +
          i +
          '</b>' +
          nodes
            .map((j) => {
              const a = reverse ? j : i,
                z = reverse ? i : j,
                x = net.matrix[a][z]
              return (
                '<button class="' +
                (a === from && active.includes(z) ? 'used' : '') +
                '" data-ds="cell-' +
                a +
                '-' +
                z +
                '" ' +
                (!x ? 'disabled' : '') +
                ' style="background:rgba(55,204,175,' +
                (0.05 + (x / max) * 0.46) +
                ')">' +
                (i === j ? '·' : x) +
                '</button>'
              )
            })
            .join(''),
      )
      .join('') +
    '</div>'
  )
}
function payload(net: Traffic, b: Batch, t: number, stage: number, merge: boolean) {
  const r = b.routes[t],
    parts = net.legs[t],
    ib = parts.filter((p) => p.ib).length,
    nv = parts.filter((p) => p.link).length
  return [
    '源卡 GPU ' +
      pad(r.source) +
      ' 生成 8 个专家编号和权重。相同颜色属于同一目的节点。共享专家在源端计算。',
    '跨机发送 ' +
      ib +
      ' 份输入，每份 7 KiB。远端先由机内编号 ' +
      (r.source % 8) +
      ' 的 GPU 接收。' +
      (merge ? '同一目的节点只发一次。' : '对照方案为每个远端专家单独发送。'),
    '目标节点通过 NVLink 转发 ' +
      nv +
      ' 份向量。入口卡自己持有的专家直接读取，源节点内的路径也不经过 IB。',
    '每个专家执行 SwiGLU。7,168 维输入分别投影为两条 2,048 维向量，SiLU 门控后逐项相乘，再投影回 7,168 维。',
    '专家结果乘门控权重。沿机内路径返回到入口卡，' +
      (merge ? '在目标节点先累加同一 token 的部分结果。' : '对照方案保留各专家独立结果。'),
    '沿 IB 反向回传 ' + ib + ' 份结果。这里用 BF16，每份 14 KiB。右侧矩阵切换为返回方向。',
    '源卡累加路由分支与共享专家。用一个模拟输出分量验算，' +
      n3(r.output - r.shared) +
      ' + (' +
      n3(r.shared) +
      ') = ' +
      n3(r.output) +
      '。调度优化不会改变这个加权和。',
  ][stage]
}

type ViewOptions = { t: number; stage: number; merge: boolean; cell: number; playing: boolean }
export function trafficView(b: Batch, net: Traffic, { t, stage, merge, cell, playing }: ViewOptions) {
  const active = tokens.filter(
    (i) =>
      nodeOf(b.routes[i].source) === Math.floor(cell / 8) &&
      net.legs[i].some((l) => l.ib && l.to === cell % 8),
  )
  return `<div class="dsGrid"><div class="dsPanel"><div class="dsRow dsSpread"><h2>跨机分发与回传</h2><div class="dsRow">${btn('limit', b.limit === 4 ? '最多 4 个节点' : '不限制节点', b.limit === 4)}${btn('merge', merge ? '同节点合并 · 开' : '逐专家传输', merge)}</div></div>
    <div class="dsRow dsTiny">${flowStages.map((v, i) => btn('step-' + i, v, stage === i)).join('')}</div><div class="dsScroll dsFlow">${flowSVG(b, net, t, stage, merge)}</div>
    <div class="dsRow">${btn('rewind', '回到开头')}${btn('back', '上一步')}${btn('play', playing ? '暂停' : '播放', playing)}${btn('next', '下一步')}</div>
    <p class="dsExplain">${payload(net, b, t, stage, merge)}</p><small>路径按目标 GPU 排序。只有要走的链路才出现光点。实际分发可以流水重叠，这里分步演示。</small></div>
    <div class="dsPanel"><h2>全批流量 · ${stage >= 4 ? '合并返回' : '分发出去'}</h2>
    <div class="dsStats">${metric('IB 分发', net.copies + ' 份')}${metric('NVLink 转发', net.nv + ' 份')}${metric('同机任务', net.local)}</div>
    ${trafficTable(net, stage, t)}
    <p>行发送，列接收。数值是 128 个 token 在节点间传送的向量份数。描边是当前 token 经过的链路。点数字可反查。</p>
    ${cell >= 0 ? '<div class="dsRow dsTiny">' + active.map((i) => btn('token-' + i, 'T' + i, i === t)).join('') + '</div>' : ''}
    <code>分发 FP8　${(net.dispatch / 1048576).toFixed(2)} MiB<br>合并 BF16　${(net.combine / 1048576).toFixed(2)} MiB</code>
    <p>同一路由逐专家发送需 ${1024 - net.local} 份，本方案发送 ${net.copies} 份，节省 ${1024 - net.local - net.copies} 份。</p><p>仅统计跨机载荷。All-to-All 按路由交换不同大小的数据，各对节点传输量可以不同。关闭限组或合并是教学对照。</p></div></div>`
}

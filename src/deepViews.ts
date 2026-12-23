import { nodes, nodeOf, type Batch, type traffic } from './moe'
import { dual, detail, phases, type Job } from './dual'
export const pad = (n: number) => String(n).padStart(2, '0')
export const eName = (n: number) => 'E' + String(n).padStart(3, '0')
export const n3 = (n: number) => n.toFixed(3)
export const btn = (id: string, label: string, on = false) =>
  '<button data-ds="' + id + '" aria-pressed="' + on + '">' + label + '</button>'
export const metric = (label: string, v: string | number) =>
  '<div><small>' + label + '</small><b>' + v + '</b></div>'
export const options = (id: string, label: string, items: (number | string)[], val: number | string) =>
  '<label>' +
  label +
  '<select id="' +
  id +
  '">' +
  items.map((n) => '<option ' + (n === val ? 'selected' : '') + '>' + n + '</option>').join('') +
  '</select></label>'
type Traffic = ReturnType<typeof traffic>
export const flowStages = [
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
export function trafficTable(net: Traffic, stage: number, t: number) {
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
export function payload(net: Traffic, b: Batch, t: number, stage: number, merge: boolean) {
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
export const jobLabel = (j: Job) => j.kind + (j.dir ? '←' : '→') + j.id
export function pipeView(
  p: number,
  m: number,
  overlap: boolean,
  at: number,
  follow: number,
  playing: boolean,
) {
  const plan = dual(p, m, overlap),
    baseline = dual(p, m, false)
  const slot = plan.events[at],
    end = plan.events.length - 1
  const width = Math.max(820, plan.span * 12)
  const timeline = plan.lanes
    .map(
      (lane, i) =>
        '<div class="dsLane"><b>P' +
        i +
        '</b><div style="width:' +
        width +
        'px">' +
        lane
          .map((s) => {
            const active = follow < 0 || s.jobs.some((j) => j.id + (j.dir * m) / 2 === follow)
            return (
              '<button data-ds="slot-' +
              plan.events.indexOf(s) +
              '" title="P' +
              i +
              ' · ' +
              s.jobs.map(jobLabel).join(' + ') +
              '" style="left:' +
              (100 * s.start) / plan.span +
              '%;width:' +
              (100 * (s.end - s.start)) / plan.span +
              '%;opacity:' +
              (active ? 1 : 0.25) +
              '" aria-pressed="' +
              (s === slot) +
              '">' +
              s.jobs
                .map(
                  (j) => '<i class="ds' + j.kind + '">' + (j.kind === 'W' ? 'W' : jobLabel(j)) + '</i>',
                )
                .join('') +
              '</button>'
            )
          })
          .join('') +
        '<em style="left:' +
        (100 * slot.start) / plan.span +
        '%"></em></div></div>',
    )
    .join('')
  const focus = slot.jobs
    .map((j) => {
      const dir = j.dir ? -1 : 1,
        forward = j.kind === 'F',
        step = forward ? dir : -dir
      const prev = slot.rank - step,
        next = slot.rank + step
      const before = prev < 0 || prev >= p ? (forward ? '输入样本' : '末端损失') : 'P' + prev
      const after = next < 0 || next >= p ? (forward ? '计算损失' : '到达输入端') : 'P' + next
      const label = (j.dir ? '反向注入' : '正向注入') + '的微批 ' + j.id
      return (
        '<div class="dsJob"><b>' +
        jobLabel(j) +
        '　' +
        label +
        '</b><p>' +
        (j.kind === 'W'
          ? '从先进先出的队列取出这份微批的权重梯度任务，不再发送输入梯度。'
          : before +
            ' → P' +
            slot.rank +
            ' → ' +
            after +
            '。' +
            (forward
              ? '传递前向激活。'
              : j.kind === 'X'
                ? '先算输入梯度并传回，权重梯度入队。'
                : '回传输入梯度并计算权重梯度。')) +
        '</p>' +
        btn('follow-' + (j.id + (j.dir * m) / 2), '追踪这份微批', follow === j.id + (j.dir * m) / 2) +
        '</div>'
      )
    })
    .join('')
  return `<div class="dsPanel"><div class="dsRow dsSpread"><div class="dsRow">${options('dsPP', '流水线段数', [2, 4, 8, 16], p)}${options(
    'dsMB',
    '总微批',
    [...new Set([p * 2, p * 2 + 4, p * 3, p * 4])].sort((a, b) => a - b),
    m,
  )}${btn('overlap', overlap ? '计算通信重叠 · 开' : '计算通信重叠 · 关', overlap)}</div><div class="dsRow">${btn('firstPair', '定位配对任务')}${btn('unfollow', '显示全部', follow < 0)}</div></div>
 <div class="dsStats">${metric('每端注入', m / 2 + ' 批')}${metric('总时长 · 示意单位', plan.span)}${metric('空闲占比', (plan.idle * 100).toFixed(2) + '%')}${metric('相对串行配对', n3(baseline.span / plan.span) + '×')}</div>
 <p>从 P0 和 P${p - 1} 同时送入样本。箭头标记微批的前向方向，梯度沿反方向返回。点击色块看细节，左右滚动查看全程。</p>
 <div class="dsScroll" id="dsTimeline"><div style="width:${width + 46}px">${timeline}</div></div>
 <div class="dsRow dsLegend"><i class="dsF">F 前向</i><i class="dsB">B 完整反向</i><i class="dsX">X 输入梯度</i><i class="dsW">W 权重梯度</i>灰色空隙为等待 · 上下叠放为配对</div>
 <div class="dsRow">${btn('rewind', '回到开头')}${btn('back', '上一步')}${btn('play', playing ? '暂停' : '播放', playing)}${btn('next', '下一步')}<input type="range" id="dsCursor" min="0" max="${end}" value="${at}" aria-label="调度事件"><small>事件 ${at + 1} / ${end}</small></div></div>
 <div class="dsGrid"><div class="dsPanel"><h2>P${slot.rank}　阶段 ${slot.part + 1} / 8 · ${phases[slot.part]}</h2><p>时间 ${slot.start} – ${slot.end}　·　按开始时间排序，同一时间的事件可以并行。</p>${focus}</div>
 <div class="dsPanel"><h2>这段时间里 GPU 在做什么？</h2><div class="dsUnits"><b>时刻</b><b>计算</b><b>通信</b>${detail(
   slot,
   overlap,
 )
   .map(
     ([a, z], i) =>
       '<span>' +
       (slot.start + i) +
       '</span><span class="' +
       (a ? 'dsMath' : '') +
       '">' +
       (a || '—') +
       '</span><span class="' +
       (z ? 'dsNet' : '') +
       '">' +
       (z || '—') +
       '</span>',
   )
   .join(
     '',
   )}</div><p>同一行表示同时执行。为便于观察，每项设为 1 单位。B 的分发与合并都沿反向传递梯度。未单独计入段间传输延迟。</p></div></div>
 <details class="dsPanel"><summary>排程规则与模拟边界</summary><p>按公开 DualPipe 实现的八段顺序构造每个 PP rank 的队列，两端各处理一半微批。后半的阶段交换两个方向的角色。每个 rank 承担两套反向排列的模型分段，会增加参数存储。微批数为偶数且至少为段数的两倍。</p><p>每项必须等本地前一任务结束、邻段交付激活或梯度。等待区间计为空闲。成对的 F 和 B 用一个完成时刻，打开重叠后把 10 个单位压为 6 个。关闭重叠仍沿用双向调度，配对改为先 F 后 B。这里演示一种资源安排，未复刻 CUDA 内核、实际通信隐藏率或实测吞吐。改变微批总数也改变工作量。</p></details>`
}

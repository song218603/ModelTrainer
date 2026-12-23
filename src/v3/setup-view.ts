import { num, pad } from '../shared/format.ts'
import { series } from '../deepseek/moe.ts'
import { eName, tName, metric } from '../deepseek/controls.ts'
import { flowSVG } from '../deepseek/traffic-view.ts'
import { choices, chunks, layerRank, peak, tokensPerStep, type Config, type Sample } from './plan.ts'

export const button = (action: string, label: string, active = false, disabled = false) =>
  `<button data-v="${action}" class="${active ? 'vOn' : ''}" ${disabled ? 'disabled' : ''}>${label}</button>`
export function select(
  key: string,
  title: string,
  items: readonly (string | number)[],
  value: number | string,
  names?: string[],
) {
  return `<label>${title}<select data-key="${key}">${items.map((v, i) => `<option value="${v}" ${value === v ? 'selected' : ''}>${names?.[i] ?? v}</option>`).join('')}</select></label>`
}
export const stats = (...items: [string, string | number][]) =>
  '<div class="dsStats">' + items.map(([k, v]) => metric(k, v)).join('') + '</div>'
export function clusterView(c: Config, ready: boolean, base: number) {
  const count = Math.min(c.nodes, 256)
  return `<div class="vSplit"><section class="dsPanel">
<h2>组装八卡节点</h2><p>先选 GPU。每台装满 8 张卡，批量扩容后再接通训练网络。</p>
<div class="dsRow">${select('chip', '加速卡 · 80 GB', choices.chip, c.chip)}<label>节点数<input type="number" data-key="nodes" min="0" max="16384" value="${c.nodes}"></label></div>
<div class="dsRow">${[1, 16, 64, 256].map((n) => button('add:' + n, '＋' + n + ' 台')).join('')}${button('clear', '清空')}</div>
<div class="dsRow">${button('link', c.linked ? '✓ 已联网 · 断开' : '连接 NVLink ＋ IB', c.linked, !c.nodes)}</div>
<h3>沿用已有设备</h3>
<div class="dsRow">${button('builder', '首关 8 卡 H100', false, !ready)}${button('campaign', '基地 ' + num(base) + ' 卡 H100', false, base < 8)}</div>
<p>${ready ? '点击首关按钮复制已联网的服务器，再修改节点数进行扩容。' : '在「从零搭建」装满并连接 8 张卡后，即可导入。'}导入基地会带入节点数、TP 和 PP（最低 2），不修改原关卡。</p></section>
<section class="dsPanel"><div class="vLine"><h2>集群拓扑</h2><small>${c.nodes ? '每格代表 1 台 · 最多展示 256 台' : '等待装机'}</small></div>
${stats(['服务器', num(c.nodes)], ['GPU', num(c.nodes * 8)], ['总显存', num(c.nodes * 640) + ' GB'])}
<div class="vRacks ${c.linked ? 'wired' : ''}">${series(256)
    .map(
      (i) =>
        `<i class="${i < count ? 'built' : ''}" title="N${i} · ${i < count ? c.chip : '空位'}"></i>`,
    )
    .join('')}</div>
<div class="vWire"><b>8 × ${c.chip}</b><i></i>NVSwitch<i></i>InfiniBand<i></i><b>${c.linked ? '在线' : '离线'}</b></div>
<p>首次推荐装入 256 台 H800，对照论文的 2,048 卡规模。也可以选择 64 台，在下一步尝试 512 卡配方。</p>
<div class="dsRow">${button('reference', '载入 2,048 卡参考方案')}${button('small', '载入 512 卡练习方案')}</div></section></div>`
}
export function configView(c: Config) {
  const worst = peak(c),
    need = c.dp * c.tp * c.pp
  const option = (key: Exclude<keyof typeof choices, 'layout' | 'chip'>, name: string) =>
    select(key, name, choices[key], c[key])
  return `<div class="vSplit"><section class="dsPanel"><h2>并行策略</h2>
<div class="vFields">${option('dp', 'DP · 稠密数据副本')}${option('tp', 'TP · 张量分片')}${option('pp', 'PP · 流水线段')}${option('ep', 'EP · 专家并行')}</div>
<div class="dsRow">${button('fit', '按卡数计算 DP')}${button('overlap', c.overlap ? 'DualPipe 重叠已开' : '开启计算通信重叠', c.overlap)}</div>
<h3>训练批次</h3><div class="vFields">${option('seq', '序列长度')}${option('micro', '每微批序列数')}${option('batches', '每条流水线总微批')}</div>
<p>两端各注入 ${c.batches / 2} 个微批。DP × 微批数 × 每微批序列数 = ${num(c.dp * c.micro * c.batches)} 条序列，本次全程固定批次。</p></section>
<section class="dsPanel"><h2>资源预检</h2>
${stats(['所需 / 已装 GPU', num(need) + ' / ' + num(8 * c.nodes)], ['每步 token', num(tokensPerStep(c))])}
<p>稠密层使用 ${c.dp} × ${c.tp} × ${c.pp} 卡。每 ${c.ep} 个 DP rank 合作计算 256 个专家，各自持有 ${256 / c.ep} 个专家的 1/${c.tp} 权重。每个方向有 ${c.dp % c.ep ? '不完整的' : c.dp / c.ep + ' 个'}专家副本，EP 不额外乘入总卡数。</p>
<h3>流水线分层 · 正向顺序</h3><div class="vChunks">${chunks(c)
    .map(
      ({ first, end }, i) =>
        `<span class="${i === worst.p ? 'worst' : ''}"><b>P${i}</b>L${pad(first)}–${pad(end - 1)}</span>`,
    )
    .join('')}</div>
<p>DualPipe 在 P${worst.p} 同时驻留正向分段和镜像分段 P${c.pp - 1 - worst.p}。峰值估算 <b>${worst.gb.toFixed(1)} / 80 GB</b>。</p>
<div class="vBar"><i style="width:${Math.min((worst.gb / 80) * 100, 100)}%"></i></div>
<small>权重与梯度 ${(4 * worst.params).toFixed(1)}　ZeRO-1 优化器 ${worst.optimizer.toFixed(1)}　激活 ${worst.activation.toFixed(1)}　预留 6 GB</small></section></div>`
}
export type Focus = {
  layer: number
  t: number
  rank: number
  stage: number
  replica: number
  direction: number
}
export function routeView(c: Config, s: Sample, f: Focus, locked: boolean) {
  const { layer, t, rank, stage, replica, direction } = f
  const { b, pl, net } = s
  const r = b.routes[t],
    logical = layerRank(c, layer),
    p = direction ? c.pp - 1 - logical : logical
  const offset = (p * c.dp + replica * c.ep) * c.tp
  const ids = (k: number) =>
    'G' + (offset + k * c.tp) + (c.tp > 1 ? '–' + (offset + (k + 1) * c.tp - 1) : '')
  const peak = Math.max(...pl.load)
  const available = series(256).filter(
    (i) => pl.gpu[i] !== rank && Math.floor((pl.gpu[i] * c.tp) / 8) === Math.floor((rank * c.tp) / 8),
  )
  const label = (id: number) => eName(id) + ' · ' + b.hits[id] + ' 份'
  return `<section class="dsPanel"><div class="dsRow">
${select(
  'layer',
  'MoE 层',
  series(58).map((i) => i + 3),
  layer,
)}${select('t', '追踪', series(128), t, series(128).map(tName))}
${select('direction', '注入端', [0, 1], direction, ['左 → 右', '右 → 左'])}${select('replica', '专家副本', series(c.dp / c.ep), replica)}
${locked ? '' : select('layout', '初始部署', choices.layout, c.layout, ['连续', '轮流', '按首批负载均衡'])}
${locked ? '' : button('import', '导入 V3 实验室当前层', false, c.ep !== 64 || c.tp !== 1)}
</div><p>物理段 P${p} · 当前副本 G${offset}–G${offset + c.ep * c.tp - 1}。图上 G 为组内编号，加 ${offset} 得全局卡号。每个 EP 格代表 ${c.tp} 张 TP 卡，路径显示第 0 片。选层可逐层调整，其他层沿用初始部署。</p></section>
<div class="vSplit vEqual"><section class="dsPanel"><div class="vLine"><h2>专家分布 · L${pad(layer)} ${c.maps[layer] ? '已固定' : ''}</h2>${button('hot', '定位最忙卡')}</div>
${stats(['峰均比', ((peak * c.ep) / 1024).toFixed(2) + '×'], ['最忙 EP', peak + ' 份'], ['跨机分发', net.copies + ' 份'])}
<div class="vRanks">${pl.load.map((n, i) => `<button data-v="rank:${i}" class="${rank === i ? 'vOn' : ''} ${r.picks.some((x) => pl.gpu[x.id] === i) ? 'vHit' : ''}" style="--load:${(n / peak) * 100}%" title="${ids(i)} · ${pl.cards[i].map(eName).join(' ')}">E组 ${i}<b>${n}</b></button>`).join('')}</div>
<h3>${ids(rank)}　·　${pl.cards[rank].length} 个路由专家</h3><div class="dsRow">${pl.cards[rank]
    .map((i) =>
      button(
        'expert:' + i,
        label(i),
        r.picks.some((x) => x.id === i),
      ),
    )
    .join('')}</div>
${
  !locked
    ? `<div class="dsRow">${select('own', '本卡专家', pl.cards[rank], pl.cards[rank][0], pl.cards[rank].map(eName))}${select(
        'other',
        '同节点交换目标',
        available,
        available[0],
        available.map((i) => eName(i) + ' → EP' + pl.gpu[i]),
      )}${button('swap', '交换', false, !available.length)}${button('undo', '重置本层')}</div><small>${available.length ? '交换会应用到该层所有副本。修改初始部署会重置各层手动分配。' : '本节点只有一个 EP rank，全节点参与 TP，无法机内互换。'}</small>`
    : ''
}
</section><section class="dsPanel"><h2>${tName(t)} 的 All-to-All</h2><div class="dsRow">${['分发', '转发', '计算', '汇合', '回传'].map((v, i) => button('flow:' + (i + 1), v, stage === i + 1)).join('')}</div>
<div class="dsScroll dsFlow">${flowSVG(b, net, t, stage, true)}</div>
<div class="dsRow">${r.picks.map((x) => button('rank:' + pl.gpu[x.id], eName(x.id) + ' → ' + ids(pl.gpu[x.id]), pl.gpu[x.id] === rank)).join('')}</div>
<p>Top-8 权重和 2.5，另加共享分支。此 token 跨机发送 ${net.legs[t].filter((l) => l.ib).length} 份。点击专家定位所在卡，点击左侧专家可反查样本。</p></section></div>`
}

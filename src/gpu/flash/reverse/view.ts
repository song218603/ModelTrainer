import { num, percent } from '../../../shared/format.ts'
import { unpack } from '../../mma.ts'
import { seq, fmt, bytes, button, range, select, shapeFields, transport } from '../controls.ts'
import { contributions, work, type Point, type Gradient, type Run, type Saved } from '../backward.ts'
import type { Input, Shape } from '../model.ts'

export type State = {
  c: Shape
  x: Input
  point: Point
  saved: Saved
  g: Float32Array
  run: Run
  check: Record<Gradient, number>
  phase: number
  playing: boolean
  source: number | null
  rounded: boolean
  strong: boolean
  scale: number
}
const phases = ['读入 O · dO', '重算 S', '还原 P', '累加 dV', '计算 dS', '累加 dQ', '累加 dK']
export const count = phases.length
const kinds: Gradient[] = ['dq', 'dk', 'dv']
const info = {
  dq: { name: 'dQ', formula: 'dS K / √d', phase: 5, axis: '同一 Q 行，跨 KV 块' },
  dk: { name: 'dK', formula: 'dSᵀ Q / √d', phase: 6, axis: '同一 Key，跨 Q 块' },
  dv: { name: 'dV', formula: 'Pᵀ dO', phase: 3, axis: '同一 Value，跨 Q 块' },
}

function deck(u: State) {
  const {
    c,
    run,
    phase,
    point: { i, j },
  } = u
  const { order, index } = run
  const ends = order[index + 1]?.left !== order[index].left
  const story = [
    '先用整行的 O 和上游梯度 dO 计算 D，每行只需一次。选定一列 K、V，再依次载入这列所需的 Q 块。',
    '沿用前向的 Warp 矩阵乘加，重新计算 QKᵀ / √d。重复使用相同遮罩，保证未来位置不会影响梯度。',
    c.causal && j > i
      ? '这个 Key 位于未来，S = −∞，因此 P 和 dS 都为 0。切换到双向注意力观察变化。'
      : '从分数减去前向保存的整行 LSE，再取指数。这个概率已经对整行归一化，不需要再对当前块做 Softmax。',
    '每个 Query 的输出梯度按注意力权重分给各个 Value。当前列的 dV 留在片上，等待其他 Q 块加入。',
    '先算 dP = dO Vᵀ，再减去整行校正量 D，逐元素乘以 P。即使只保留一块 P，也能得到 Softmax 的梯度。',
    '把 dS 乘以 K 并除以 √d，加入同一 Q 块的 dQ。不同 KV 列会更新同一位置，实机可以用原子加合并。',
    ends
      ? '这一列的 Q 块已全部处理，写回 dK、dV。' +
        (index === order.length - 1 ? '所有梯度已完成。' : '下一列将使用新的局部累加器。')
      : '把 dS 转置后乘以 Q 并除以 √d。保留这列的 dK 和 dV，继续处理下一块 Q。',
  ]
  return `<div class="hgTitle"><div><small>HOPPER　/　ATTENTION　/　BACKWARD</small><h1>FlashAttention-2　·　反向传播</h1></div>
 <div class="hgRow">${button('guide', '读图指南')}${button('forward', '← 前向回放', true)}</div></div>
 <section class="hgBox faDeck">
 <div class="faFields">${shapeFields(c, u.strong)}${button('sample', '追踪 Q42 × K21 ↗')}</div>
 ${transport(phases, phase, index * count + phase, order.length * count - 1, u.playing)}
 <div class="faCaption"><b>块 ${index + 1} / ${order.length}</b><span>${story[phase]}</span></div>
 </section>`
}

function traversal(u: State) {
  const {
    c,
    run,
    point: { i, j, h },
    phase,
  } = u
  const rows = Math.ceil(c.n / c.br),
    cols = Math.ceil(c.n / c.bc)
  const { index, order } = run,
    { top, left } = order[index]
  const ids = new Map(order.map(({ top, left }, b) => [top * c.n + left, b]))
  const cells = seq(rows)
    .map((y) => {
      const a = y * c.br
      return (
        `<small>${range(a, c.br, c.n)}</small>` +
        seq(cols)
          .map((z) => {
            const l = z * c.bc,
              b = ids.get(a * c.n + l)
            if (b === undefined) return '<span class="fbSkip" title="因果遮罩跳过整块">×</span>'
            const cl =
              b === index
                ? 'here'
                : (a === top ? 'sameQ' : l === left ? 'sameKV' : '') + (b < index ? ' done' : '')
            return `<button class="${cl}" data-fa="tile:${b}" title="Q ${range(a, c.br, c.n)} · KV ${range(l, c.bc, c.n)}">${b < index ? '✓ ' : ''}${b + 1}</button>`
          })
          .join('')
      )
    })
    .join('')
  return `<section class="hgBox fbTraversal"><div class="hgBetween"><h2>01　按 KV 列扫描</h2><small>${rows * cols - order.length} 块跳过</small></div>
 <div class="fbMap"><div style="grid-template-columns:55px repeat(${cols},minmax(52px,1fr))"><small>Q ＼ KV</small>${seq(
   cols,
 )
   .map((z) => `<small>${range(z * c.bc, c.bc, c.n)}</small>`)
   .join('')}${cells}</div></div>
 <div class="fbLegend"><span>━ dQ 横向合并</span><span>┃ dK、dV 纵向累加</span></div>
 <p>点编号切换分块。先向下，再向右。✓ 表示已回放，× 表示全部位于未来。顺序用于展示并行列对梯度的贡献。</p>
 <div class="faFields">${select(
   'i',
   'Q 行',
   i,
   seq(Math.min(c.br, c.n - top)).map((r) => r + top),
 )}${select(
   'j',
   'KV 行',
   j,
   seq(Math.min(c.bc, c.n - left)).map((r) => r + left),
 )}${select('h', '通道', h, seq(c.d))}</div>
 <div class="fbMemory">${phase === 6 && order[index + 1]?.left !== left ? '写回 dK、dV' : '片上保留 K、V'} · 行 ${range(left, c.bc, c.n)}</div></section>`
}

function rebuild(u: State) {
  const {
      c,
      point: { i, j, h },
      run,
      saved,
      g,
      phase,
    } = u,
    { top, left } = run.order[run.index],
    at = (i - top) * c.bc + j - left
  const { p, dp, ds, s } = run.active
  const map = (
    k: string,
    label: string,
    start: number,
    value: number,
  ) => `<div class="faMatrix ${phase === start ? 'hot' : ''}">
 <div><strong>${label}</strong><small>${fmt(value)}</small></div>
 <canvas data-grad="${k}" width="512" height="320" aria-label="${label} 热图" class="${phase < start ? 'dim' : ''}"></canvas></div>`
  const atO = i * c.d + h
  const mass = run.history[run.index].mass!
  return `<section class="hgBox fbRebuild"><div class="hgBetween"><h2>02　用 LSE 还原权重</h2><small>Q ${i} × K ${j}　·　暗图为预览</small></div>
 <p>前向保存 LSE = m + ln ℓ。每块用同一个行统计量还原 P = exp(S − LSE)。</p>
 <div class="fbEquation">
 <div><small>重算 S</small><strong>${fmt(s[at])}</strong></div><span>−</span>
 <div><small>保存的 LSE[${i}]</small><strong>${fmt(saved.lse[i])}</strong></div><span>→ exp →</span>
 <div><small>还原 P[${i}, ${j}]</small><strong>${fmt(p[at])}</strong></div></div>
 <div class="fbMaps">${map('p', 'P', 2, p[at])}${map('dp', 'dP', 4, dp[at])}${map('ds', 'dS', 4, ds[at])}</div>
 <small>点击热图选择位置。青色为正，紫色为负，灰色为遮罩或补零。每幅图独立设色。</small>
 <p>第 ${i} 行在本块的概率和为 <b>${fmt(mass)}</b>，跨块合计 <b>${fmt(run.history.reduce((a, v) => a + (v.mass ?? 0), 0))}</b>。${!mass ? '该行在本块全部被遮罩。' : mass < 0.99999 && p[at] > 0 ? '若只在本块归一化，选中位置的概率会被放大到 ' + fmt(p[at] / mass) + '。' : ''}</p>
 <p>D[${i}] = Σₕ O[${i}, h] × dO[${i}, h] = <b>${fmt(run.correction[i])}</b>。第 ${h} 项为 ${fmt(saved.out[atO])} × ${fmt(g[atO])}。<br>
 dP = dO · V = ${fmt(dp[at])}　　dS = P × (dP − D) = ${fmt(p[at])} × (${fmt(dp[at])} − ${fmt(run.correction[i])}) = <em>${fmt(ds[at])}</em></p></section>`
}

function gradients(u: State) {
  const {
      point: { i, j, h },
      c,
      run,
      x,
      g,
      phase,
    } = u,
    { top, left } = run.order[run.index],
    at = (i - top) * c.bc + j - left
  const cards = kinds
    .map((kind) => {
      const { name, formula, axis, phase: start } = info[kind],
        idx = (kind === 'dq' ? i : j) * c.d + h
      const terms = contributions(run, kind)
      const z = terms.find((e) => e.b === run.index)!
      const a = kind === 'dv' ? run.active.p[at] : run.active.ds[at]
      const b =
        kind === 'dv' ? g[i * c.d + h] : unpack(kind === 'dq' ? x.k[j * c.d + h] : x.q[i * c.d + h])
      const divisor = kind === 'dv' ? 1 : Math.sqrt(c.d)
      const eq = `${fmt(a)} × ${fmt(b)}${kind === 'dv' ? '' : ' / √' + c.d}`
      const items = terms
        .map((v) => {
          const pos = run.order[v.b],
            q = kind === 'dq'
          const tag = q ? 'KV ' + range(pos.left, c.bc, c.n) : 'Q ' + range(pos.top, c.br, c.n)
          return `<button data-fa="term:${v.b}:${start}" class="${v.b === run.index ? 'on' : ''}"><span>${tag}</span><span>${fmt(v.value)}</span><span>${fmt(v.after)}</span></button>`
        })
        .join('')
      return `<article class="${phase === start ? 'fbActive' : ''}"><div class="hgBetween"><h3>${name}[${kind === 'dq' ? i : j}, ${h}]</h3><small>${phase < start ? '待累加' : phase === start ? '本步更新' : '已累加'}</small></div>
 <p>${formula}　·　${axis}</p>
 <strong>${fmt(phase < start ? z.before : z.after)}</strong>
 <div class="fbDelta">${fmt(z.before)} + (${fmt(z.value)}) → ${fmt(z.after)}</div>
 <p>当前一对的贡献<br>${eq} = <b>${fmt((a * b) / divisor)}</b></p>
 <div class="fbList"><div><span>来源</span><span>块增量</span><span>累计预览</span></div>${items}</div>
 <div class="fbFinal"><b>最终 ${fmt(run[kind][idx])}</b><small>数值梯度 ${fmt(u.check[kind])}　·　差 ${Math.abs(run[kind][idx] - u.check[kind]).toExponential(2)}</small></div>
 </article>`
    })
    .join('')
  return `<section class="hgBox fbGrads"><div class="hgBetween"><h2>03　追踪三份梯度</h2><div class="faFields">
 ${select('round', '前向 O', +u.rounded, [1, 0], ['BF16 写回', 'FP32 对照'])}
 ${button('seed', u.source === null ? '仅从 O[' + i + ', ' + h + '] 回传' : '恢复多点回传')}</div></div>
 <p>${u.source === null ? '来自下一层的 dO 使用固定合成值。点「仅从」可让一个输出元素的上游梯度为 1，其余清零。' : `只有 dO[${Math.floor(u.source / c.d)}, ${u.source % c.d}] = 1，其余为 0。即使切换分块，梯度源仍固定。`} 点击任意来源查看那一块的增量。</p>
 <div class="fbColumns">${cards}</div>
 <p>粗体显示当前累计值。每个块增量包含多对 Q、K 的贡献。数值校验对选中元素分别加减 0.0001，用 FP64 重算损失 Σ(O × dO) 的中心差分。参照值在 O 写回前求导，切到 FP32 对照可查看舍入影响。</p></section>`
}
function costs(u: State) {
  const { c, scale } = u,
    n = scale || c.n,
    w = work({ ...c, n })
  const tiles = seq(5).map((k) => `<span>${['dV', 'dP', 'dQ', 'dK', '重算 S'][k]}</span>`)
  return `<section class="hgBox fbCost"><div class="hgBetween"><h2>04　重计算的代价</h2><div class="faFields">${select('scale', '估算长度', scale, [0, 1024, 4096, 32768, 131072], ['当前 ' + c.n, '1K', '4K', '32K', '128K'])}</div></div>
 <div class="faResults">${[
   ['额外 QKᵀ · FLOPs', '+' + num(w.extra)],
   ['反向矩阵乘法', '+' + percent(w.extra / w.base)],
   ['前向 + 反向矩阵乘法', '+' + percent(w.extra / (w.training - w.extra))],
   ['少保留的前向数据', bytes(w.savedP - w.savedLse)],
 ]
   .map(([label, v]) => `<div><small>${label}</small><strong>${v}</strong></div>`)
   .join('')}</div>
 <div class="fbWork"><small>保存 P</small><div>${tiles.slice(0, 4).join('')}</div><span>${num(w.base)} FLOPs</span>
 <small>重建 P</small><div>${tiles.join('')}</div><span>${num(w.back)} FLOPs</span></div>
 <p>单头、单序列，N = ${num(n)}。两条路径采用相同分块与遮罩。${num(w.tiles)} 个块 × ${c.br} × ${c.bc} × ${c.d} × 2 = <b>${num(w.extra)} FLOPs</b>。乘加算两次运算，包含对角遮罩和尾部补零槽位。另需对 ${num(w.pairs)} 个有效位置做减法和 exp，单独列出。</p>
 <p>比较完整稠密 FP32 概率矩阵 P（${bytes(w.savedP)}）与逐行 FP32 的 LSE（${bytes(w.savedLse)}）。Q、K、V、O 两边都保留。反向临时量 D 不计入前向留存。</p>
 <small>${scale ? '只外推开销，回放仍用 ' + c.n + ' 个 token。' : ''}百分比只算矩阵乘法。未计 Softmax、行归约、显存读写或同步时间，不能直接推算运行速度。</small></section>`
}
export function reverseView(u: State) {
  return deck(u) + `<div class="fbTwin">${traversal(u)}${rebuild(u)}</div>` + gradients(u) + costs(u)
}
export const backwardGuide = `<div class="hgBetween"><h2>FlashAttention · 反向读图指南</h2><button data-h="close">关闭</button></div>
<p>假设下一层已经把损失对 O 的梯度 dO 传了回来。前向只需要为每个 Query 保留一个 LSE = log Σ exp(S)，连同原有 Q、K、V、O 即可反传。先点「追踪 Q42 × K21」，观察 exp(S − LSE) 怎样恢复整行归一化后的概率。</p>
<p>点「从头」和「播放」跟踪一次完整反向。先为每一行计算 D = Σ O × dO。把 O 展开成 PV 后，D 也等于 Σ P × dP，因此可以在还没看见所有 dP 块时就计算 dS。对角遮罩后 P 为 0 的位置，dP 仍可能非零，但 dS 必定为 0。</p>
<p>从上到下扫完一列，dK 和 dV 就能写回。多个 KV 列会贡献到同一个 dQ，示例用顺序相加展示原子累加的效果。点「仅从」固定一个梯度源，看看哪些位置依然有梯度。切换形状会重做前向并恢复多点回传。</p>
<p>本实验使用固定合成输入，不含 dropout。BF16 输入、FP32 累加与 LSE，O 默认按 BF16 写回。前向回放快照不作为反向输入。梯度列表中的未来增量仅供回放，计算开销不包含网页绘图和校验。</p>
<p><a href="https://arxiv.org/pdf/2307.08691#page=7" target="_blank" rel="noopener">FlashAttention-2 · 算法 2 ↗</a>　<a href="https://arxiv.org/pdf/2205.14135" target="_blank" rel="noopener">FlashAttention · 附录 B ↗</a></p>`

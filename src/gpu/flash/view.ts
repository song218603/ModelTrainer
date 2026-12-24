import { num, percent } from '../../shared/format.ts'
import { bf16, owner } from '../mma.ts'
import { anchor, cost, cursor, dot, finish, standard, type Shape, type Trace } from './model.ts'

export type Focus = {
  c: Shape
  query: number
  key: number
  channel: number
  slice: number
  step: number
  playing: boolean
  strong: boolean
  scale: number
}
const seq = (n: number) => Array.from({ length: n }, (_, i) => i)
const fmt = (x: number) =>
  x === -Infinity
    ? '−∞'
    : x === 0
      ? '0'
      : Math.abs(x) < 0.0001
        ? x.toExponential(2)
        : String(+x.toFixed(5))
const bytes = (n: number) => {
  const i = n >= 1073741824 ? 3 : n >= 1048576 ? 2 : n >= 1024 ? 1 : 0
  return num(+(n / 1024 ** i).toFixed(3)) + ' ' + ['B', 'KiB', 'MiB', 'GiB'][i]
}
const range = (start: number, len: number, n: number) => start + '–' + (Math.min(n, start + len) - 1)
const button = (action: string, text: string, on = false, disabled = false) =>
  `<button data-fa="${action}" class="${on ? 'on' : ''}" ${disabled ? 'disabled' : ''}>${text}</button>`
const select = (key: string, label: string, value: number, opts: number[], titles?: string[]) =>
  `<label>${label}<select data-fopt="${key}">${opts.map((n, i) => `<option value="${n}" ${n === value ? 'selected' : ''}>${titles?.[i] ?? n}</option>`).join('')}</select></label>`
const steps = ['Q 驻留', '载入 K / V', 'Q × Kᵀ', '更新最大值', '指数求和', '累加 V', '写回 O']

function player(u: Focus, t: Trace) {
  const { c, query, step } = u,
    { tile, phase } = cursor(t, step),
    frame = t.frames[tile],
    r = query - t.top
  const a = anchor(c.n)
  const size = (rows: number, start: number) => bytes(2 * c.d * Math.min(rows, c.n - start))
  const text = [
    `从 HBM 读取 Q[${range(t.top, c.br, c.n)}]，共 ${size(c.br, t.top)}。这块 Q 在接下来的 ${t.frames.length} 轮中一直驻留，最大值从 −∞ 开始，分母和分子从 0 开始。`,
    `从 HBM 送入 K、V 的第 ${range(frame.left, c.bc, c.n)} 行，各 ${size(c.bc, frame.left)}。${tile ? '覆盖上轮的 K、V，保留 Q 和行累加器。' : '先装第一对分块。'}`,
    `把 K 的行当作列。Warp 做 ${num((c.br / 16) * (c.bc / 8) * (c.d / 16))} 次 m16n8k16，点积除以 √${c.d}。${c.causal ? '未来位置屏蔽为 −∞。' : '双向模式允许看见所有有效位置。'}`,
    frame.alpha[r] === 0
      ? '首次遇到有效分数，建立最大值。此前没有历史贡献，缩放系数设为 0。'
      : frame.alpha[r] < 1
        ? `发现更高分！第 ${query} 行的最大值从 ${fmt(frame.prev.m[r])} 升到 ${fmt(frame.next.m[r])}，旧分母和旧分子都只保留 ${percent(frame.alpha[r])}。`
        : '最大值没变，α = 1。旧贡献原样保留，屏蔽位置的指数权重为 0。',
    `每个分数先减去新最大值再取指数。这一块的权重和为 ${fmt(frame.mass[r])}，加上缩放后的旧分母得到 ℓ = ${fmt(frame.next.l[r])}。`,
    `把每个 V 乘上对应的未归一化权重，求和后加入缩放过的分子。${tile < t.frames.length - 1 ? '继续下一块，不写回中间矩阵。' : '所有有效块处理完毕，可以统一做除法。'}`,
    `分子除以 ℓ 得到 O，一次写回 ${size(c.br, t.top)}，并保存 ${bytes(Math.min(c.br, c.n - t.top) * 4)} 的行统计 LSE。回放选中的 Q 块已完成。`,
  ]
  return `<section class="hgBox faDeck">
 <div class="faFields">${select('n', '序列 N', c.n, [16, 32, 45, 48, 64, 96, 128, 256])}${select('d', '头维 d', c.d, [16, 32, 64, 128])}${select('br', 'Q 行 Br', c.br, [16, 32, 64])}${select('bc', 'KV 行 Bc', c.bc, [16, 32, 64])}
 ${select('causal', '可见范围', +c.causal, [1, 0], ['因果遮罩', '双向注意力'])}
 ${select('strong', '合成输入', +u.strong, [1, 0], [`K${a.key} 匹配 Q${a.query}`, '原始随机值'])}
 ${button('sample', '观察最大值跳变 ↗')}</div>
 <div class="faPlayer">
 ${button('first', '从头')}${button('prev', '上一步', false, !step)}${button('play', u.playing ? 'Ⅱ 暂停' : '▶ 播放', true)}${button('next', '下一步', false, step === finish(t))}${button('last', '结果')}
 <input type="range" data-fa-time min="0" max="${finish(t)}" value="${step}" aria-label="回放步骤"><small>${step + 1} / ${finish(t) + 1}</small></div>
 <div class="faSteps">${steps.map((x, i) => button('phase:' + i, `<small>0${i + 1}</small> ${x}`, phase === i)).join('')}</div>
 <div class="faCaption"><b>${phase ? 'KV 块 ' + (tile + 1) + ' / ' + t.frames.length : '初始化'}</b><span>${text[phase]}</span></div></section>`
}
function board(u: Focus, t: Trace) {
  const { query, c, step } = u,
    { phase, tile } = cursor(t, step),
    y = t.frames[tile]
  const current = y.left + Math.min(u.key, c.n - y.left - 1)
  const frames = seq(Math.ceil(c.n / c.bc))
  const activeRows = Math.min(c.br, c.n - t.top)
  const loaded = activeRows + 2 * (phase ? Math.min(y.left + c.bc, c.n) : 0)
  const matrix = (
    name: string,
    kind: string,
    rows: number,
    cols: number,
    legend: string,
    where: string,
    hot: boolean,
  ) =>
    `<div class="faMatrix ${hot ? 'hot' : ''}" data-kind="${kind}"><div><strong>${name}</strong><small>${rows} × ${cols}</small></div>
 <canvas data-fmap="${kind}" width="640" height="336" aria-label="${name} 热图"></canvas>
 <div><small>${legend}</small><b>${where}</b></div></div>`
  const qRows = seq(Math.ceil(c.n / c.br))
  return `<section class="hgBox faData">
 <div class="hgBetween"><h2>01　HBM → 共享内存 → 寄存器</h2><small>当前线程块已读 <b>${bytes(loaded * 2 * c.d)}</b>　共享内存槽位 <b>${bytes(cost(c).shared)}</b></small></div>
 <div class="faStrips"><b>Q</b><div>${qRows.map((i) => button('qblock:' + i, range(i * c.br, c.br, c.n), i * c.br === t.top)).join('')}</div>
 <b>K / V</b><div>${frames.map((i) => button('block:' + i, range(i * c.bc, c.bc, c.n), i === tile && phase > 0, i >= t.frames.length)).join('')}</div></div>
 <div class="faPath" data-stage="${phase}">
 ${[
   ['HBM · Q 行 ' + range(t.top, c.br, c.n), '共享内存 · Q', bytes(activeRows * c.d * 2)],
   [
     'HBM · K / V 行 ' + range(y.left, c.bc, c.n),
     '共享内存 · K / V',
     bytes(Math.min(c.bc, c.n - y.left) * c.d * 4),
   ],
   ['Q / K 寄存器片段', '分数 S', 'Tensor Core'],
   ['S 与旧最大值', '新 m 与 α', '逐行求最大'],
   ['S、m 与旧分母', '权重 w 与新 ℓ', '指数与求和'],
   ['权重 w、V 与旧分子', '新分子 Z', '加权求和'],
   ['寄存器 · Z / ℓ 与 LSE', 'HBM · O 与 LSE', bytes(activeRows * (c.d * 2 + 4))],
 ]
   .map(([from, to, what], i) =>
     i === phase ? `<span>${from}</span><i></i><b>${what}</b><i></i><span>${to}</span>` : '',
   )
   .join('')}
 </div><div class="faMatrices">
 ${matrix('Q', 'q', c.br, c.d, '查询行 ' + query, '驻留', phase === 0 || phase === 2)}
 ${matrix('K', 'k', c.bc, c.d, '键行 ' + current, phase ? '已加载' : '待加载', phase === 1 || phase === 2)}
 ${matrix('V', 'v', c.bc, c.d, '输出列 ' + u.channel, phase ? '已加载' : '待加载', phase === 1 || phase === 5)}
 ${matrix('S', 's', c.br, c.bc, '缩放后分数', phase >= 2 ? '片上' : '待计算', phase >= 2 && phase <= 4)}
 </div>
 <div class="faLegend"><span><i></i> 负值　<i></i> 正值　<i></i> 屏蔽或补零</span><span>点击色块选择行或列，暗图为预览。灰色禁用块完全位于未来。</span></div>
 <div class="faFields">${select('query', 'Query 行', query, seq(c.n))}${select(
   'key',
   'Key 行',
   current,
   seq(Math.min(c.bc, c.n - y.left)).map((j) => j + y.left),
 )}${select('channel', 'V / O 列', u.channel, seq(c.d))}
 <small>${phase === 6 ? '最终写回' : '跟踪'}　Q[${query}] · K[${current}] → S = <b>${fmt(y.s[(query - t.top) * c.bc + current - y.left])}</b></small></div></section>`
}
function online(u: Focus, t: Trace) {
  const { tile, phase } = cursor(t, u.step),
    y = t.frames[tile],
    r = u.query - t.top,
    h = r * u.c.d + u.channel
  const j = Math.min(u.key, u.c.n - y.left - 1),
    index = r * u.c.bc + j
  const card = (p: number, title: string, result: number, formula: string) =>
    `<div class="${p === phase ? 'focus' : p > phase ? 'pending' : ''}"><small>${title}</small><strong>${fmt(result)}</strong><span>${formula}</span></div>`
  const rows = t.frames
    .map((z, i) => {
      const known = i < tile || (i === tile && phase >= 5)
      return `<tr class="${i === tile ? 'current' : ''}"><td>${button('history:' + i, range(z.left, u.c.bc, u.c.n), i === tile)}</td>${[z.block[r], z.next.m[r], z.alpha[r], z.mass[r], z.next.l[r], z.next.z[h], z.next.z[h] / z.next.l[r]].map((n, k) => `<td>${known || (i === tile && phase >= [2, 3, 3, 4, 4, 5, 5][k]) ? fmt(n) : '·'}</td>`).join('')}</tr>`
    })
    .join('')
  return `<section class="hgBox faMath"><div class="hgBetween"><h2>02　Online Softmax · 第 ${u.query} 行</h2><small>寄存器逐块更新　·　淡色为本轮预览</small></div>
 <div class="faCards">
 ${card(3, '新最大值 m', y.next.m[r], `max(${fmt(y.prev.m[r])}, ${fmt(y.block[r])})`)}
 ${card(3, '旧值缩放 α', y.alpha[r], `exp(${fmt(y.prev.m[r])} − ${fmt(y.next.m[r])})`)}
 ${card(4, '分母 ℓ = αℓ旧 + Σw', y.next.l[r], `${fmt(y.alpha[r])} × ${fmt(y.prev.l[r])} + ${fmt(y.mass[r])}`)}
 ${card(5, '分子 Z[' + u.channel + '] = αZ旧 + ΣwV', y.next.z[h], `${fmt(y.alpha[r])} × ${fmt(y.prev.z[h])} + ${fmt(y.pv[h])}`)}
 </div>
 <p>本块第 ${y.left + j} 个 Key 的贡献　w = exp(${fmt(y.s[index])} − ${fmt(y.next.m[r])}) = <b>${fmt(y.weights[index])}</b>　·　w × V[${y.left + j}, ${u.channel}] = ${fmt(y.weights[index])} × ${fmt(y.v[j * u.c.d + u.channel])} = <em>${fmt(y.weights[index] * y.v[j * u.c.d + u.channel])}</em></p>
 <div class="faTable"><table><thead><tr>${['KV 范围', '本块最大', '累计 m', '缩放 α', '本块 Σw', '累计 ℓ', '累计 Z', '当前 Z / ℓ'].map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
 <p>点表格首列回放该块。w 是未归一化权重，最后一列用于观察中间结果，实际只在最后除一次。${t.frames.length === 1 ? '把 KV 行数调小或换到后面的 Query 行，就能观察多块更新。' : ''}</p></section>`
}
function tensor(u: Focus, t: Trace) {
  const { c, query, slice } = u
  const y = t.frames[cursor(t, u.step).tile],
    r = query - t.top,
    j = Math.min(u.key, c.n - y.left - 1)
  const parts = dot(t.q, y.k, r, j, c.d),
    score = y.s[r * c.bc + j],
    total = parts[c.d - 1].sum
  return `<section class="hgBox faDot"><div class="hgBetween"><h2>03　Tensor Core · 一格分数的来源</h2><small>m16n8k16　·　Lane ${owner(r % 16, j % 8)} 持有该累加器</small></div>
 <p>每次 Warp 指令覆盖 16 个 Query × 8 个 Key，一次沿头维累加 16 项。当前格属于行 ${range(t.top + Math.floor(r / 16) * 16, 16, c.n)}、列 ${range(y.left + Math.floor(j / 8) * 8, 8, c.n)}。选一个切片查看 16 对 BF16 输入。</p>
 <div class="faSlices">${seq(c.d / 16)
   .map((i) =>
     button('slice:' + i, `d${16 * i}–${16 * i + 15}　Σ ${fmt(parts[16 * i + 15].sum)}`, i === slice),
   )
   .join('')}</div>
 <div class="faTerms">${parts
   .slice(16 * slice, 16 * (slice + 1))
   .map(
     ({ a, b, sum }, i) =>
       `<div title="累加到这里为 ${fmt(sum)}"><small>d${slice * 16 + i}</small><span>${fmt(a)} × ${fmt(b)}</span><strong>${fmt(a * b)}</strong></div>`,
   )
   .join('')}</div>
 <p>进入本切片时的 FP32 累加器为 ${slice ? fmt(parts[16 * slice - 1].sum) : '0'}，本片结束为 <b>${fmt(parts[16 * slice + 15].sum)}</b>。全部 ${c.d / 16} 片完成后，S[${query}, ${y.left + j}] = ${fmt(total)} / √${c.d} = <b>${fmt(total / Math.sqrt(c.d))}</b>${score === -Infinity ? ' → <em>因果遮罩 −∞，权重归零</em>' : ''}。</p></section>`
}
function compare(u: Focus, t: Trace, ref: ReturnType<typeof standard>) {
  const { c, query, channel: h, scale } = u
  const output = t.out.subarray((query - t.top) * c.d, (query - t.top + 1) * c.d)
  const delta = Math.max(...output.map((v, i) => Math.abs(v - ref.out[i])))
  const { tile } = cursor(t, u.step),
    frame = t.frames[tile],
    key = frame.left + Math.min(u.key, c.n - frame.left - 1)
  const n = scale || c.n,
    io = cost({ ...c, n })
  const diff = (x: number, y: number) => percent(1 - y / x)
  const bars = (
    label: string,
    x: number,
    y: number,
  ) => `<div class="faBars"><div class="hgBetween"><h3>${label}</h3><b>省 ${diff(x, y)}</b></div>
 <div><span>普通</span><i></i><strong>${bytes(x)}</strong></div>
 <div><span>Flash</span><i style="width:${(100 * y) / x}%"></i><strong>${bytes(y)}</strong></div><small>减少 ${bytes(x - y)}</small></div>`
  return `<section class="hgBox faCompare"><div class="hgBetween"><h2>04　与普通 Attention 对照</h2><small>同一批 Q、K、V　·　完整前向结果，独立计算</small></div>
 <div class="faResults">${[
   ['普通 O', fmt(ref.out[h])],
   ['Flash O', fmt(output[h])],
   ['整行最大绝对误差', delta.toExponential(2)],
   ['LSE = m + ln ℓ', fmt(t.lse[query - t.top])],
 ]
   .map(([label, value]) => `<div><small>${label}</small><strong>${value}</strong></div>`)
   .join('')}</div>
 <p>O[${query}, ${h}] 写成 BF16 后为 ${bf16(output[h])}。普通路径先算整行概率 P，再乘 V。下图每根柱是一个 Key 的最终概率，点选可回放对应块。</p>
 <div class="faProb">${Array.from(ref.p, (p, i) => `<button class="${i === key ? 'picked' : ''}" data-fa="prob:${i}" ${i >= t.frames.length * c.bc ? 'disabled' : ''} title="Key ${i} · ${percent(p)}" aria-label="Key ${i}"><i style="height:${Math.max(0, p) * 100}%"></i></button>`).join('')}</div>
 <small>Key ${key}　普通 P = ${fmt(ref.p[key])}　·　Flash 重建 exp(S − LSE) = ${fmt(Math.exp(frame.s[(query - t.top) * c.bc + key - frame.left] - t.lse[query - t.top]))}　·　仅为核对而重建</small>
 <div class="hgBetween faCostTitle"><h3>一个头 · 一条序列 · 一次前向</h3>${select('scale', '估算长度', scale, [0, 1024, 4096, 32768, 131072], [`当前 ${c.n}`, '1K', '4K', '32K', '128K'])}</div>
 <div class="faPair">${bars('HBM 峰值占用', io.plain.memory, io.flash.memory)}${bars('HBM 读写总量', io.plain.traffic, io.flash.traffic)}</div>
 <p>少搬运的数据来自两部分。省掉 S 和 P 的往返并扣除 LSE 写入，净省 <b>${bytes(io.plain.extra - io.flash.extra)}</b>。跳过整块未来区域，少读 <b>${bytes(io.plain.kv - io.flash.kv)}</b> 的 K、V。</p>
 <div class="faTable"><table><thead><tr><th>N = ${num(n)}</th><th>中间显存</th><th>Q 读 + O 写</th><th>K、V 重读在内</th><th>中间读写</th></tr></thead>
 <tbody>${[io.plain, io.flash].map((z, i) => `<tr><td>${i ? 'Flash' : '普通'}</td>${[z.workspace, 2 * io.matrix, z.kv, z.extra].map((v) => `<td title="${num(v)} B">${bytes(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
 <p>普通路径预分配两张 FP32 的 N × N 矩阵 S、P，分别写入和读回。Flash 只额外写 N 个 FP32 的 LSE。两者均含 BF16 的 Q、K、V、O。调大 Br 试试，观察重复读取如何变化。</p>
 <small>${scale ? '大序列只按公式估算，数值回放仍是 ' + c.n + ' 个 token。' : ''}按相同 Q 分块、冷读且无跨块缓存估算。普通路径走完整稠密矩阵，Flash ${c.causal ? '跳过整块未来区域' : '遍历全部块'}。${num(io.rows)} 个 Q 块各读一遍所需的 K 和 V，共 ${num(io.loaded)} 行 K、等量 V。未计显存分配器、L2 命中和内核融合差异，不能据此推算实际加速倍数。</small></section>`
}
export function flashView(u: Focus, t: Trace, ref: ReturnType<typeof standard>) {
  return (
    `<div class="hgTitle"><div><small>HOPPER　/　ATTENTION　/　FORWARD</small><h1>FlashAttention-2　·　分块注意力</h1></div><div class="hgRow">${button('guide', '读图指南')}${button('back', '← GPU 内部')}</div></div>` +
    player(u, t) +
    board(u, t) +
    online(u, t) +
    tensor(u, t) +
    compare(u, t, ref)
  )
}
export const flashGuide = `<div class="hgBetween"><h2>FlashAttention · 读图指南</h2><button data-h="close">关闭</button></div>
 <p>一个 token 提出查询 Q，与每个键 K 做点积，相关性越强，相应的值 V 对输出影响越大。编号从 0 开始。点「从头」再播放，沿着发光的矩阵跟随一块 Q。上方的 Br 和 Bc 分别决定一次带入多少行 Q 和 KV。</p>
 <p>点「观察最大值跳变」，再按下一步。第二块包含特别匹配的 Key 21。为避免指数溢出，先减去见过的最大分数 m。最大值变大后，旧分子和分母都要乘 exp(m旧 − m新)，才能与新贡献相加。关闭强匹配，对比两次缩放。</p>
 <p>在第 42 行选最后一个 KV 块，点 Key 47。因果遮罩禁止读取未来信息，分数变成 −∞。换成双向注意力再比较。整块都在未来时直接跳过，尾块空位补零且不参与 Softmax。</p>
 <p>数值来自可重复的合成输入，追踪选定的一个 Q 块。QKᵀ 使用与 GPU 实验相同的 Warp 模拟，FP32 顺序累加。指数权重和加权 V 也使用 FP32 教学计算，实际内核的指令、精度和归约顺序可能不同。回放快照与普通路径占用的浏览器内存不计入 GPU 估算。只模拟单头前向，不包含反向传播或真实硬件计时。</p>
 <p><a href="https://arxiv.org/pdf/2307.08691" target="_blank" rel="noopener">FlashAttention-2 · 算法 1 ↗</a>　<a href="https://arxiv.org/pdf/2205.14135" target="_blank" rel="noopener">普通注意力 · 算法 0 ↗</a>　<a href="https://arxiv.org/pdf/1805.02867" target="_blank" rel="noopener">Online Softmax ↗</a></p>`

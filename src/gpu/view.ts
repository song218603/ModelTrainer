import { num, percent } from '../shared/format.ts'
import {
  jobs,
  grid,
  sliceWidth,
  shapes,
  phaseNames,
  lastStep,
  location,
  pipeline,
  type Config,
  type Job,
} from './kernel.ts'
import { fragments, owner, products, type Slice } from './mma.ts'

export type State = {
  c: Config
  step: number
  cell: number
  term: number
  playing: boolean
  custom?: Job
  lesson: number
  wins: boolean[]
  attempt: boolean
  patched: boolean
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i)
const fmt = (v: number) => String(+v.toFixed(4))
const btn = (key: string, label: string, on = false, disabled = false) =>
  `<button data-h="${key}" class="${on ? 'on' : ''}" ${disabled ? 'disabled' : ''}>${label}</button>`
const field = (key: string, title: string, v: number, labels: string[]) =>
  `<label>${title}<select data-hfield="${key}">${labels.map((x, i) => `<option value="${i}" ${i === v ? 'selected' : ''}>${x}</option>`).join('')}</select></label>`
const row = (...parts: string[]) => '<div class="hgRow">' + parts.join('') + '</div>'
const metric = (label: string, value: string) =>
  `<div><small>${label}</small><strong>${value}</strong></div>`
const levels = ['自由观察', '01　寄存器归属', '02　无效计算', '03　隐藏搬运']
const asks = [
  '',
  'D[10,5] 会写入哪个 lane 的累加器？先选线程，再验收。',
  '有 16 行有效输入，改变线程块形状，让补零计算占比不超过 5%。',
  '保持分块大小，调度异步搬运，让选中线程块的总时长比单缓冲至少缩短 15%。',
]
export function passed(u: State) {
  const c = u.c
  return [
    false,
    owner(u.cell >> 3, u.cell % 8) === owner(10, 5),
    grid(c).useful >= 0.95,
    pipeline(c).total <= pipeline(c, 1).total * 0.85,
  ][u.lesson]
}
function settings(u: State) {
  const { c, lesson: l } = u,
    g = grid(c)
  const list = u.custom ? [...jobs, u.custom] : jobs
  return `<div class="hgTitle"><div><small>HOPPER　/　SM 90</small><h1>H100 SXM　·　GPU 内部</h1></div>${row(btn('flash', 'FlashAttention 分块计算 →', true), btn('guide', '读图指南'), btn('return', '← 返回来源'))}</div>
 <section class="hgBox hgSetup">
 ${row(...levels.map((name, i) => btn('level:' + i, (u.wins[i - 1] ? '✓ ' : '') + name, l === i)))}
 ${l ? `<p>${asks[l]} ${btn('check', '验收')}${u.attempt ? (passed(u) ? '<b> ✓ 通过</b>' : '<em>　再观察下方数据</em>') : ''}</p>` : ''}
 ${row(
   !l
     ? field(
         'job',
         '算子来源',
         list.indexOf(c.job),
         list.map((t) => t.name),
       )
     : '',
   !l || l === 2
     ? field(
         'tile',
         '线程块输出 M × N',
         c.tile,
         shapes.map(([h, w]) => h + ' × ' + w),
       )
     : '',
   !l || l === 3 ? field('buffers', '共享内存', c.buffers - 1, ['单缓冲', '双缓冲']) : '',
   field(
     'wave',
     '调度轮次',
     c.wave,
     range(g.waves).map((i) => i + 1 + ' / ' + g.waves),
   ),
   `<div class="hgShape"><small>BF16 输入　·　FP32 累加</small><b>[${c.job.m}, ${c.job.k}] × [${c.job.k}, ${c.job.n}]</b></div>`,
 )}
 <small>沿用算子维度，使用合成数值。整卡按轮次分配线程块，每轮每个 SM 最多接一块。下方计算所选 warp 的一个输出子块。</small>
 </section>`
}
function die(u: State) {
  const { c } = u,
    g = grid(c),
    { phase } = location(u.step, g.depth)
  let sm = 0
  const gpcs = range(8)
    .map(
      (i) =>
        `<div class="hgGpc"><small>GPC ${i}</small><div>${range(i === 0 || i === 4 ? 9 : 8)
          .map(
            () =>
              `<span>${[sm++, sm++].map((j) => `<button data-h="sm:${j}" aria-label="SM ${j}" title="SM ${j} · ${j < g.active ? '线程块 ' + (132 * c.wave + j) : '本轮空闲'}" class="${c.sm === j ? 'pick' : ''}" ${j >= g.active ? 'disabled' : ''}>${j}</button>`).join('')}</span>`,
          )
          .join('')}</div></div>`,
    )
    .join('')
  return `<section class="hgBox"><div class="hgBetween"><h2>01　整卡调度</h2><b>${g.active} / 132 SM 有任务</b></div>
 <div class="hgChip phase${phase}"><aside>HBM3</aside><div><header>GigaThread　 ·　${num(g.blocks)} 个线程块</header>
 <div class="hgGpcs">${gpcs}</div>
 <div class="hgL2">L2 CACHE　·　50 MB</div></div><aside>HBM3</aside></div>
 <p>点选 SM。每对小格是一个 TPC。亮色为本轮工作，灰色为空闲，金色为当前选中。GPC 分布是教学排布。</p></section>`
}
function detail(u: State) {
  const { c } = u,
    g = grid(c),
    p = location(u.step, g.depth).phase
  const sectors = range(4)
    .map(
      (i) =>
        `<button data-h="warp:${i}" class="${i === c.warp ? 'pick' : ''}"><strong>调度器 ${i}　·　Warp ${i}</strong><span class="${p === 3 || p === 4 ? 'lit' : ''}">寄存器文件</span><div><span>FP32　INT32</span><span class="${p === 4 ? 'lit' : ''}">Tensor Core</span></div></button>`,
    )
    .join('')
  return `<section class="hgBox"><div class="hgBetween"><h2>02　SM ${c.sm}　·　线程块 ${g.block}</h2><b>4 个第四代 Tensor Core</b></div>
 <div class="hgSm"><div class="hgBetween"><small>指令缓存　·　4 个调度分区</small><small>64K × 32 bit 寄存器</small></div>
 <div class="hgSectors">${sectors}</div><div class="hgShared ${p === 2 ? 'lit' : ''}">TMA　→　共享内存 / L1　·　合计 256 KB</div></div>
 ${row(
   field('warp', 'Warp', c.warp, range(4).map(String)),
   field(
     'fragment',
     '子块',
     c.fragment,
     range(g.pieces / 4).map((i) => i + 1 + ' / ' + g.pieces / 4),
   ),
   `<p>行 ${g.row}–${g.row + 15}　列 ${g.col}–${g.col + 7}<br>每块共享内存 ${g.share / 1024} KiB</p>`,
 )}
 <small>每个线程块含 4 个 warp，点分区切换。分区绑定仅用于示意，实际指令由整个 warp 协作执行。</small></section>`
}
function play(u: State) {
  const { step, c } = u,
    g = grid(c),
    { phase: p, slice: s } = location(step, g.depth),
    width = sliceWidth(c.job.k, s)
  const names = [
    `从全局内存读取本线程块的 A 和 B，共 ${num((g.validRows + g.validCols) * width * 2)} 字节。边界以外的数据直接补零。`,
    'L2 是多个 SM 共用的缓存。当前按一次冷读通过 L2，不再重复收取一笔 HBM 读流量。',
    `TMA 将该块搬到共享内存缓冲 ${s % c.buffers}，完成信号到达后 warp 才能读取。`,
    '32 个线程分别装入矩阵片段。每条线程持有 A 的 8 个 BF16、B 的 4 个 BF16 和 4 个 FP32 累加值。',
    `整个 warp 协同执行一次矩阵乘加。${s + 1 < g.depth ? '本轮的 D 留在寄存器中，作为下一轮的 C。' : 'K 方向已算完，可以写回。'}`,
    `将有效的 FP32 输出写回全局内存。整个线程块写回 ${num(g.validRows * g.validCols * 4)} 字节，补零位置不写回。`,
  ]
  return `<section class="hgBox hgPlayer"><div class="hgBetween"><h2>03　数据路径　·　K 分片 ${s + 1} / ${g.depth}</h2>
 ${row(btn('reset', '从头'), btn('prev', '上一步', false, !step), btn('next', '下一步', false, p === 5), btn('play', u.playing ? '暂停' : '自动播放', true), btn('end', '计算到底'))}</div>
 <div class="hgFlow">${phaseNames.map((name, i) => btn('phase:' + i, name, i === p)).join('')}</div>
 <div class="hgNote"><b>${p === 5 ? 'STORE' : 'K ' + s * 16 + '–' + (s * 16 + width - 1)}</b> ${names[p]}</div>
 <label class="hgSeek">跳转分片<input type="range" min="0" max="${g.depth - 1}" value="${s}" data-hfield="slice"><span>步骤 ${step + 1} / ${lastStep(g.depth) + 1}</span></label></section>`
}
function tiles(u: State, t: Slice) {
  const g = grid(u.c),
    { phase, slice } = location(u.step, g.depth)
  const r = u.cell >> 3,
    j = u.cell % 8,
    lane = owner(r, j)
  const f = fragments(lane)
  const d = phase >= 4 ? t.after : t.before
  function matrix(key: 'a' | 'b' | 'd', data: Float32Array, cols: number) {
    const owned = new Set(f[key].map(([i, k]) => i * cols + k))
    const cells = Array.from(data, (v, i) => {
      const y = Math.floor(i / cols),
        x = i % cols
      const focus =
        key === 'd' ? i === u.cell : key === 'a' ? y === r && x === u.term : x === j && y === u.term
      const line = key === 'a' ? y === r : key === 'b' ? x === j : false
      const dim =
        (key !== 'b' && g.row + y >= u.c.job.m) ||
        (key !== 'a' && g.col + x >= u.c.job.n) ||
        (key !== 'd' && slice * 16 + (key === 'a' ? x : y) >= u.c.job.k)
      const name =
        (key === 'd' && phase < 4 ? 'C' : key.toUpperCase()) + '[' + y + ',' + x + '] = ' + fmt(v)
      return `<button data-h="${key}:${i}" title="${name}" aria-label="${name}" class="${focus ? 'focus ' : ''}${line ? 'hgLine ' : ''}${owned.has(i) ? 'owned ' : ''}${dim ? 'pad' : ''}" style="--alpha:${0.1 + 0.74 * Math.min(1, Math.abs(v) / (key === 'd' ? 8 : 2))};--rgb:${v < 0 ? '255,152,82' : '76,207,217'}"></button>`
    }).join('')
    return `<div><b>${key === 'd' ? (phase >= 4 ? 'D' : 'C') : key.toUpperCase()}　${data.length / cols} × ${cols}</b><div class="hgMat" style="--cols:${cols}">${cells}</div></div>`
  }
  const reg = (key: 'a' | 'b' | 'd', buf: Float32Array, cols: number) =>
    f[key]
      .map(([i, k]) =>
        btn(
          key + ':' + (i * cols + k),
          `<small>[${i},${k}]</small> ${fmt(buf[i * cols + k])}`,
          key === 'd' && i * 8 + k === u.cell,
        ),
      )
      .join('')
  const q = products(t, r, j),
    v = q[u.term]
  const aPos = g.row + r,
    bPos = g.col + j
  const padding = aPos >= u.c.job.m || bPos >= u.c.job.n || slice * 16 + u.term >= u.c.job.k
  return `<section class="hgBox">
 <div class="hgBetween"><h2>04　Warp ${u.c.warp}　·　32 条线程协作</h2><code>mma.sync.aligned.m16n8k16.row.col.f32.bf16.bf16.f32</code></div>
 <p>A 的一行乘 B 的一列，加上寄存器中的 C。一次指令产生 128 个累加值，共 2,048 次乘加。点右侧任意格追踪它的计算。</p>
 <div class="hgDual"><div><div class="hgTiles">${matrix('a', t.a, 16)}<span>×</span>${matrix('b', t.b, 8)}<span>+ C →</span>${matrix('d', d, 8)}</div>
 <small>青色为正，橙色为负，斜纹为补零。白框标出当前线程持有的片段，黄色是所选点积和输出。坐标从 0 开始。</small>
 <div class="hgLanes">${range(32)
   .map((i) => btn('lane:' + i, String(i), i === lane))
   .join('')}</div>
 <b>Lane ${lane}　·　${phase < 3 ? '寄存器布局预览' : phase === 5 ? '写回前快照' : '寄存器片段'}</b>
 <div class="hgRegs"><span>A</span><div>${reg('a', t.a, 16)}</div><span>B</span><div>${reg('b', t.b, 8)}</div><span>${phase >= 4 ? 'D' : 'C'}</span><div>${reg('d', d, 8)}</div></div>
 <div class="hgHex">${Array.from(t.regs.slice(lane * 6, lane * 6 + 6), (bits, i) => '<code>' + (i < 4 ? 'A' + i : 'B' + (i - 4)) + ' 0x' + bits.toString(16).padStart(8, '0') + '</code>').join('')}</div>
 <small>两个 BF16 打包到一个 32 位寄存器，低 16 位对应前一个元素。另有 4 个 FP32 累加器。</small></div>
 <div class="hgCalc"><div class="hgBetween"><h3>局部 D[${r},${j}]　·　Lane ${lane}</h3><small>全局 [${aPos},${bPos}]</small></div>
 <div class="hgFormula">${metric('C · 上一轮', fmt(t.before[u.cell]))}<span>+</span>${metric('16 项之和', fmt(q.reduce((n, y) => n + y.a * y.b, 0)))}<span>→</span>${metric(phase < 4 ? 'D · 结果预览' : 'D · 已计算', fmt(t.after[u.cell]))}</div>
 <div class="hgTerms">${q.map((y, i) => btn('term:' + i, `<small>k${slice * 16 + i}</small><span>${fmt(y.a)} × ${fmt(y.b)}</span><b>${fmt(y.a * y.b)}</b>`, u.term === i)).join('')}</div>
 <p>k = ${slice * 16 + u.term}　A 由 Lane ${owner(r, u.term % 8)} 提供，B 由 Lane ${owner(j, u.term % 8)} 提供。按顺序加到这一项时，部分和为 ${fmt(v.acc)}。</p>
 ${padding ? '<p>这个输出超出有效范围。选择其他 warp、SM 或有效行，再修改输入。</p>' : `<form id="hgEdit" class="hgRow"><label>A[${r},${u.term}]<input type="number" min="-16" max="16" step="any" required name="a" value="${v.a}"></label><label>B[${u.term},${j}]<input type="number" min="-16" max="16" step="any" required name="b" value="${v.b}"></label><button type="submit" class="on">修改并重算</button>${u.patched ? '<button type="button" data-h="clear">还原</button>' : ''}</form>`}
 <small>可改一对输入，范围 ±16。先舍入到 BF16，再用 FP32 顺序累加。表中按 k 展开便于检查，芯片内部的归约顺序可能不同。显示最多四位小数。</small></div></div>
 </section>`
}
function schedule(u: State) {
  const c = u.c,
    g = grid(c),
    p = pipeline(c),
    one = pipeline(c, 1)
  const span = Math.min(g.depth, 6)
  const scale = p.stages[span - 1].end
  const bars = (transfer: boolean) =>
    `<div class="hgTrack">${p.stages
      .slice(0, span)
      .map((s, i) => {
        const [x, y] = transfer ? [s.start, s.ready] : [s.issue, s.end]
        return `<button data-h="tick:${i * 5 + (transfer ? 2 : 4)}" title="K${i} · 缓冲 ${s.buffer} · ${fmt(x)}–${fmt(y)} ns" style="left:${(100 * x) / scale}%;width:${(100 * (y - x)) / scale}%">${i}</button>`
      })
      .join('')}</div>`
  return `<section class="hgBox"><h2>05　同一个线程块，能让搬运和计算同时进行吗？</h2>
 <div class="hgStats">${metric('整卡 · Warp MMA 指令', num(g.instructions)) + metric('整卡 · 有效计算占比', percent(g.useful)) + metric('选中块 · 等待数据', p.waiting.toFixed(1) + ' ns') + metric('选中块 · 含写回', p.total.toFixed(1) + ' ns')}</div>
 ${row(btn('buffer:1', '串行 · 单缓冲', c.buffers === 1), btn('buffer:2', '流水 · 双缓冲', c.buffers === 2), `<b>比单缓冲缩短 ${percent(1 - p.total / one.total)}</b>`)}
 <div class="hgTime"><small>TMA 搬运</small>${bars(true)}<small>计算</small>${bars(false)}</div>
 <p>展示前 ${span} 个 K 分片，点击时间块跳转。双缓冲交替使用两块共享内存，计算第 i 块时可预取下一块。整块时间还包含末尾写回。补零浪费 ${percent(1 - g.useful)}，调小 M 方向分块可以减少窄批次的浪费。</p>
 <small>时长为教学估算。按 HBM3 3.35 TB/s 与稠密 BF16 约 989 TFLOP/s 估计，单次搬运和计算分别额外假设 30 ns、12 ns。未模拟逐周期发射、缓存替换、银行冲突及多块并驻。</small></section>`
}
export function display(u: State, t: Slice) {
  return (
    settings(u) + `<div class="hgDual">${die(u) + detail(u)}</div>` + play(u) + tiles(u, t) + schedule(u)
  )
}
export const guide = `<div class="hgBetween"><h2>H100 内部 · 读图指南</h2>${btn('close', '关闭')}</div>
 <p>先用「入门 · 两次累加」。A 是输入，B 是权重。把每个输出矩阵分成线程块，在芯片图点选一个工作中的 SM。一个 SM 可同时容纳多个线程块，本实验一次只给它一个，便于追踪。</p>
 <p>点「Tensor Core MMA」。A 的大小是 16×16，B 是 16×8。先把 D 的一个值算出来，再跳到下一个 K 分片。上一轮的 D 保存在寄存器中，成为下一轮的 C。最后才写回全局内存。</p>
 <p>Warp 由 32 条线程组成，lane 是线程在组内的编号。输出 D[r,c] 的 lane 为 4 × (r mod 8) + ⌊c/2⌋。点击输入格看它对点积的贡献，点击线程看它持有的 A、B 和累加器片段。</p>
 <p>这里演示 warp 级 mma.sync。Hopper 还支持其他路径，例如 warp group 级 WGMMA。没有把一条指令等同于一个硬件周期。132 个 SM 与每 SM 4 个第四代 Tensor Core 来自 H100 SXM，整片 GH100 架构图有 144 个 SM。图中省略部分单元，位置和调度为示意。</p>
 <p><a href="https://developer.nvidia.com/blog/nvidia-hopper-architecture-in-depth/" target="_blank" rel="noopener">NVIDIA Hopper 架构图 3、4 ↗</a>　<a href="https://docs.nvidia.com/cuda/parallel-thread-execution/index.html#warp-level-matrix-fragment-mma-16816-float" target="_blank" rel="noopener">PTX 矩阵片段 ↗</a>　<a href="https://docs.nvidia.com/cuda/hopper-tuning-guide/index.html" target="_blank" rel="noopener">Hopper 调优指南 ↗</a>　<a href="https://www.nvidia.com/en-us/data-center/h100/" target="_blank" rel="noopener">产品规格 ↗</a></p>`

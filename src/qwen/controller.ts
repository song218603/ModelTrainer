import { initial, placement, operations, type Setup } from './model.ts'
import { ms, topology, placementView, operationsView, hardwareView } from './views.ts'
import { monitor } from './monitor.ts'
import { drawBase } from '../shared/base-art.ts'
import { num, pad as fmt } from '../shared/format.ts'
import { $, within } from '../shared/dom.ts'
import { sigmoid } from './alignment.ts'

const refs = [
  ['Qwen3-8B 配置', 'https://huggingface.co/Qwen/Qwen3-8B/blob/main/config.json'],
  [
    'Qwen3 源码',
    'https://github.com/huggingface/transformers/blob/v4.51.3/src/transformers/models/qwen3/modeling_qwen3.py',
  ],
  ['Hopper 架构', 'https://developer.nvidia.com/blog/nvidia-hopper-architecture-in-depth/'],
  ['H100 SXM', 'https://www.nvidia.com/en-us/data-center/h100/'],
  ['DGX B200', 'https://www.nvidia.com/en-us/data-center/dgx-b200/'],
  ['SFT', 'https://huggingface.co/docs/trl/en/sft_trainer'],
  ['DPO 论文', 'https://arxiv.org/abs/2305.18290'],
  ['RLHF 论文', 'https://arxiv.org/abs/2203.02155'],
  ['PPO 论文', 'https://arxiv.org/abs/1707.06347'],
]
const sources = refs
  .map(([k, u]) => '<a target="_blank" rel="noopener" href="' + u + '">' + k + ' ↗</a>')
  .join('')

const hardwareTitle = 'H100 × B200'
export function startQwen() {
  const root = $('studio')
  const get = within(root)
  root.innerHTML = `<section class="landscape"><canvas id="qSky" aria-hidden="true"></canvas><div class="brief"><div class="row"><span class="qTag">开源模型实验室</span><button id="qHelp">实验指南 ↗</button></div><h1>Qwen3-8B</h1><p>36 层解码器　·　32 个查询头　·　8 个键值头</p></div></section>
 <div class="qTabs">${['模型分卡', '逐层计算', hardwareTitle, '训练监控'].map((t, i) => '<button data-page="' + i + '"><small>0' + (i + 1) + '</small>' + t + '</button>').join('')}</div>
 <div id="qSettings"></div><div id="qBody"></div><div id="qResource" hidden></div><div id="qWatch" hidden></div>
 <details class="qFooter"><summary>模型依据、训练算法与硬件资料</summary><div class="qLinks">${sources}</div></details>
 <dialog id="qManual"><div class="row"><h2>第一次拆开 Qwen3-8B</h2><button id="qClose" class="icon">×</button></div>
 <h3>1　看一张卡负责什么</h3><p>默认有两台八卡服务器。选 GPU 00，再点 GPU 08。每台把一组连续的层切给 8 张卡。TP 切层内矩阵，PP 分前后阶段，DP 复制整套模型。</p>
 <h3>2　走一遍计算</h3><p>点一个层号进入逐层计算。每次只展开一个算子，观察数据形状和归约。张量省略大小为 1 的批次维。层和卡均从 0 编号。</p>
 <h3>3　处理快慢卡</h3><p>在硬件页选择「重做混跑挑战」。移动分界线，试着让两段耗时接近。显存只检查常驻状态，性能用教学假设估算。</p>
 <h3>4　动手训练</h3><p>在监控页先走一步，再连续运行。用 SFT 的参数接着做 DPO 或 RLHF，可比较正确与错误标注。这里只训练极小模型，曲线并非 Qwen 的训练日志。</p>
 <div class="qLinks">${sources}</div></dialog>`
  drawBase(get('qSky') as HTMLCanvasElement)
  const dialog = get('qManual') as HTMLDialogElement
  const pause = monitor(get('qWatch'))
  get('qClose').onclick = () => dialog.close()
  function guide() {
    pause()
    dialog.showModal()
  }
  get('qHelp').onclick = guide
  let c: Setup = { ...initial },
    rank = 0,
    layer = 0,
    page = 0,
    op = 0
  const tabs = root.querySelectorAll<HTMLButtonElement>('[data-page]')
  tabs.forEach(
    (b, i) =>
      (b.onclick = () => {
        page = i
        render()
      }),
  )
  const body = get('qBody'),
    settings = get('qSettings')

  function choose(key: keyof Setup, label: string, values: (string | number)[]) {
    const options = values.map((v) => {
      const name = v === 'mix' ? 'H100 + B200' : typeof v === 'number' ? num(v) : v
      return `<option value="${v}" ${c[key] === v ? 'selected' : ''}>${name}</option>`
    })
    return `<label>${label}<select id="q-${key}">${options.join('')}</select></label>`
  }
  function render() {
    pause()
    tabs.forEach((b, i) => b.setAttribute('aria-pressed', String(i === page)))
    get('qWatch').hidden = page !== 3
    body.hidden = settings.hidden = page === 3
    const plan = placement(c)
    get('qResource').hidden = page !== 3
    if (page === 3) {
      const high = plan.ranks.reduce((a, b) => (a.stateGB / a.cap > b.stateGB / b.cap ? a : b))
      get('qResource').innerHTML =
        `<div class="qBetween"><b>Qwen3-8B 预训练估算 · ${c.gpus} 卡</b><span>TP ${c.tp}　PP ${c.pp}　DP ${plan.dp}</span><span>每步 ${num(c.seq * 64)} token</span><span>${plan.blocked ? '常驻状态超出显存' : ms(plan.ms) + ' / 步　·　' + num(Math.round(plan.rate)) + ' token/s'}</span></div><small>最紧张的是 GPU ${fmt(high.rank)}，常驻 ${high.stateGB.toFixed(2)} / ${high.cap} GB，未计激活。下方曲线来自独立的双参数模型，不代表这台集群的训练结果。</small>`
      return
    }
    const { gpus, tp, pp } = c
    const { ranks, dp } = plan
    const r = ranks[rank]
    if (layer < r.first || layer > r.last) layer = r.first
    settings.innerHTML =
      choose('gpus', 'GPU 数', [8, 16, 32, 64]) +
      choose('hardware', '每台 8 卡', gpus === 8 ? ['H100', 'B200'] : ['H100', 'B200', 'mix']) +
      choose('tp', '张量 TP', [1, 2, 4, 8]) +
      choose(
        'pp',
        '流水线 PP',
        [1, 2, 4].filter((p) => tp * p <= gpus),
      ) +
      choose('seq', '序列长度', [512, 2048, 4096, 8192]) +
      '<div><small>副本 DP</small><b>' +
      dp +
      '</b></div><button id="qDefault">恢复默认</button>'
    settings.querySelectorAll('select').forEach(
      (s) =>
        (s.onchange = () => {
          const key = s.id.slice(2)
          c = { ...c, [key]: key === 'hardware' ? s.value : Number(s.value) }
          if (c.gpus === 8 && c.hardware === 'mix') c.hardware = 'H100'
          if (c.tp * c.pp > c.gpus) c.pp = c.gpus / c.tp
          rank = Math.min(rank, c.gpus - 1)
          render()
        }),
    )
    get('qDefault').onclick = () => {
      c = { ...initial }
      rank = op = layer = 0
      render()
    }

    const map = topology(c, plan, rank, layer)
    if (page === 0) {
      body.innerHTML = placementView(c, plan, map)
      get('traceQ').onclick = () => {
        page = 1
        op = 0
        render()
      }
    } else if (page === 1) {
      const rows = operations(c, r, layer)

      body.innerHTML = operationsView(rows, op, map)
      const dims: Record<number, [string, number, number]> = {
        2: ['Q', 4096, 4096 / tp],
        5: ['O', 4096 / tp, 4096],
        7: ['Gate', 4096, 12288 / tp],
        8: ['Down', 12288 / tp, 4096],
      }
      if (dims[op]) {
        const [label, k, n] = dims[op]
        body.insertAdjacentHTML(
          'afterbegin',
          `<button class="hgJump" data-kernel="Qwen3 · GPU ${rank} · L${layer} · ${label} 投影" data-m="${c.seq}" data-k="${k}" data-n="${n}">在 H100 上追踪这次 ${label} 投影 →</button>`,
        )
      }
      body.querySelectorAll<HTMLButtonElement>('[data-op]').forEach(
        (b) =>
          (b.onclick = () => {
            op = +b.dataset.op!
            render()
          }),
      )
      if (get('nextStage'))
        get('nextStage').onclick = () => {
          rank = r.pipe[r.p + 1]
          layer = r.last + 1
          op = 0
          render()
        }
      if (get('prevStage'))
        get('prevStage').onclick = () => {
          rank = r.pipe[r.p - 1]
          layer = r.first - 1
          op = 10
          render()
        }
      get('qPrev').onclick = () => {
        op--
        render()
      }
      get('qNext').onclick = () => {
        if (op < rows.length - 1) op++
        else page = 3
        render()
      }
      const score = get('scoreQ') as HTMLInputElement
      function attend() {
        const v = Number(score.value),
          p = sigmoid(v)
        get('scoreVal').textContent = v.toFixed(1)
        get('attBars').firstElementChild!.setAttribute('style', 'width:' + 100 * (1 - p) + '%')
        get('attOutput').textContent =
          'softmax → [' +
          (1 - p).toFixed(3) +
          ', ' +
          p.toFixed(3) +
          ']　输出 = ' +
          (1 - p).toFixed(3) +
          ' × 2 + ' +
          p.toFixed(3) +
          ' × 6 ≈ ' +
          (2 + 4 * p).toFixed(3)
      }
      score.oninput = attend
      attend()
    } else {
      body.innerHTML = hardwareView(c, plan, map)
      get('retryQ').onclick = () => {
        c = { ...initial }
        rank = 0
        render()
      }
      if (pp === 2) {
        const slider = get('qCut') as HTMLInputElement
        slider.oninput = () => {
          get('qCutLabel').textContent = slider.value
          get('qRest').textContent = String(36 - Number(slider.value))
        }
        slider.onchange = () => {
          c.cut = +slider.value
          render()
          get('qCut').focus({ preventScroll: true })
        }
      }
    }
    body.querySelectorAll<HTMLButtonElement>('[data-rank]').forEach(
      (b) =>
        (b.onclick = () => {
          rank = +b.dataset.rank!
          if (page === 2) page = 0
          render()
        }),
    )
    body.querySelectorAll<HTMLButtonElement>('[data-layer]').forEach(
      (b) =>
        (b.onclick = () => {
          layer = +b.dataset.layer!
          rank = r.pipe.find((i) => ranks[i].first <= layer && ranks[i].last >= layer)!
          if (page === 0) op = 1
          page = 1
          render()
        }),
    )
    const select = get('qRank') as HTMLSelectElement | null
    if (select)
      select.onchange = () => {
        rank = +select.value
        render()
      }
  }
  render()
  return { guide, pause }
}

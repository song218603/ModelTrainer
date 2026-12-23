import { drawBase } from '../shared/base-art.ts'
import { $, within } from '../shared/dom.ts'
import { pad } from '../shared/format.ts'
import { readSaved, save } from '../shared/storage.ts'
import { model, place, adjust, traffic, series, tokens, type Layout } from './moe.ts'
import { dual } from './dualpipe.ts'
import { btn, options, tName } from './controls.ts'
import { missions, evaluate } from './missions.ts'
import { placementView } from './placement-view.ts'
import { routingView } from './routing-view.ts'
import { trafficView } from './traffic-view.ts'
import { pipeView } from './pipeline-view.ts'

export function startDeepSeek() {
  const host = $('deep')
  const el = within(host)
  const saved = 'mt-deep-v1'
  const stored = readSaved(saved)
  const wins = missions.map((_, i) => Array.isArray(stored) && stored[i] === true)
  let page = 0,
    t = 0,
    layer = 3,
    layout: Layout = 'block',
    gpu = 0,
    expert = 0,
    group = 0
  let manual: number[] | undefined
  let gamma = 0.005,
    round = 0,
    b = model(),
    merge = true,
    stage = 0,
    cell = -1,
    pp = 4,
    m = 8,
    overlap = false,
    cursor = 0,
    follow = -1
  let hint = false,
    verdict = '',
    timer = 0
  host.innerHTML = `<section class="landscape"><canvas id="dsSky" aria-hidden="true"></canvas><div class="brief"><div class="row"><span class="qTag">MoE · 专家并行</span><button id="dsHelp">实验指南 ↗</button></div><h1>DeepSeek-V3</h1><p>256 个路由专家　·　每个 token 选 8 个　·　1 个共享专家</p></div></section>
 <button class="vEntry" id="deepV3">进入训练基地　·　从集群搭建到 14.8T token 预训练 →</button>
 <div id="dsTabs"></div><section id="dsMission" class="dsPanel"></section><div id="dsContent"></div>
 <details class="dsPanel"><summary>公开配置、模拟假设与资料</summary><p>V3 主干 61 层，L00–02 为稠密前馈，L03–60 使用 MoE。论文训练使用 2,048 张 H800，PP16 与跨 8 节点的 EP64。本实验取其中一个 EP 组，不表示整个集群。每节点一组 32 个专家，机内映射可以改变。共享分支在源端处理，不占 Top-8 名额。</p>
 <p>门控 logit 与专家输出的一个分量来自确定性合成数据。每批 128 个 token，每卡发起两个，汉字只是标签。没有加载模型权重。偏置更新在同批上重复以便对照，未加入序列辅助损失。通信字节只算向量载荷，忽略缩放因子、元数据、对齐与拥塞。DualPipe 展示独立的 PP 排程，图中时间不由当前小批量的网络字节数推算。</p>
 <div class="dsRow"><a href="https://arxiv.org/html/2412.19437v1" target="_blank" rel="noopener">V3 技术报告 §2–3 ↗</a><a href="https://huggingface.co/deepseek-ai/DeepSeek-V3/blob/main/config.json" target="_blank" rel="noopener">模型配置 ↗</a><a href="https://github.com/deepseek-ai/DeepSeek-V3/blob/main/inference/model.py" target="_blank" rel="noopener">Gate 实现 ↗</a><a href="https://github.com/deepseek-ai/DualPipe/blob/main/dualpipe/dualpipe.py" target="_blank" rel="noopener">DualPipe 源码 ↗</a></div></details>
 <dialog id="dsGuide"><div class="dsRow dsSpread"><h2>第一次跟踪一个 token</h2><button id="dsClose">关闭</button></div>
 <h3>01　看专家住在哪里</h3><p>先看 T000。它从 GPU 00 出发，绿色小格是入选专家。点一张卡，再选中一个专家，就能反查它收到的 token。试着换一种放置，观察专家编号和所在卡的区别。</p>
 <h3>02　看路由器选了谁</h3><p>每个 token 都有 256 个分数。通常先筛 4 组，再从中选 8 个专家。偏置影响入选，不参与最后的归一化。表格里的值是模拟输入，按公开规则计算。</p>
 <h3>03　看数据如何移动</h3><p>切到 All-to-All，点播放。观察 IB 跨机、NVLink 机内与反向合并。动画把可并行的收发拆开慢放。通信矩阵展示整批流量，路径图只跟随一个 token。</p>
 <h3>04　让两个方向同时工作</h3><p>在 DualPipe 里定位配对任务，观察注意力计算如何覆盖另一份微批的分发。点追踪可高亮一份微批的前向、反向与延迟权重梯度。</p>
 <p>四个页签各有一关。切换页签会保留当前实验，点「重开本关」载入独立起点。达标后点「检查方案」，通关标记保存在浏览器中。</p></dialog>`
  drawBase(el('dsSky') as HTMLCanvasElement)
  const dialog = el('dsGuide') as HTMLDialogElement
  const content = el('dsContent')
  function guide() {
    pause()
    dialog.showModal()
  }
  el('dsHelp').onclick = guide
  el('dsClose').onclick = () => dialog.close()
  function pause() {
    window.clearInterval(timer)
    timer = 0
    const play = host.querySelector('[data-ds="play"]')
    if (play) {
      play.textContent = '播放'
      play.setAttribute('aria-pressed', 'false')
    }
  }
  function open(i: number) {
    page = i
    hint = false
    verdict = ''
    cell = -1
    stage = 0
  }
  function reset() {
    hint = false
    verdict = ''
    if (page === 3) {
      pp = 4
      m = 8
      overlap = false
      cursor = 0
      follow = -1
      return
    }
    manual = undefined
    layer = 3
    t = gpu = expert = group = round = stage = 0
    layout = 'block'
    gamma = 0.005
    merge = page !== 2
    cell = -1
    b = model(3, page === 2 ? 8 : 4)
  }
  function changeToken(n: number) {
    t = (n + 128) % 128
    stage = 0
    cell = -1
    group = b.routes[t].groups[0].node
  }
  function move(dir: number) {
    if (page < 2) changeToken(t + dir)
    if (page === 2) stage = Math.min(6, Math.max(0, stage + dir))
    if (page === 3) cursor = Math.min(dual(pp, m, overlap).events.length - 1, Math.max(0, cursor + dir))
  }
  function last() {
    return page < 2
      ? t === tokens.length - 1
      : page === 2
        ? stage === 6
        : cursor === dual(pp, m, overlap).events.length - 1
  }
  function focusEvent() {
    const timeline = el('dsTimeline'),
      selected = timeline?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (!selected || !timeline) return
    const x = selected.getBoundingClientRect().left - timeline.getBoundingClientRect().left
    if (x < 45 || x + selected.offsetWidth > timeline.clientWidth)
      timeline.scrollLeft += x - timeline.clientWidth / 3
  }
  function render(check = false) {
    let html: string,
      score: number,
      speedup = 1
    if (page === 3) {
      const plan = dual(pp, m, overlap),
        baseline = overlap ? dual(pp, m, false) : plan
      score = plan.idle
      speedup = baseline.span / plan.span
      html = pipeView(plan, baseline, { p: pp, m, overlap, at: cursor, follow, playing: !!timer })
    } else {
      const pl = place(b, layout, manual)
      if (page === 0) {
        score = Math.max(...pl.load)
        if (!pl.cards[gpu].includes(expert)) expert = pl.cards[gpu][0]

        html = placementView(b, pl, { t, gpu, expert, layout, manual: !!manual, peak: score })
      } else if (page === 1) {
        score = Math.max(...b.hits)
        html = routingView(b, pl, { t, group, round, gamma, max: score })
      } else {
        const net = traffic(b, pl, merge)
        score = net.copies
        html = trafficView(b, net, { t, stage, merge, cell, playing: !!timer })
      }
    }
    const { pass, baselineMissing, message } = evaluate(page, {
      score,
      layer,
      limit: b.limit,
      round,
      stage,
      pp,
      speedup,
    })
    if (check) {
      if (pass) {
        wins[page] = true
        save(saved, wins)
      }
      verdict = message
    }
    const mission = missions[page]
    const value = page === 3 ? (score * 100).toFixed(2) + '%' : score + ' 份'
    el('dsTabs').innerHTML = missions
      .map(({ name: n }, i) => btn('tab-' + i, (wins[i] ? '✓ ' : '0' + (i + 1) + '　') + n, i === page))
      .join('')
    el('dsMission').innerHTML =
      `<div class="dsRow dsSpread"><div><h2>${mission.title}　<small>${mission.metric} · ${value}</small></h2><p>${mission.goal}</p></div><div class="dsRow">${btn('reset', '重开本关')}${btn('hint', '提示', hint)}${btn('check', '检查方案')}${wins[page] && page < 3 ? btn('advance', '下一关 →') : ''}</div></div>
    ${baselineMissing ? '<p class="dsWarn">当前沿用其他设置。点「重开本关」载入标准题。</p>' : ''}${hint ? '<p>' + mission.hint + '</p>' : ''}${verdict ? '<p class="dsAnswer" role="status">' + verdict + '</p>' : ''}`
    const prior = content.querySelector('.dsScroll')?.scrollLeft || 0
    const control =
      page === 3
        ? ''
        : `<div class="dsRow dsToolbar">${options(
            'dsLayer',
            'MoE 层',
            series(58).map((i) => i + 3),
            layer,
          )}${options('dsToken', '追踪', tokens.map(tName), tName(t))}${btn('tokenPrev', '上一枚')}${btn('tokenNext', '下一枚')}${page !== 2 ? btn('play', timer ? '暂停' : '播放', !!timer) : ''}<span>源卡 G${pad(b.routes[t].source)}　·　128 个模拟 token</span>${btn('route', '查看选路')}${btn('traffic', '跟随收发 →')}</div>`

    content.innerHTML = control + html
    const scroll = content.querySelector('.dsScroll')
    if (scroll) scroll.scrollLeft = prior
  }
  host.addEventListener('click', (e) => {
    const key = (e.target as Element).closest<HTMLButtonElement>('[data-ds]')?.dataset.ds
    if (!key) return
    const [cmd, value] = key.split('-'),
      n = Number(value)
    const wasPlaying = !!timer
    pause()
    verdict = ''
    switch (cmd) {
      case 'tab':
        open(n)
        break
      case 'advance':
        open(page + 1)
        reset()
        break
      case 'reset':
        reset()
        break
      case 'hint':
        hint = !hint
        break
      case 'check':
        render(true)
        return
      case 'lay':
        manual = undefined
        layout = value as Layout
        break
      case 'swap': {
        const other = Number((el('dsSwap') as HTMLSelectElement).value)
        manual = place(b, layout, manual).gpu.slice()
        ;[manual[expert], manual[other]] = [manual[other], manual[expert]]
        gpu = manual[expert]
        break
      }
      case 'expert':
      case 'find':
        if (cmd === 'find') open(0)
        expert = n
        gpu = place(b, layout, manual).gpu[n]
        break
      case 'gpu':
        gpu = n
        break
      case 'group':
        group = n
        break
      case 'bestGroup':
        group = b.routes[t].groups[0].node
        break
      case 'token':
        changeToken(n)
        break
      case 'tokenPrev':
        changeToken(t - 1)
        break
      case 'tokenNext':
        changeToken(t + 1)
        break
      case 'route':
        open(1)
        group = b.routes[t].groups[0].node
        break
      case 'traffic':
        open(2)
        break
      case 'adjust':
        for (let i = 0; i < n; i++) {
          b = adjust(b, gamma)
          round++
        }
        break
      case 'clearBias':
        b = model(layer, b.limit)
        round = 0
        break
      case 'limit':
        b = model(layer, b.limit === 4 ? 8 : 4, b.bias)
        stage = 0
        cell = -1
        break
      case 'merge':
        merge = !merge
        stage = 0
        cell = -1
        break
      case 'step':
        stage = n
        break
      case 'cell':
        cell = n * 8 + Number(key.split('-')[2])
        break
      case 'overlap':
        overlap = !overlap
        break
      case 'slot':
        cursor = n
        break
      case 'follow':
        follow = n
        break
      case 'unfollow':
        follow = -1
        break
      case 'firstPair':
        cursor = dual(pp, m, overlap).events.findIndex((s) => s.jobs.length === 2)
        follow = -1
        break
      case 'rewind':
        cursor = stage = 0
        break
      case 'back':
        move(-1)
        break
      case 'next':
        move(1)
        break
      case 'play':
        if (wasPlaying) break
        if (last()) {
          if (page < 2) changeToken(0)
          else if (page === 2) stage = 0
          else cursor = 0
        } else move(1)
        if (!last())
          timer = window.setInterval(
            () => {
              move(1)
              if (last()) pause()
              render()
              focusEvent()
            },
            page === 3 ? 550 : page === 2 ? 2100 : 1400,
          )
        break
    }
    render()
    focusEvent()
    if (cmd === 'play' && wasPlaying) host.querySelector<SVGSVGElement>('.dsFlow svg')?.pauseAnimations()
  })
  host.addEventListener('change', (e) => {
    const target = e.target as HTMLSelectElement | HTMLInputElement
    if (target.id === 'dsSwap') return
    pause()
    verdict = ''
    const v = Number(target.value)
    switch (target.id) {
      case 'dsLayer':
        manual = undefined
        layer = v
        round = stage = 0
        b = model(layer, b.limit)
        cell = -1
        break
      case 'dsToken':
        changeToken((target as HTMLSelectElement).selectedIndex)
        break
      case 'dsGamma':
        gamma = v
        break
      case 'dsPP':
        pp = v
        m = pp * 2
        cursor = 0
        follow = -1
        break
      case 'dsMB':
        m = v
        cursor = 0
        follow = -1
        break
      case 'dsCursor':
        cursor = v
        break
    }
    render()
    focusEvent()
    el(target.id)?.focus({ preventScroll: true })
  })
  render()
  return { guide, pause, placement: () => ({ layer, layout, map: place(b, layout, manual).gpu }) }
}

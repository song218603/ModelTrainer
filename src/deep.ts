import { drawBase } from './base-art'
import { model, place, adjust, traffic, series, tokens, nodes, nodeOf, type Layout } from './moe'
import { dual } from './dual'
import {
  btn,
  pad,
  n3,
  eName,
  metric,
  options,
  flowSVG,
  flowStages,
  trafficTable,
  payload,
  pipeView,
} from './deepViews'
const names = ['专家部署', 'Token 路由', 'All-to-All', 'DualPipe']
const goals = [
  [
    '拆开热点',
    '每卡放 4 个专家，把最忙 GPU 的任务数降到 36 以内。',
    '找出同一卡上的高负载专家。试试把相邻的专家轮流分给同一节点内的 8 张卡。',
  ],
  [
    '缓解专家过载',
    '保持每个 token 选 8 个专家，让单个专家的最高负载不超过 12。',
    '观察最忙的专家。用小步长多更新几次偏置，再看看选中的专家和最终权重。',
  ],
  [
    '节省跨机带宽',
    '全批跨机分发降至 480 份以内，再跟随一次 token 走到合并。',
    '比较不限制节点与最多 4 个节点。发往同一节点的向量能否只传一份？',
  ],
  [
    '填满流水线',
    '用 4 段流水线把空闲率降至 5% 以下，同时让配对比串行快至少 25%。',
    '开启重叠，让每一端多注入几份微批，观察填充和排空时间在全步中的占比。',
  ],
]
const samples = [
  '深',
  '度',
  '学',
  '习',
  '让',
  '模',
  '型',
  '看',
  '懂',
  '不',
  '同',
  '语',
  '言',
  '。',
  '今',
  '天',
]
const tName = (t: number) => 'T' + String(t).padStart(3, '0') + ' · ' + samples[t % samples.length]
const layouts: Record<Layout, string> = { block: '连续放置', stripe: '轮流放置', balance: '按负载放置' }
const targets = ['最忙卡', '最忙专家', '跨机分发', '流水线空闲']
export function startDeep() {
  const host = document.getElementById('deep')!
  const el = (id: string) => host.querySelector<HTMLElement>('#' + id)!
  const saved = 'mt-deep-v1'
  let wins: boolean[] = [false, false, false, false]
  try {
    const a = JSON.parse(localStorage.getItem(saved) || 'null')
    if (Array.isArray(a)) wins = wins.map((_, i) => a[i] === true)
  } catch {}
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
    timer = 0,
    goalLayer = true
  host.innerHTML = `<section class="landscape"><canvas id="dsSky" aria-hidden="true"></canvas><div class="brief"><div class="row"><span class="qTag">MoE · 专家并行</span><button id="dsHelp">实验指南 ↗</button></div><h1>DeepSeek-V3</h1><p>256 个路由专家　·　每个 token 选 8 个　·　1 个共享专家</p></div></section>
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
      ? t === 127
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
    const pl = place(b, layout, manual),
      net = traffic(b, pl, merge),
      r = b.routes[t]
    const peak = Math.max(...pl.load),
      max = Math.max(...b.hits)
    const pipeline = dual(pp, m, overlap)
    goalLayer = page === 3 || layer === 3
    const pass =
      [
        peak <= 36 && round === 0 && b.limit === 4,
        max <= 12 && b.limit === 4,
        net.copies <= 480 && stage === 6,
        pp === 4 && pipeline.idle < 0.05 && dual(pp, m, false).span / pipeline.span >= 1.25,
      ][page] && goalLayer
    const baselineMissing =
      !goalLayer || (page === 0 && (round > 0 || b.limit !== 4)) || (page === 1 && b.limit !== 4)
    if (check) {
      if (pass) {
        wins[page] = true
        try {
          localStorage.setItem(saved, JSON.stringify(wins))
        } catch {}
        verdict = [
          '分卡调整成功。专家的总调用次数没有改变。',
          '过载下降了。入选集合变化也可能影响模型输出。',
          '传输预算达标。合并同节点流量可减少跨机重复发送。',
          '调度达标。多微批能摊薄填充与排空开销，但会改变每步工作量。',
        ][page]
      } else
        verdict = baselineMissing
          ? '请点「重开本关」返回 L03 标准题，再试一次。'
          : page === 2 && net.copies <= 480
            ? '流量达标了。请把路径播放到最后一步再检查。'
            : '还没达标。' + goals[page][2]
    }
    el('dsTabs').innerHTML = names
      .map((n, i) => btn('tab-' + i, (wins[i] ? '✓ ' : '0' + (i + 1) + '　') + n, i === page))
      .join('')
    el('dsMission').innerHTML =
      `<div class="dsRow dsSpread"><div><h2>${goals[page][0]}　<small>${targets[page]} · ${[peak + ' 份', max + ' 份', net.copies + ' 份', (pipeline.idle * 100).toFixed(2) + '%'][page]}</small></h2><p>${goals[page][1]}</p></div><div class="dsRow">${btn('reset', '重开本关')}${btn('hint', '提示', hint)}${btn('check', '检查方案')}${wins[page] && page < 3 ? btn('advance', '下一关 →') : ''}</div></div>
    ${baselineMissing ? '<p class="dsWarn">当前沿用其他设置。点「重开本关」载入标准题。</p>' : ''}${hint ? '<p>' + goals[page][2] + '</p>' : ''}${verdict ? '<p class="dsAnswer" role="status">' + verdict + '</p>' : ''}`
    const prior = content.querySelector('.dsScroll')?.scrollLeft || 0
    const control =
      page === 3
        ? ''
        : `<div class="dsRow dsToolbar">${options(
            'dsLayer',
            'MoE 层',
            series(58).map((i) => i + 3),
            layer,
          )}${options('dsToken', '追踪', tokens.map(tName), tName(t))}${btn('tokenPrev', '上一枚')}${btn('tokenNext', '下一枚')}${page !== 2 ? btn('play', timer ? '暂停' : '播放', !!timer) : ''}<span>源卡 G${pad(r.source)}　·　128 个模拟 token</span>${btn('route', '查看选路')}${btn('traffic', '跟随收发 →')}</div>`
    let html = ''
    if (page === 0) {
      const marked = new Set(r.picks.map((p) => p.id))
      const map = nodes
        .map(
          (n) =>
            '<div class="dsNode"><small>N' +
            n +
            '</small>' +
            nodes
              .map((k) => {
                const g = n * 8 + k
                return (
                  '<button class="dsGPU ' +
                  (r.source === g ? 'source' : '') +
                  '" data-ds="gpu-' +
                  g +
                  '" aria-pressed="' +
                  (g === gpu) +
                  '"><span>G' +
                  pad(g) +
                  '<b>' +
                  pl.load[g] +
                  '</b></span><div>' +
                  pl.cards[g]
                    .map(
                      (e) =>
                        '<i data-ds="expert-' +
                        e +
                        '" title="E' +
                        e +
                        ' · ' +
                        b.hits[e] +
                        ' 份" class="' +
                        (marked.has(e) ? 'active' : '') +
                        '" style="--heat:' +
                        (0.06 + (b.hits[e] / max) * 0.65) +
                        '">' +
                        String(e).padStart(3, '0') +
                        '</i>',
                    )
                    .join('') +
                  '</div></button>'
                )
              })
              .join('') +
            '</div>',
        )
        .join('')
      const best = pl.load.indexOf(peak)
      if (!pl.cards[gpu].includes(expert)) expert = pl.cards[gpu][0]
      const active = tokens.filter((i) => b.routes[i].picks.some((p) => p.id === expert))
      html = `<div class="dsGrid"><div class="dsPanel"><div class="dsRow dsSpread"><h2>8 台 × 8 卡 · EP64</h2><div class="dsRow">${Object.entries(
        layouts,
      )
        .map(([k, v]) => btn('lay-' + k, v, !manual && k === layout))
        .join('')}</div></div>
    <p>点小格选专家。绿色为当前 token 入选，橙色越深，整批负载越高。卡号旁的数字是本卡总任务数。</p><div class="dsScroll"><div class="dsMap">${map}</div></div></div>
    <div class="dsPanel"><div class="dsRow dsSpread"><h2>GPU ${pad(gpu)} · N${nodeOf(gpu)}</h2>${btn('gpu-' + best, '定位最忙卡')}</div>
    <div class="dsStats">${metric('本卡任务', pl.load[gpu])}${metric('每卡均值', 16)}${metric('峰均比', n3(peak / 16) + '×')}</div>
    ${pl.cards[gpu].map((e) => '<button class="dsHit" data-ds="expert-' + e + '" aria-pressed="' + (e === expert) + '">' + eName(e) + '<span><i style="width:' + (100 * b.hits[e]) / max + '%"></i></span>' + b.hits[e] + ' 份</button>').join('')}
    <div class="dsRow dsSwap"><label>${eName(expert)} 换到<select id="dsSwap" aria-label="同节点内互换专家">${series(
      32,
    )
      .map((i) => 32 * nodeOf(gpu) + i)
      .filter((id) => pl.gpu[id] !== gpu)
      .map(
        (id) =>
          '<option value="' +
          id +
          '">G' +
          pad(pl.gpu[id]) +
          ' · ' +
          eName(id) +
          ' (' +
          b.hits[id] +
          ' 份)</option>',
      )
      .join('')}</select></label>${btn('swap', '互换')}</div>
    <small>${manual ? '手动布局已固定。选择放置方案可取消手动调整。' : '在节点内互换两个专家。括号内是对方的任务数。'}</small>
    <h3>${eName(expert)} 接收的 token</h3><div class="dsRow dsTiny">${active.map((i) => btn('token-' + i, 'T' + i, t === i)).join('') || '本批没有入选'}</div>
    <h3>${tName(t)} → 8 个专家</h3><div class="dsRow dsTiny">${r.picks.map((p) => btn('expert-' + p.id, eName(p.id) + ' · G' + pad(pl.gpu[p.id]), expert === p.id)).join('')}</div>
    <p>共享专家另行处理每一个 token。4 个路由专家的三组矩阵共有 ${(4 * 3 * 7168 * 2048).toLocaleString('en-US')} 个参数。</p>
    <details><summary>三种放置怎样比较？</summary><p>手动调整仅在本层的模拟布局中生效，切换层时重置。连续放置让相邻 4 个专家同卡。轮流放置按编号余数分卡。按负载放置将本批热门专家优先放到任务最少且仍有空位的 GPU。这是已知需求的对照实验，未计迁移开销。</p></details></div></div>`
    } else if (page === 1) {
      const g = r.groups.find((o) => o.node === group)!
      const chosen = new Set(r.picks.map((p) => p.id))
      const sum = r.picks.reduce((a, p) => a + p.raw, 0)
      const hot = b.hits.indexOf(max)
      html = `<div class="dsGrid"><div class="dsPanel"><h2>① 计算亲和分数，选出候选节点</h2>
    <p>门控把 7,168 维向量投影成 256 个 logit。对每个做 sigmoid，再加平衡偏置。按每组最高两分之和排序，保留 ${b.limit} 个组。点组号查看全部 32 名专家。</p>
    <div class="dsGroups">${r.groups.map((o, i) => '<button class="' + (i < b.limit ? 'kept' : '') + '" data-ds="group-' + o.node + '" aria-pressed="' + (group === o.node) + '">N' + o.node + '<b>' + n3(o.score) + '</b><small>' + (i < b.limit ? '候选' : '排除') + '</small></button>').join('')}</div>
    <div class="dsRow dsSpread"><h3>N${group} 的组分　${n3(r.scores[g.ids[0]].adjusted)} + ${n3(r.scores[g.ids[1]].adjusted)}</h3>${btn('bestGroup', '最高分组')}</div>
    <div class="dsScore"><div><b>专家</b><b>logit</b><b>原分</b><b>偏置</b><b>选路分</b><b>任务</b></div>${g.ids
      .map((id) => {
        const v = r.scores[id]
        return (
          '<div class="' +
          (chosen.has(id) ? 'selected' : '') +
          '"><span>' +
          eName(id) +
          '</span><span>' +
          n3(v.logit) +
          '</span><span>' +
          n3(v.raw) +
          '</span><span>' +
          n3(b.bias[id]) +
          '</span><span>' +
          n3(v.adjusted) +
          '</span><span>' +
          b.hits[id] +
          '</span></div>'
        )
      })
      .join('')}</div>
    <h3>偏置更新 · 第 ${round} 轮</h3><div class="dsRow">${options('dsGamma', '步长', [0.001, 0.005, 0.02, 0.1], gamma)}${btn('adjust-1', '更新一轮')}${btn('adjust-5', '更新五轮')}${btn('clearBias', '归零')}</div>
    <p>平均 4 份，当前最忙 ${eName(hot)} 接到 ${max} 份。每轮向下调整过载专家的偏置，向上调整欠载专家，再路由同一批数据。步长过大可能震荡。</p></div>
    <div class="dsPanel"><h2>② 在候选组中取前 8</h2><p>只有入选用加偏置的分数。最终权重 = 2.5 × 原分 ÷ ${n3(sum)}。点击一行反查所在 GPU。</p>
    <div class="dsPick"><b>专家</b><b>GPU</b><b>原分</b><b>权重</b><b>贡献</b></div>
    ${r.picks.map((p) => '<button class="dsPick" data-ds="find-' + p.id + '"><b>' + eName(p.id) + '</b><span>G' + pad(pl.gpu[p.id]) + '</span><span>' + n3(p.raw) + '</span><span>' + n3(p.weight) + '</span><span>' + n3(p.value * p.weight) + '</span></button>').join('')}
    <h3>③ 加上共享专家</h3><p>取输出向量中的一个模拟分量。每行贡献为专家输出乘权重，8 个权重之和为 2.5。</p><code>${n3(r.output - r.shared)} + (${n3(r.shared)}) = ${n3(r.output)}</code><p>这里是 MoE 分支，未加外层残差。数值显示保留三位小数。</p>
    ${btn('traffic', '跟随这 8 条路径 →')}</div></div>`
    } else if (page === 2) {
      const active = tokens.filter(
        (i) =>
          b.routes[i] &&
          nodeOf(i % 64) === Math.floor(cell / 8) &&
          net.legs[i].some((l) => l.ib && l.to === cell % 8),
      )
      html = `<div class="dsGrid"><div class="dsPanel"><div class="dsRow dsSpread"><h2>跨机分发与回传</h2><div class="dsRow">${btn('limit', b.limit === 4 ? '最多 4 个节点' : '不限制节点', b.limit === 4)}${btn('merge', merge ? '同节点合并 · 开' : '逐专家传输', merge)}</div></div>
    <div class="dsRow dsTiny">${flowStages.map((v, i) => btn('step-' + i, v, stage === i)).join('')}</div><div class="dsScroll dsFlow">${flowSVG(b, net, t, stage, merge)}</div>
    <div class="dsRow">${btn('rewind', '回到开头')}${btn('back', '上一步')}${btn('play', timer ? '暂停' : '播放', !!timer)}${btn('next', '下一步')}</div>
    <p class="dsExplain">${payload(net, b, t, stage, merge)}</p><small>路径按目标 GPU 排序。只有要走的链路才出现光点。实际分发可以流水重叠，这里分步演示。</small></div>
    <div class="dsPanel"><h2>全批流量 · ${stage >= 4 ? '合并返回' : '分发出去'}</h2>
    <div class="dsStats">${metric('IB 分发', net.copies + ' 份')}${metric('NVLink 转发', net.nv + ' 份')}${metric('同机任务', net.local)}</div>
    ${trafficTable(net, stage, t)}
    <p>行发送，列接收。数值是 128 个 token 在节点间传送的向量份数。描边是当前 token 经过的链路。点数字可反查。</p>
    ${cell >= 0 ? '<div class="dsRow dsTiny">' + active.map((i) => btn('token-' + i, 'T' + i, i === t)).join('') + '</div>' : ''}
    <code>分发 FP8　${(net.dispatch / 1048576).toFixed(2)} MiB<br>合并 BF16　${(net.combine / 1048576).toFixed(2)} MiB</code>
    <p>同一路由逐专家发送需 ${1024 - net.local} 份，本方案发送 ${net.copies} 份，节省 ${1024 - net.local - net.copies} 份。</p><p>仅统计跨机载荷。All-to-All 按路由交换不同大小的数据，各对节点传输量可以不同。关闭限组或合并是教学对照。</p></div></div>`
    } else html = pipeView(pp, m, overlap, cursor, follow, !!timer)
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
  return { guide, pause }
}

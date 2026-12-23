import { diagnose } from './diagnosis'
import { runJob } from './job'
import { missions, gpuCounts, type Strategy, type Estimate, simulate, solved, sandbox } from './training'
import { drawBase } from './base-art'
import { createTrace } from './trace'

const $ = (id: string) => document.getElementById(id)!
const txt = (id: string, value: string) => ($(id).textContent = value)
const num = (n: number) => n.toLocaleString('en-US')
const short = (rate: number) =>
  rate >= 1e6 ? (rate / 1e6).toFixed(2) + 'M' : (rate / 1000).toFixed(1) + 'K'
const percent = (n: number) => (n * 100).toFixed(1) + '%'
const sec = (ms: number) => (ms / 1000).toFixed(2) + ' s'
type Run = { index: number; c: Strategy }
const glossary = {
  gpus: [
    '集群规模',
    '一台服务器放 8 张 GPU。卡数翻倍时，如果 TP 和 PP 不变，能同时训练的数据副本也会翻倍。',
  ],
  micro: [
    '微批大小',
    '一次前向或反向中，一个副本处理多少条序列。固定全局批次后，微批越小，每步能拆出的微批越多，更容易填满流水线，但小矩阵运算可能更慢。',
  ],
  tp: [
    '张量并行 TP',
    '将同一层的矩阵切到几张 GPU 上计算。这里限定 TP 不超过 8，优先在一台服务器内完成。切得更细，每卡的参数更少，但要反复交换部分结果。',
  ],
  pp: [
    '流水线并行 PP',
    '沿模型深度切分，前一段把激活值发往后一段。每段只存一部分层，但刚开始和快结束时，总有一部分 GPU 在等。',
  ],
  recompute: [
    '激活重计算',
    '反向传播需要前向时的中间结果。开启后只保留少量激活，反向前再算一遍，能省显存，也会增加计算。',
  ],
  model: [
    '稠密模型',
    '7B、70B、405B 是不同参数规模的教学模型。参数越多，训练计算量和显存需求通常越大。',
  ],
  global: [
    '全局批次',
    '每更新一次参数，所有副本合计处理的序列数。它会改变优化过程，所以挑战中固定这一项。',
  ],
  seq: ['序列长度', '训练样本的 token 数。固定长度时，每步 token 数等于全局批次乘以序列长度。'],
}
export function startLab(openRing: () => void) {
  drawBase($('campus') as HTMLCanvasElement)
  const dialog = $('manual') as HTMLDialogElement
  const draw = createTrace($('timeline') as HTMLCanvasElement, $('readout'))
  let index = 0,
    c = { ...missions[0].start },
    result = simulate(c),
    ran = false
  let records: Run[] = [],
    awards: number[] = [],
    diagnosed = false
  try {
    const stored = JSON.parse(localStorage.getItem('mt-lab-1') || '{}')
    diagnosed = stored.diagnosed === true
    if (Array.isArray(stored.awards)) awards = stored.awards
    if (Array.isArray(stored.records))
      records = stored.records
        .filter(
          (entry: Run) =>
            entry &&
            Number.isInteger(entry.index) &&
            missions[entry.index] &&
            entry.c &&
            ['7B', '70B', '405B'].includes(entry.c.model) &&
            gpuCounts.includes(entry.c.gpus) &&
            [entry.c.tp, entry.c.pp, entry.c.micro].every((x) => [1, 2, 4, 8].includes(x)) &&
            [512, 2048, 8192, 16384].includes(entry.c.global) &&
            [2048, 4096, 8192].includes(entry.c.seq) &&
            typeof entry.c.recompute === 'boolean',
        )
        .slice(0, 25)
  } catch {}
  function save() {
    try {
      localStorage.setItem('mt-lab-1', JSON.stringify({ records, awards, diagnosed }))
    } catch {}
  }
  let frame = 0
  const task = () => missions[index]
  const baseline = () => simulate(task().start) as Estimate
  function panel(title: string, html: string) {
    txt('topic', title)
    $('manualBody').innerHTML = html
    if (!dialog.open) dialog.showModal()
    dialog.scrollTop = 0
  }
  $('dismiss').onclick = () => dialog.close()
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog && e.clientX < dialog.getBoundingClientRect().left) dialog.close()
  })
  function go(n: number, strategy?: Strategy) {
    stop()
    dialog.close()
    index = n
    c = { ...(strategy ?? task().start) }
    ran = !!strategy
    txt('missionTitle', task().name)
    txt('chapter', index === sandbox ? '自由模式' : '任务 0' + (index + 1) + ' / 03')
    txt('goal', task().goal)
    $('advanced').hidden = index !== sandbox
    buildFields()
    update()
  }
  function markDuty() {
    txt('onCall', diagnosed ? '✓ 排查慢卡' : '排查慢卡 ↗')
  }
  markDuty()
  $('onCall').onclick = () => {
    panel('值班任务 · 谁拖慢了整组？', '')
    diagnose($('manualBody'), () => {
      diagnosed = true
      save()
      markDuty()
    })
  }
  $('pickMission').onclick = () => {
    panel(
      '选择训练任务',
      missions
        .map(
          (m, i) =>
            '<button class="missionChoice" data-id="' +
            i +
            '"><b>' +
            (i === sandbox ? '∞' : '0' + (i + 1)) +
            '</b><span><strong>' +
            m.name +
            (awards.includes(i) ? '　✓ 已完成' : '') +
            '</strong><small>' +
            m.goal +
            '</small></span></button>',
        )
        .join(''),
    )
    document
      .querySelectorAll<HTMLButtonElement>('.missionChoice')
      .forEach((b, i) => (b.onclick = () => go(i)))
  }
  function field(key: keyof Strategy, choices: (string | number | boolean)[], advanced = false) {
    const host = document.createElement('div')
    host.className = 'option'
    const label = document.createElement('button')
    label.className = 'param'
    label.textContent = glossary[key][0]
    label.title = '解释这个参数'
    label.onclick = () => panel(glossary[key][0], '<p>' + glossary[key][1] + '</p>')
    host.append(label)
    const format = (v: string | number | boolean) =>
      typeof v === 'boolean' ? (v ? '开启' : '关闭') : typeof v === 'number' ? num(v) : v
    function set(v: (typeof choices)[number]) {
      stop()
      c = { ...c, [key]: v }
      ran = false
      update()
    }
    const controls = document.createElement('div')
    controls.id = 'cfg-' + key
    if (choices.length <= 4 && choices.length > 1) {
      controls.className = 'segments'
      choices.forEach((v) => {
        const b = document.createElement('button')
        b.textContent = format(v)
        b.dataset.value = String(v)
        b.onclick = () => set(v)
        controls.append(b)
      })
    } else {
      const select = document.createElement('select')
      select.setAttribute('aria-label', glossary[key][0])
      choices.forEach((v) => select.add(new Option(format(v), String(v))))
      select.disabled = choices.length === 1
      select.onchange = () => set(choices[select.selectedIndex])
      controls.append(select)
    }
    host.append(controls)
    $(advanced ? 'advanced' : 'fields').append(host)
  }
  function buildFields() {
    $('fields').replaceChildren()
    $('advanced').replaceChildren()
    const count = task().start.gpus
    field('gpus', index === sandbox ? gpuCounts : index === 1 ? [64] : [count, count * 2])
    field('micro', [1, 2, 4, 8])
    field('tp', [1, 2, 4, 8])
    field('pp', [1, 2, 4, 8])
    field('recompute', [false, true], true)
    if (index === sandbox) {
      field('model', ['7B', '70B', '405B'], true)
      field('global', [512, 2048, 8192, 16384], true)
      field('seq', [2048, 4096, 8192], true)
    }
  }
  function fields() {
    for (const key of Object.keys(c) as (keyof Strategy)[]) {
      const group = $('cfg-' + key)
      if (!group) continue
      const select = group.querySelector('select')
      if (select) select.value = String(c[key])
      group
        .querySelectorAll('button')
        .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === String(c[key]))))
    }
    $('more').setAttribute('aria-expanded', String(!$('advanced').hidden))
    $('more').firstChild!.textContent =
      ($('advanced').hidden ? '高级设置' : '收起设置') + (c.recompute ? ' · 已重计算 ' : ' ')
    txt('modelTitle', 'Dense ' + c.model + '  ·  H100 80 GB')
    txt('modelInfo', '全局批次 ' + num(c.global) + '   /   序列长度 ' + num(c.seq))
    txt('dpValue', num(result.dp))
    txt('mValue', num(result.m))
  }
  $('more').onclick = () => {
    $('advanced').hidden = !$('advanced').hidden
    fields()
  }
  $('restore').onclick = () => go(index)
  function advice() {
    const title = ran ? '试跑报告' : '工程师提示'
    let text = ''
    $('nextMission').hidden = true
    if (result.error !== null) text = result.error
    else if (result.oom)
      text =
        '每卡超出 ' +
        (result.memory - 80).toFixed(1) +
        ' GB。点峰值显存看哪部分最大，哪些开销会随着微批大小改变？'
    else if (ran && solved(index, c, result)) {
      $('nextMission').hidden = false
      txt('nextMission', index === 2 ? '进入自由实验 →' : '进入下一关 →')
      text =
        index === 1
          ? '显存已足够。再比较一下重计算和减小微批，哪种能更快完成训练？'
          : '吞吐达到基线的 ' +
            (result.speed / baseline().speed).toFixed(2) +
            ' 倍。用实验记录回看，是哪一次调整减少了等待？'
    } else if (index === sandbox)
      text = '先用同一套配置跑一轮，只改一个参数再试。实验记录会保留吞吐和每十亿 token 消耗的 GPU 小时。'
    else if (index === 1) text = '显存估算通过。试跑后对比每步耗时，看看节省显存付出了什么代价。'
    else if (c.gpus === task().start.gpus)
      text =
        (ran ? '方案已记录。把集群规模切到 ' : '先试跑记录基线，再把集群规模切到 ') +
        num(c.gpus * 2) +
        ' 卡，其余参数不动。试跑前猜一猜，卡数翻倍，吞吐也会翻倍吗？'
    else if (result.m < baseline().m)
      text =
        '每个副本只剩 ' +
        result.m +
        ' 个微批，流水线还没填满就要排空。保持全局批次和卡数，怎么才能让每个副本拿到更多微批？'
    else if (solved(index, c, result))
      text = '预计可以达标。试跑 100 步验证方案，再对比基线与当前配置的耗时分解。'
    else if (c.recompute)
      text = '重计算在反向传播时多算了一遍前向。看看峰值显存，还有必要用计算换空间吗？'
    else text = '看一看耗时分解。流水线分段太多会增加等待，张量切得太细也会增加通信。只改一项再比较。'
    txt('coachTitle', !$('nextMission').hidden ? '任务完成' : title)
    txt('advice', text)
  }
  function update() {
    result = simulate(c)
    fields()
    const r = result,
      ok = r.error === null && !r.oom
    $('longRun').hidden = !ran || !ok
    const percentGoal = task().target
    const win = ran && ok && solved(index, c, r)
    const isBase = JSON.stringify(c) === JSON.stringify(task().start)
    const b = baseline()
    const rate = ok && !b.oom ? r.speed / b.speed : 0
    txt('badge', index === sandbox ? 'SANDBOX' : awards.includes(index) ? '✓ 已完成' : '挑战中')
    txt(
      'runState',
      !ok ? '无法运行' : win ? '已达标' : ran ? '试跑完成' : isBase ? '基线方案' : '方案预估',
    )
    $('runState').className = !ok ? 'bad' : win ? 'win' : ''
    const metric = (id: string, x: string, u: string) =>
      ($(id).innerHTML = x + '<small>' + u + '</small>')
    metric('throughput', ok ? short(r.speed) : '—', 'tok/s')
    metric('stepTime', ok ? (r.time / 1000).toFixed(2) : '—', 's')
    metric('idle', ok ? (100 * r.bubble).toFixed(1) : '—', '%')
    metric('vram', r.error === null ? r.memory.toFixed(1) : '—', 'GB')
    $('vram').classList.toggle('bad', !ok)
    txt(
      'ratio',
      index === 1
        ? '显存占用 ' + (r.error === null ? percent(r.memory / 80) : '—')
        : '吞吐加速比 ' + (ok ? rate.toFixed(2) + '×' : '—'),
    )
    txt(
      'target',
      index === 1 ? '上限 80 GB' : percentGoal ? '目标 ' + percentGoal.toFixed(2) + '×' : '相对初始方案',
    )
    $('baseMark').hidden = !percentGoal
    $('baseMark').style.left = 100 / (percentGoal || 1) + '%'
    const level =
      index === 1 ? (r.error === null ? r.memory / 80 : 0) : rate / (percentGoal || Math.max(rate, 1))
    $('level').style.width = percent(Math.min(1, level))
    $('level').classList.toggle('bad', !ok)
    $('blocked').hidden = ok
    txt('blocked', r.error ?? '显存不足 · OOM')
    draw(ok ? r : undefined)
    ;($('trial') as HTMLButtonElement).disabled = !ok
    $('trial').querySelector('span')!.textContent = ok ? '试跑 100 步' : '请调整配置'
    advice()
  }
  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
    $('scrub').hidden = true
    $('trial').classList.remove('running')
  }
  $('nextMission').onclick = () => go(index + 1)
  $('trial').onclick = () => {
    if (result.error !== null || result.oom) return
    if (frame) {
      stop()
      update()
      return
    }
    const r = result
    $('longRun').hidden = true
    const start = performance.now()
    $('trial').classList.add('running')
    $('scrub').hidden = false
    txt('coachTitle', '正在试跑')
    txt('advice', '按当前方案重复稳定训练步。这里加速回放估算时间，不会占用真实 GPU。')
    $('nextMission').hidden = true
    function tick(now: number) {
      const p = Math.min(1, (now - start) / 2400)
      $('scrub').style.left = 'calc(39px + (100% - 49px) * ' + p + ')'
      $('trial').querySelector('span')!.textContent = '停止试跑 · ' + Math.floor(p * 100) + ' / 100'
      txt('runState', '模拟用时 ' + sec(p * 100 * r.time))
      if (p < 1) {
        frame = requestAnimationFrame(tick)
        return
      }
      stop()
      ran = true
      if (solved(index, c, r) && !awards.includes(index)) awards.push(index)
      records.unshift({ index, c: { ...c } })
      records = records.slice(0, 25)
      save()
      update()
      txt('runState', (solved(index, c, r) ? '已达标' : '100 步') + ' · ' + sec(100 * r.time))
    }
    frame = requestAnimationFrame(tick)
  }
  $('longRun').onclick = () => {
    if (!ran || result.error !== null || result.oom) return
    panel('长训演练 · 集群值班', '')
    runJob(dialog, c, result)
  }
  $('history').onclick = () => {
    panel(
      '实验记录',
      '<p>最近 25 次成功执行的试跑保存在此浏览器。点击一条记录，恢复当时的方案。</p>' +
        (records.length ? '' : '<h3>还没有记录。先试跑一次。</h3>'),
    )
    records.forEach((rec, i) => {
      const v = simulate(rec.c)
      if (v.error !== null) return
      const btn = document.createElement('button')
      btn.className = 'missionChoice'
      const config = rec.c
      btn.innerHTML = '<b>#' + (i + 1) + '</b><span><strong></strong><small></small></span>'
      btn.querySelector('strong')!.textContent =
        missions[rec.index].name + ' · ' + short(v.speed) + ' tok/s'
      btn.querySelector('small')!.textContent = [
        config.model,
        num(config.gpus) + ' 卡',
        'TP ' + config.tp,
        'PP ' + config.pp,
        '微批 ' + config.micro,
        config.recompute ? '重计算' : '无重计算',
        v.gpuHours.toFixed(1) + ' GPU h / 1B tokens',
      ].join(' · ')
      btn.onclick = () => go(rec.index, rec.c)
      $('manualBody').append(btn)
    })
  }
  function explain() {
    panel(
      '一个训练步怎么分到各张卡？',
      '<h3>1. 计算数据副本数</h3><p>' +
        num(c.gpus) +
        ' 张卡 ÷ ' +
        c.tp +
        ' 路张量并行 ÷ ' +
        c.pp +
        ' 段流水线 = ' +
        num(result.dp) +
        ' 个副本。</p><h3>2. 计算每个副本的微批数</h3><p>' +
        num(c.global) +
        ' 条序列 ÷ ' +
        num(result.dp) +
        ' 个副本 ÷ 每微批 ' +
        c.micro +
        ' 条 = ' +
        num(result.m) +
        ' 个微批。数量必须是正整数。</p><h3>3. 对照时间线</h3><p>每一行是一个流水线阶段。每个微批先从上到下完成前向，再从下到上传回梯度。所有副本总共完成 ' +
        num(result.tokens) +
        ' 个 token 后才更新一次参数。</p>',
    )
  }
  $('explain').onclick = $('chartHelp').onclick = explain
  function details(kind: string) {
    const r = result
    if (r.error !== null) return explain()
    if (kind === 'memory') {
      panel(
        '单卡峰值显存',
        '<p>按混合精度和 ZeRO-1 估算。按十进制 GB 计，单卡上限 80 GB。</p>' +
          bars(
            [
              ['参数与梯度', r.weights],
              ['优化器与主权重', r.optimizer],
              ['保留的激活', r.activation],
              ['运行时预留', r.reserved],
            ],
            r.memory,
            'GB',
          ) +
          '<p>流水线同一时刻保留的微批越多，激活占用越大。重计算会减少这部分开销。</p>',
      )
      return
    }
    if (r.oom) return details('memory')
    const b = baseline()
    panel(
      '单步耗时分解',
      bars(
        [
          ['计算（含重计算）', r.math],
          ['TP 通信', r.collective * 2 * r.m],
          ['流水线等待', r.wait],
          ['DP 同步尾部', r.dpTail],
        ],
        r.time,
        'ms',
      ) +
        '<p>吞吐 = ' +
        num(r.tokens) +
        ' tokens ÷ ' +
        sec(r.time) +
        ' ≈ ' +
        short(r.speed) +
        ' tok/s。按稳定步重复，100 步合计 ' +
        sec(r.time * 100) +
        '。</p><p>当前方案训练 10 亿 token 约需 ' +
        r.gpuHours.toFixed(1) +
        ' GPU 小时。' +
        (b.oom ? '初始方案显存不足。' : '初始方案约需 ' + b.gpuHours.toFixed(1) + ' GPU 小时。') +
        '</p><p>空闲率为每段等待时间占流水线总时间的比例，含段间传输，排除最后的 DP 同步。减少等待也可能增加通信，最终看单步总时长。</p>',
    )
  }
  function bars(items: [string, number][], total: number, u: string) {
    return items
      .map(
        ([label, value]) =>
          '<div class="breakdown"><div class="row">' +
          label +
          '<span>' +
          value.toFixed(1) +
          ' ' +
          u +
          '</span></div><div class="meter"><div style="width:' +
          percent(value / total) +
          '"></div></div></div>',
      )
      .join('')
  }
  $('cost').onclick = () => details('time')
  document
    .querySelectorAll<HTMLButtonElement>('[data-detail]')
    .forEach((b) => (b.onclick = () => details(b.dataset.detail!)))
  $('hint').onclick = () =>
    panel(
      '下一次试验怎么做？',
      '<p>' +
        $('advice').textContent +
        '</p><h3>检查一个变量</h3><p>' +
        [
          '把 GPU 数量翻倍，先记录微批大小为 2 的结果。再把微批改成 1，观察每个副本处理的微批数以及空闲率的变化。',
          '可以把微批从 4 改成 2。也可以保留微批大小，在高级设置中开启重计算。比较两种方式的耗时。',
          '基线为节省显存开启了重计算。扩容后检查显存余量，再尝试关闭重计算，比较不同微批的耗时。',
          '固定模型和全局批次，多次扩容。什么时候 GPU 小时开始大幅增加？',
        ][index] +
        '</p>',
    )
  $('modelDetails').onclick = () => assumptions()
  function assumptions() {
    panel(
      '估算依据与边界',
      '<p>本模拟器按一条代表性流水线的事件依赖计算耗时。各数据副本同速，张量组在节点内，层按平均负载切分。未模拟实际网络竞争、收敛或硬件差异。长训预设一次节点掉线，保存、换机、恢复均使用固定时长。</p><h3>计算与通信假设</h3><p>稠密模型每 token 约 6N FLOPs，激活重计算额外加 2N。假设每卡有效算力 360 TFLOP/s，微批为 1 时取 88%。节点内、节点间带宽分别取 350、40 GB/s，TP、DP 分别保留 45%、35% 的未隐藏通信时间。</p><p>这些系数用于学习，不是 H100 实测。100 步试跑复用稳定步结果。</p><p><a href="https://arxiv.org/pdf/2104.04473" target="_blank" rel="noopener">参考 Megatron-LM 论文 §2.2 ↗</a></p>',
    )
  }
  function guide() {
    panel(
      '第一次接手训练集群',
      '<h3>01　先记录基线</h3><p>一次参数更新就是一步。点击「试跑 100 步」记下当前方案。目标是在同样的数据量下减少等待时间，提升每秒处理的 token 数。</p><h3>02　调整配置后观察</h3><p>修改参数即可预估结果，试跑后才记入实验记录。点左侧参数名查看含义。点时间线里的色块，可以追踪一个微批经过了哪些 GPU。</p><h3>03　值一次夜班</h3><p>点「排查慢卡」对照 64 张卡的计算时间和等待时间。试跑结束后点「长训演练」，定好检查点间隔。作业中断时，按日志判断故障原因，决定如何恢复。</p><h3>04　从万卡深入到单卡</h3><p>「通信实验」用独立的 64 卡小集群演示收发和求和。设备状态与列表展示合成负载，与这里的任务分开计时。</p><button class="manualLink" id="ringJump">进入 64 卡通信实验 →</button><button class="manualLink" id="method">查看模拟假设 →</button>',
    )
    $('method').onclick = assumptions
    $('ringJump').onclick = () => {
      dialog.close()
      openRing()
    }
  }
  go(0)
  return { guide }
}

import { $, setText as txt } from '../shared/dom.ts'
import { drawBase } from '../shared/base-art.ts'
import { num, percent } from '../shared/format.ts'
import { sec, short } from './format.ts'
import { simulate, type Strategy } from '../training/estimate.ts'
import { missions, sandbox, solved, baselineFor } from './missions.ts'
import { readProgress, persist } from './progress.ts'
import { buildFields, fields } from './settings.ts'
import { mountReports } from './reports.ts'
import { diagnose } from './diagnosis.ts'
import { runJob } from './job.ts'
import { createTrace } from './trace.ts'

type Navigation = {
  openRing: () => void
  openBuilder: () => void
  openBook: () => void
  builderDone: () => boolean
  trainingRuns: () => string[]
  openTraining: () => void
}
export function startCampaign({
  openRing,
  openBuilder,
  openBook,
  builderDone,
  trainingRuns,
  openTraining,
}: Navigation) {
  drawBase($('campus') as HTMLCanvasElement)
  const dialog = $('manual') as HTMLDialogElement
  const draw = createTrace($('timeline') as HTMLCanvasElement, $('readout'))
  let index = 0,
    c = { ...missions[0].start },
    result = simulate(c),
    ran = false

  let { records, awards, diagnosed } = readProgress()
  const save = () => persist({ records, awards, diagnosed })
  let linked = false
  let frame = 0
  const task = () => missions[index]
  const baseline = () => baselineFor(index)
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
  function go(n: number, strategy?: Strategy, executed = !!strategy) {
    stop()
    dialog.close()
    index = n
    c = { ...(strategy ?? task().start) }
    ran = executed
    linked = executed
    txt('missionTitle', task().name)
    txt('chapter', index === sandbox ? '自由模式' : '关卡 0' + (index + 2) + ' / 07')
    txt('goal', task().goal)
    $('advanced').hidden = index !== sandbox
    $('more').hidden = [0, 2, 3].includes(index)
    buildFields(
      index,
      c,
      panel,
      (key, value) => {
        stop()
        c = { ...c, [key]: value }
        ran = false
        update()
      },
      () => {
        stop()
        linked = !linked
        ran = false
        update()
      },
    )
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
            (i === sandbox ? '∞' : '0' + (i + 2)) +
            '</b><span><strong>' +
            m.name +
            (awards.includes(i) ? '　✓ 已完成' : '') +
            '</strong><small>' +
            m.goal +
            '</small></span></button>',
        )
        .join(''),
    )
    const first = document.createElement('button')
    first.className = 'missionChoice'
    first.innerHTML =
      '<b>01</b><span><strong>我的第一座训练集群' +
      (builderDone() ? '　✓ 已完成' : '') +
      '</strong><small>安装 8 张卡，准备数据，完成第一次参数更新。</small></span>'
    first.onclick = () => {
      dialog.close()
      openBuilder()
    }
    $('manualBody').prepend(first)
    document
      .querySelectorAll<HTMLButtonElement>('.missionChoice[data-id]')
      .forEach((b, i) => (b.onclick = () => go(i)))
  }

  $('more').onclick = () => {
    $('advanced').hidden = !$('advanced').hidden
    fields(c, result)
  }
  $('restore').onclick = () => go(index)
  function advice(passed: boolean, rate: number) {
    const title = ran ? '试跑报告' : '工程师提示'
    let text = ''
    $('nextMission').hidden = true
    if (index === 0 && !linked)
      text = '两台机器都能登录，但第二台没有接入训练网络。先点左侧按钮接通两台服务器，才能一起同步梯度。'
    else if (index === 0 && result.error)
      text =
        '32 条序列分到 16 个副本，每个只有 2 条。当前一次要处理 ' +
        c.micro +
        ' 条。调整微批大小，让每个副本至少能做完一次前向。'
    else if (result.error !== null) text = result.error
    else if (result.oom)
      text =
        '每卡超出 ' +
        (result.memory - 80).toFixed(1) +
        ' GB。点峰值显存看哪部分最大，哪些开销会随着微批大小改变？'
    else if (ran && passed) {
      $('nextMission').hidden = false
      txt('nextMission', index === sandbox - 1 ? '进入自由实验 →' : '进入下一关 →')
      text =
        index === 0
          ? '两台服务器已经在同一步里协作。下一关要把更大的模型装进有限的显存。'
          : index === 1
            ? '显存已足够。再比较一下重计算和减小微批，哪种能更快完成训练？'
            : '吞吐达到基线的 ' + rate.toFixed(2) + ' 倍。用实验记录回看，是哪一次调整减少了等待？'
    } else if (index === sandbox)
      text = '先用同一套配置跑一轮，只改一个参数再试。实验记录会保留吞吐和每十亿 token 消耗的 GPU 小时。'
    else if (index === 0)
      text = '每个副本处理 2 条序列，拆成 ' + result.m + ' 个微批。试跑后观察末尾黄色的梯度同步。'
    else if (index === 2 || index === 3)
      text = passed
        ? '预计达标。试跑验证结果。'
        : index === 2
          ? '点「耗时分解」，记录流水线等待。试着减少 PP，让每段多承担一些层，检查显存是否还够。'
          : '点「耗时分解」看 TP 通信和 DP 同步各用多久。TP 减半后，哪一项变多，哪一项变少？'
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
    else if (passed) text = '预计可以达标。试跑 100 步验证方案，再对比基线与当前配置的耗时分解。'
    else if (c.recompute)
      text = '重计算在反向传播时多算了一遍前向。看看峰值显存，还有必要用计算换空间吗？'
    else text = '看一看耗时分解。流水线分段太多会增加等待，张量切得太细也会增加通信。只改一项再比较。'
    txt('coachTitle', !$('nextMission').hidden ? '任务完成' : title)
    txt('advice', text)
  }
  function update() {
    result = simulate(c)
    fields(c, result)
    const r = result,
      ok = r.error === null && !r.oom && (index !== 0 || linked)
    if (index === 0) {
      txt('linkNodes', linked ? '● 训练网络已连接 · 断开' : '＋ 接通两台服务器的训练网络')
      $('linkNodes').setAttribute('aria-pressed', String(linked))
    }
    $('longRun').hidden = !ran || !ok
    const percentGoal = task().target
    const passed = ok && solved(index, c, r)
    const win = ran && passed
    const isBase = JSON.stringify(c) === JSON.stringify(task().start)
    const b = baseline()
    const rate = ok && b.error === null && !b.oom ? r.speed / b.speed : 0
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
    if (index === 0) {
      txt('ratio', linked ? '每副本微批数 ' + num(r.m) : '训练网络未接通')
      txt('target', '目标 ≥ 1 且为整数')
    }
    $('level').style.width = percent(index === 0 ? (ok ? 1 : 0) : Math.min(1, level))
    $('level').classList.toggle('bad', !ok)
    $('blocked').hidden = ok
    txt(
      'blocked',
      index === 0 && !linked ? '网络检查失败 · 第二台服务器不可达' : (r.error ?? '显存不足 · OOM'),
    )
    draw(ok ? r : undefined)
    ;($('trial') as HTMLButtonElement).disabled = !ok
    $('trial').querySelector('span')!.textContent = ok ? '试跑 100 步' : '请调整配置'
    advice(passed, rate)
  }
  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
    $('scrub').hidden = true
    $('trial').classList.remove('running')
  }
  $('nextMission').onclick = () => {
    go(index + 1)
    window.scrollTo(0, 0)
  }
  $('trial').onclick = () => {
    if ((index === 0 && !linked) || result.error !== null || result.oom) return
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
      const passed = solved(index, c, r)
      if (passed && !awards.includes(index)) awards.push(index)
      records.unshift({ index, c: { ...c } })
      records = records.slice(0, 25)
      save()
      update()
      txt('runState', (passed ? '已达标' : '100 步') + ' · ' + sec(100 * r.time))
    }
    frame = requestAnimationFrame(tick)
  }
  $('longRun').onclick = () => {
    if (!ran || result.error !== null || result.oom) return
    panel('长训演练 · 集群值班', '')
    runJob(dialog, c, result)
  }
  $('history').onclick = () => {
    const runs = trainingRuns()
    panel(
      '实验记录',
      '<p>保留最近 25 次稠密模型试跑和 6 次 V3 预训练结算。点击试跑记录可恢复当时的方案。</p>' +
        (records.length || runs.length ? '' : '<h3>还没有记录。先试跑一次。</h3>'),
    )
    if (runs.length) {
      const open = document.createElement('button')
      open.className = 'manualLink'
      open.textContent = '查看 DeepSeek-V3 当前作业 →'
      open.onclick = () => {
        dialog.close()
        openTraining()
      }
      $('manualBody').append(open)
      for (const run of runs) {
        const line = document.createElement('p')
        line.textContent = run
        $('manualBody').append(line)
      }
    }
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

  const guide = mountReports(panel, dialog, () => ({ index, c, result }), baseline, openRing, openBook)
  go(0)
  return {
    guide,
    strategy: () => ({ ...c }),
    finished: (i: number) => awards.includes(i),
    next: (i = 0) => go(i),
    load: (strategy: Strategy) => go(sandbox, strategy, false),
  }
}

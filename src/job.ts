import type { Estimate, Strategy } from './training'

const saveSeconds = 60,
  restoreSeconds = 120,
  replaceSeconds = 300,
  detectSeconds = 606,
  retrySeconds = 600
const intervals = [500, 2000, 10000]
export function planJob(tokens: number, ms: number, gpus: number, interval: number) {
  const steps = Math.ceil(1e12 / tokens)
  const fault = Math.floor(steps * 0.376)
  const saved = Math.floor(fault / interval) * interval
  const hours = (seconds: number) => (seconds * gpus) / 3600
  function snapshot(step: number, from?: number, retries = 0) {
    const redoing = from !== undefined
    const lost = redoing ? fault - from : 0
    const saves = Math.floor(step / interval) + (redoing ? (saved - from) / interval : 0)
    const overhead =
      (step >= fault || redoing ? detectSeconds : 0) +
      saves * saveSeconds +
      retries * retrySeconds +
      (redoing ? replaceSeconds + (from ? restoreSeconds : 0) : 0)
    const elapsed = ((step + lost) * ms) / 1000 + overhead
    return { saves, elapsed, hours: hours(elapsed), lost, extra: hours(overhead + (lost * ms) / 1000) }
  }
  return { steps, fault, saved, snapshot, hours }
}

export function runJob(dialog: HTMLDialogElement, c: Strategy, r: Estimate) {
  const root = dialog.querySelector<HTMLElement>('#manualBody')!
  const format = (v: number) => Math.round(v).toLocaleString('en-US')
  const plan = (interval: number) => planJob(r.tokens, r.time, c.gpus, interval)
  const { steps, fault, hours } = plan(2000)
  root.innerHTML = `<p>${c.model} · ${format(c.gpus)} 张卡 · 约 1 万亿 token<br>完成 ${format(steps)} 步，尽量减少额外 GPU 小时。途中会有一次预设故障，每次重跑发生在同一步。</p>
 <div class="jobOptions"><label for="interval">每隔多少步保存检查点？</label><select id="interval">${intervals.map((n) => '<option value="' + n + '" ' + (n === 2000 ? 'selected' : '') + '>' + format(n) + ' 步</option>').join('')}</select></div>
 <p id="overhead"></p><div id="jobBox"><div class="row"><b id="jobPhase"></b><span id="counter"></span></div>
 <div class="meter"><div id="jobBar"></div></div><p id="clockText"></p><div id="eventLog" aria-live="polite"></div></div>
 <div class="jobButtons"></div>`
  const el = (id: string) => root.querySelector<HTMLElement>('#' + id)!
  const select = root.querySelector('select')!
  const log = el('eventLog'),
    buttons = root.querySelector('.jobButtons')!
  let step = 0,
    from: number | undefined,
    retries = 0,
    timer = 0
  let config = plan(+select.value)
  const stop = () => {
    window.clearInterval(timer)
    timer = 0
  }
  dialog.addEventListener('close', stop, { once: true })
  function button(id: string, text: string, act: () => void) {
    const b = document.createElement('button')
    b.id = id
    b.textContent = text
    b.onclick = act
    buttons.append(b)
  }
  function render() {
    const s = config.snapshot(step, from, retries)
    el('counter').textContent = format(step) + ' / ' + format(steps) + ' 步'
    el('jobBar').style.width = (100 * step) / steps + '%'
    el('clockText').textContent =
      (s.elapsed / 86400).toFixed(2) + ' 天 · ' + format(s.hours) + ' GPU 小时 · 保存 ' + s.saves + ' 次'
  }
  function start() {
    stop()
    select.disabled = false
    config = plan(+select.value)
    step = 0
    retries = 0
    from = undefined
    el('jobPhase').textContent = '等待启动'
    el('overhead').textContent =
      '检查点保存权重、优化器状态和训练进度。假设每次暂停 60 秒。这个间隔预计花费 ' +
      format(Math.floor(steps / +select.value)) +
      ' 分钟用于保存。'
    log.textContent = '每次运行都从第 0 步开始。关闭窗口会结束本次演练。'
    buttons.replaceChildren()
    button('launch', '启动长训', play)
    render()
  }
  function incident() {
    el('jobPhase').textContent = '训练中断'
    const { saved } = config
    log.innerHTML =
      '<strong>值班告警 · 梯度同步超时</strong><pre>+00:06  rank 00   等待梯度同步\n+10:06  watchdog  通信超时，作业退出</pre><details><summary>查看节点心跳和供电记录</summary><pre>+00:00  node-03   心跳丢失，电源离线\n+00:00  其他节点   心跳正常</pre></details><p>' +
      (saved ? '最近完整检查点在第 ' + format(saved) + ' 步。' : '尚无可用的检查点。') +
      '先处理哪个问题？</p>'
    button('retry', '延长超时，原地重试', () => {
      retries++
      render()
      log.innerHTML +=
        '<p>又等了 10 分钟，额外消耗 ' +
        format(hours(retrySeconds)) +
        ' GPU 小时。节点断电后，缺席的 8 个进程无法参与同步。请先换机。</p>'
      el('retry').remove()
    })
    button('replace', '隔离故障节点，换上备用机', () => {
      buttons.replaceChildren()
      const lost = fault - saved
      log.innerHTML =
        '<strong>恢复方案</strong><p>换机需 5 分钟。读取第 ' +
        format(saved) +
        ' 步的检查点需要 2 分钟，之后要重算 ' +
        format(lost) +
        ' 步，约 ' +
        format(hours((lost * r.time) / 1000)) +
        ' GPU 小时。若从头开始，就要重算全部 ' +
        format(fault) +
        ' 步。</p>'
      if (!saved)
        log.innerHTML =
          '<strong>没有可用的检查点</strong><p>故障发生时还没到第一次保存。只能更换节点，从头开始。</p>'
      const resume = (n: number) => {
        step = from = n
        play()
      }
      if (saved) button('resume', '从第 ' + format(saved) + ' 步恢复', () => resume(saved))
      button('scratch', '从头训练', () => resume(0))
    })
  }
  function finish() {
    el('jobPhase').textContent = '训练完成'
    const s = config.snapshot(steps, from, retries)
    log.innerHTML =
      '<strong>复盘 · 共多花 ' +
      format(s.extra) +
      ' GPU 小时</strong><p>重算 ' +
      format(s.lost) +
      ' 步，保存用时 ' +
      format(s.saves) +
      ' 分钟。以下对照均假设直接换机，并从最近检查点恢复。只比较本次固定故障。</p>' +
      intervals
        .map((n) => {
          const other = plan(n),
            v = other.snapshot(steps, other.saved)
          return (
            '<div class="compareJob"><b>每 ' +
            format(n) +
            ' 步</b><span>重算 ' +
            format(v.lost) +
            ' 步</span><span>额外 ' +
            format(v.extra) +
            ' GPU h</span></div>'
          )
        })
        .join('')
    button('again', '换个间隔再试', start)
  }
  function play() {
    select.disabled = true
    const until = from === undefined ? fault : steps
    log.textContent =
      from === undefined
        ? '所有节点已就绪，正在加速模拟。'
        : '已更换节点，回到第 ' + format(from) + ' 步。训练进度回退，累计用时继续增加。'
    function advance() {
      stop()
      step = until
      render()
      buttons.replaceChildren()
      if (from === undefined) incident()
      else finish()
    }
    function toggle() {
      if (timer) {
        stop()
        el('jobPhase').textContent = '已暂停'
        el('jobPause').textContent = '继续'
        return
      }
      el('jobPause').textContent = '暂停'
      el('jobPhase').textContent = '训练中'
      timer = window.setInterval(() => {
        step += Math.ceil(steps / 240)
        if (step >= until) advance()
        else render()
      }, 50)
    }
    buttons.replaceChildren()
    button('jobPause', '暂停', toggle)
    button('skip', '快进到下一事件 →', advance)
    render()
    toggle()
  }
  select.onchange = start
  start()
}

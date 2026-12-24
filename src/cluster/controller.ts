import { $ } from '../shared/dom.ts'
import { pad } from '../shared/format.ts'
import { renderIcons } from '../shared/icons.ts'
import { createFlow } from './flow.ts'
import { mountGauges, renderMetrics, dot } from './metrics.ts'
import { snapshot, layers, statusNames, nodeName, gpuName } from './simulation.ts'
import { createMatrix } from './matrix.ts'
import { type Parallel, transfer, stepCount, stepSeconds } from './ring.ts'

export type ClusterTab = 'sceneTab' | 'metricsTab' | 'listTab'

export function startCluster(openRing: () => void) {
  let view: ClusterTab | undefined
  mountGauges()
  const renderFlow = createFlow(jump)
  const select = (id: string) => $(id) as HTMLSelectElement

  const dialog = document.querySelector<HTMLDialogElement>('#ringHelp')!
  const table = document.querySelector('tbody')!

  let selected = 10,
    seconds = 0,
    paused = false,
    layer = 0

  const replay = () => view === 'sceneTab'
  const matrix = createMatrix(choose)
  let parallel: Parallel = 'DP'
  let monitorTime = 0
  let replayTime = 0
  const step = () => Math.floor(replayTime / stepSeconds) % stepCount
  const progress = () => (replayTime / stepSeconds) % 1
  const currentTransfer = () => transfer(selected, parallel, step())
  let samples = snapshot(0)

  function options(id: string, labels: readonly string[]) {
    labels.forEach((label, i) => select(id).add(new Option(label, String(i))))
  }
  options('layer', layers)
  select('layer').value = String(layer)
  options('filter', ['全部节点', ...Array.from({ length: 8 }, (_, n) => nodeName(n * 8))])
  options('stateFilter', ['全部状态', ...statusNames])
  const rows = samples.map((s) => {
    const row = table.insertRow()
    row.insertCell().innerHTML = '<button>' + gpuName(s.id) + '</button>'
    row.insertCell().textContent = nodeName(s.id)
    for (let i = 0; i < 5; i++) row.insertCell()
    row.onclick = () => choose(s.id)
    return row
  })
  function refreshTable() {
    const n = +select('filter').value - 1,
      status = +select('stateFilter').value - 1
    let count = 0
    for (const s of samples) {
      const row = rows[s.id]
      row.hidden = (n >= 0 && s.node !== n) || (status >= 0 && s.status !== status)
      if (row.hidden) continue
      count++
      row.classList.toggle('selected', s.id === selected)
      row.cells[2].innerHTML = dot(s.status)
      row.cells[3].textContent = s.util + '%'
      row.cells[4].textContent = s.memory.toFixed(1) + ' GB'
      row.cells[5].textContent = s.temp + ' °C'
      row.cells[6].textContent = s.power + ' W'
    }
    $('empty').hidden = count !== 0
    $('count').textContent = count + ' / 64'
  }

  function syncControls() {
    const active = replay(),
      list = view === 'listTab'
    for (const id of ['communication', 'modes', 'ring']) $(id).hidden = !active
    for (const id of ['totals', 'monitor', 'monitorControls', 'tasks', 'connect']) $(id).hidden = active
    $('view').hidden = list
    $('layer').hidden = active || list
    $('inventory').hidden = !list
    $('title').textContent = active ? '多卡并行通信' : list ? '设备列表' : '设备状态'
    if (!active) $('summary').textContent = '模拟负载 · 64 张 H100 · 每卡 80 GB 显存'

    $('live').textContent = paused ? '已暂停' : '模拟中'
    const icon = '<i data-lucide="' + (paused ? 'play' : 'pause') + '"></i>'
    $('flowPause').innerHTML = icon + (paused ? '继续' : '暂停')
    $('pause').innerHTML = icon
    $('pause').setAttribute('aria-label', paused ? '继续模拟' : '暂停模拟')
    renderIcons()
  }
  function refreshClock() {
    const time = replay() ? Math.floor(replayTime) : seconds
    $('clock').textContent = [Math.floor(time / 3600), Math.floor(time / 60) % 60, time % 60]
      .map(pad)
      .join(':')
  }
  function refresh() {
    const s = samples[selected]
    $('device').textContent = gpuName(selected)
    $('node').textContent = nodeName(selected)
    $('slot').textContent = 'Local Rank ' + s.local
    $('rank').textContent = String(selected)
    refreshClock()
    if (replay()) {
      const t = currentTransfer()
      renderFlow(t, parallel === 'DP')
      matrix.render(samples, selected, 0, t)
      matrix.animate(progress())

      return
    }
    renderMetrics(samples, selected, seconds, layer)
    if (view === 'listTab') refreshTable()
    else matrix.render(samples, selected, layer)
  }
  function choose(id: number) {
    selected = (id + 64) % 64
    refresh()
    if (view === 'listTab' && !rows[selected].hidden) rows[selected].scrollIntoView({ block: 'nearest' })
  }
  function browse(step: number) {
    if (view !== 'listTab') return choose(selected + step)
    for (let i = 1; i <= 64; i++) {
      const id = (selected + i * step + 64) % 64
      if (!rows[id].hidden) return choose(id)
    }
  }

  function show(next?: ClusterTab) {
    view = next
    if (!view) return
    syncControls()
    choose(selected)
  }
  function togglePause() {
    paused = !paused
    syncControls()
  }
  function jump(target: number) {
    paused = true
    replayTime = (((target + stepCount) % stepCount) + 0.5) * stepSeconds
    syncControls()
    refresh()
  }
  function restart() {
    replayTime = 0
    paused = false
    syncControls()
    refresh()
  }
  $('dp').onclick = () => {
    parallel = 'DP'
    refresh()
  }
  $('tp').onclick = () => {
    parallel = 'TP'
    refresh()
  }
  $('rx').onclick = () => choose(currentTransfer().previous)
  $('tx').onclick = () => choose(currentTransfer().next)
  $('follow').onclick = () => {
    const t = currentTransfer()
    if (t.step === stepCount - 1) return restart()
    selected = t.next
    jump(t.step + 1)
  }
  $('restart').onclick = restart
  $('backStep').onclick = () => jump(step() - 1)
  $('nextStep').onclick = () => jump(step() + 1)
  $('flowPause').onclick = togglePause

  $('connect').onclick = openRing
  $('layer').onchange = () => {
    layer = +select('layer').value
    refresh()
  }
  $('filter').onchange = $('stateFilter').onchange = refreshTable

  $('prev').onclick = () => browse(-1)
  $('next').onclick = () => browse(1)
  $('pause').onclick = togglePause

  $('close').onclick = () => dialog.close()
  document.addEventListener('keydown', (e) => {
    if (
      !view ||
      document.querySelector('dialog[open]') ||
      e.target instanceof HTMLSelectElement ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey
    )
      return
    const offset = (
      { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -8, ArrowDown: 8 } as Record<string, number>
    )[e.key]
    if (offset) {
      e.preventDefault()
      browse(view === 'listTab' ? Math.sign(offset) : offset)
      if ((e.target as Element)?.closest('#matrix'))
        document.querySelector<HTMLButtonElement>('[data-gpu="' + selected + '"]')?.focus()
    }
    if (
      e.code === 'Space' &&
      (!(e.target instanceof HTMLButtonElement) || e.target.closest('#matrix'))
    ) {
      e.preventDefault()
      togglePause()
    }
  })

  // Both modes share controls but keep separate timelines. Pausing also freezes
  // in-flight packets. Only redraw the overlay between step boundaries.
  let last = performance.now()
  function tick(now: number) {
    const elapsed = Math.min(0.25, Math.max(0, (now - last) / 1000))
    last = now
    requestAnimationFrame(tick)
    if (!view || paused || document.hidden || dialog.open) return
    const delta = elapsed * (replay() ? Number(select('speed').value) : 1)
    if (replay()) {
      const before = step(),
        time = Math.floor(replayTime)
      replayTime += delta
      if (step() !== before) refresh()
      else {
        if (time !== Math.floor(replayTime)) refreshClock()
        matrix.animate(progress())
      }
    } else {
      monitorTime += delta
      if (Math.floor(monitorTime) === seconds) return
      seconds = Math.floor(monitorTime)
      samples = snapshot(seconds)
      refresh()
    }
  }
  requestAnimationFrame(tick)

  return { show, selected: () => selected, guide: () => dialog.showModal() }
}

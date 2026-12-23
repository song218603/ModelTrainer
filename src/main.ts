import { startDeep } from './deep'
import { startStudio } from './studio'
import { startBuilder } from './builder'
import './style.css'
import './lab.css'
import './builder.css'
import './studio.css'
import './deep.css'
import { startLab } from './lab'
import {
  createIcons,
  Blocks,
  RadioTower,
  BookOpen,
  Flag,
  SlidersHorizontal,
  Cpu,
  Info,
  History,
  Lightbulb,
  Workflow,
  Rows3,
  Columns3,
  List,
  Pause,
  Play,
  ChevronDown,
  CircleHelp,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Activity,
  X,
  MemoryStick,
  Thermometer,
  Zap,
  SkipBack,
  SkipForward,
  Route,
  ArrowRight,
} from 'lucide'
import { snapshot, sample, layers, statusNames, colors, nodeName, gpuName, pad } from './simulation'
import { createMatrix } from './matrix'
import { type Parallel, transfer, blockMiB, stepCount, stepSeconds, reductionExample } from './ring'

const $ = (id: string) => document.getElementById(id)!
const select = (id: string) => $(id) as HTMLSelectElement
const icons = {
  Blocks,
  RadioTower,
  BookOpen,
  Flag,
  SlidersHorizontal,
  Cpu,
  Info,
  History,
  Lightbulb,
  Workflow,
  Rows3,
  Columns3,
  List,
  Pause,
  Play,
  ChevronDown,
  CircleHelp,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Activity,
  X,
  MemoryStick,
  Thermometer,
  Zap,
  SkipBack,
  SkipForward,
  Route,
  ArrowRight,
}
const gauges = [
  ['memory', '显存占用', 'memory-stick', '#589fff', '/ 80 GB', 80],
  ['temp', '温度', 'thermometer', '#ffb45d', '°C', 100],
  ['power', '功耗', 'zap', '#aa90ff', '/ 700 W', 700],
] as const
$('gauges').innerHTML = gauges
  .map(
    ([key, label, icon, color]) =>
      '<div class="gauge"><div class="row"><span><i data-lucide="' +
      icon +
      '"></i>' +
      label +
      '</span><strong id="stat-' +
      key +
      '"></strong></div><div class="track"><div id="bar-' +
      key +
      '" style="background:' +
      color +
      '"></div></div></div>',
  )
  .join('')
createIcons({ icons })
const dialog = document.querySelector<HTMLDialogElement>('#ringHelp')!
const table = document.querySelector('tbody')!

let selected = 10,
  seconds = 0,
  paused = false,
  layer = 0
let view: 'deepTab' | 'studioTab' | 'buildTab' | 'labTab' | 'sceneTab' | 'metricsTab' | 'listTab' =
  location.hash === '#deepseek'
    ? 'deepTab'
    : location.hash === '#studio'
      ? 'studioTab'
      : location.hash === '#lab'
        ? 'labTab'
        : 'buildTab'
const workspace = () =>
  view === 'deepTab' || view === 'studioTab' || view === 'buildTab' || view === 'labTab'
const replay = () => view === 'sceneTab'
const matrix = createMatrix(choose)
let parallel: Parallel = 'DP'
let monitorTime = 0
let replayTime = 0
const step = () => Math.floor(replayTime / stepSeconds) % stepCount
const progress = () => (replayTime / stepSeconds) % 1
const currentTransfer = () => transfer(selected, parallel, step())
let samples = snapshot(0)
const total = (key: 'memory' | 'power' | 'util') => samples.reduce((n, s) => n + s[key], 0)
const unit = (v: number | string, label: string) => v + '<small>' + label + '</small>'
const dot = (index: number) => '<b style="--tone:' + colors[index] + '"></b>' + statusNames[index]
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
const steps = Array.from({ length: stepCount }, (_, i) => {
  const b = document.createElement('button')
  b.textContent = String(i + 1)
  b.title = (i < 7 ? 'Reduce-Scatter' : 'All-Gather') + ' · 第 ' + (i + 1) + ' 步'
  b.setAttribute('aria-label', b.title)
  b.onclick = () => jump(i)
  $('steps').append(b)
  return b
})

function updateFlow() {
  const t = currentTransfer()
  const dp = parallel === 'DP'
  $('dp').setAttribute('aria-pressed', String(dp))
  $('tp').setAttribute('aria-pressed', String(!dp))
  $('summary').textContent = dp
    ? '同一列的 GPU 各自处理一部分样本，再同步同一参数分片的梯度。'
    : '同一行的 GPU 分担一层的计算，这里对行并行线性层的部分输出求和。'
  $('fabric').textContent = dp ? '跨节点 · InfiniBand' : '节点内 · NVLink'
  $('phase').textContent = t.reducing ? '归约分散 · 逐元素相加' : '全收集 · 保存归约结果'
  $('block').textContent = '分块 ' + pad(t.receiveBlock)
  document
    .querySelectorAll('.phases span')
    .forEach((el, i) => el.classList.toggle('active', i === (t.reducing ? 0 : 1)))
  $('stepLabel').textContent = '第 ' + (t.step + 1) + ' / ' + stepCount + ' 步'
  steps.forEach((b, i) => {
    b.classList.toggle('done', i < t.step)
    b.setAttribute('aria-current', i === t.step ? 'step' : 'false')
  })
  $('rx').textContent = gpuName(t.previous)
  $('tx').textContent = gpuName(t.next)
  $('rxBlock').textContent = '分块 ' + pad(t.receiveBlock) + ' · ' + blockMiB + ' MiB'
  $('txBlock').textContent = '分块 ' + pad(t.sendBlock) + ' · ' + blockMiB + ' MiB'

  const ex = reductionExample(t)
  const number = (label: string, n: number) => '<div><b>' + n + '</b><small>' + label + '</small></div>'
  $('math').innerHTML =
    number('从 ' + pad(t.previous) + ' 收到', ex.incoming) +
    (t.reducing ? '<i>+</i>' + number('本地值', ex.local) + '<i>=</i>' : '<i>→</i>') +
    number(t.reducing ? (t.step === 6 ? '完整和' : '部分和') : '写入本地', ex.result)
  $('action').textContent = t.reducing
    ? t.step === 6
      ? '8 张卡的贡献已全部相加。下一步开始分发结果。'
      : '本步结束后已累加 ' +
        (t.step + 2) +
        ' 张卡的值。下一步把 ' +
        ex.result +
        ' 发给 ' +
        gpuName(t.next) +
        '。'
    : t.step === 13
      ? '本步结束后，组内每张卡都持有完整的 8 个分块。'
      : '分块已完成求和，直接保存并在下一步转发。'
  $('follow').querySelector('span')!.textContent =
    t.step === 13 ? '本轮结束 · 从头演示' : '跟随分块 ' + pad(t.sendBlock) + ' 到 ' + gpuName(t.next)

  $('legend').innerHTML =
    '<span class="self">选中</span><span class="receive">上游</span><span class="send">下游</span><span class="member">同组</span>'
  matrix.render(samples, selected, 0, t)
  matrix.animate(progress())
}
function syncControls() {
  $('deep').hidden = view !== 'deepTab'
  $('studio').hidden = view !== 'studioTab'
  $('lab').hidden = view !== 'labTab'
  $('builder').hidden = view !== 'buildTab'
  $('legacy').hidden = workspace()
  const active = replay(),
    list = view === 'listTab'
  for (const id of ['communication', 'modes', 'ring']) $(id).hidden = !active
  for (const id of ['totals', 'monitor', 'monitorControls', 'tasks', 'connect']) $(id).hidden = active
  $('view').hidden = list
  $('layer').hidden = active || list
  $('inventory').hidden = !list
  $('title').textContent = active ? '多卡并行通信' : list ? '设备列表' : '设备状态'
  if (!active) $('summary').textContent = '模拟负载 · 64 张 H100 · 每卡 80 GB 显存'
  for (const id of ['buildTab', 'labTab', 'deepTab', 'studioTab', 'sceneTab', 'listTab', 'metricsTab'])
    $(id).setAttribute('aria-pressed', String(view === id))
  $('live').textContent = paused ? '已暂停' : '模拟中'
  const icon = '<i data-lucide="' + (paused ? 'play' : 'pause') + '"></i>'
  $('flowPause').innerHTML = icon + (paused ? '继续' : '暂停')
  $('pause').innerHTML = icon
  $('pause').setAttribute('aria-label', paused ? '继续模拟' : '暂停模拟')
  createIcons({ icons })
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
    updateFlow()
    return
  }
  $('op').textContent = s.op

  $('status').innerHTML = dot(s.status)
  $('util').innerHTML = unit(s.util, '%')

  $('avg').innerHTML = unit((total('util') / 64).toFixed(1), '%')
  $('mem').innerHTML = unit((total('memory') / 1000).toFixed(2), 'TB')
  $('power').innerHTML = unit((total('power') / 1000).toFixed(1), 'kW')
  const trace = Array.from({ length: 61 }, (_, i) =>
    [5 * i, (89 - sample(selected, seconds - 60 + i).util * 0.88).toFixed(2)].join(' '),
  ).join(' L')
  $('line').setAttribute('d', 'M' + trace)
  $('area').setAttribute('d', 'M' + trace + ' V90 H0 Z')
  for (const [key, , , , label, max] of gauges) {
    $('stat-' + key).innerHTML = unit(key === 'memory' ? s[key].toFixed(1) : s[key], label)
    $('bar-' + key).style.width = (s[key] / max) * 100 + '%'
  }
  $('legend').innerHTML =
    layer === 0
      ? statusNames
          .map(
            (_, i) => '<span>' + dot(i) + ' ' + samples.filter((s) => s.status === i).length + '</span>',
          )
          .join('')
      : ['', '0%', '48 GB', '45°C'][layer] +
        '<i style="background:linear-gradient(to right,' +
        (layer === 3 ? '#986e0b,#ff5748' : '#0b3f98,#3ef0a6') +
        ')"></i>' +
        ['', '100%', '80 GB', '80°C'][layer]
  if (workspace()) return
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

function mode(next: typeof view) {
  if (view === 'deepTab') deep.pause()
  if (view === 'studioTab') studio.pause()
  view = next
  if (workspace())
    window.history.replaceState(
      null,
      '',
      view === 'deepTab'
        ? '#deepseek'
        : view === 'studioTab'
          ? '#studio'
          : view === 'labTab'
            ? '#lab'
            : '#start',
    )
  syncControls()
  refresh()
  if (view === 'listTab' && !rows[selected].hidden) rows[selected].scrollIntoView({ block: 'nearest' })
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

$('connect').onclick = () => mode('sceneTab')
$('layer').onchange = () => {
  layer = +select('layer').value
  refresh()
}
$('filter').onchange = $('stateFilter').onchange = refreshTable
for (const tab of [
  'buildTab',
  'labTab',
  'deepTab',
  'studioTab',
  'sceneTab',
  'metricsTab',
  'listTab',
] as const)
  $(tab).onclick = () => mode(tab)
$('prev').onclick = () => browse(-1)
$('next').onclick = () => browse(1)
$('pause').onclick = togglePause
const deep = startDeep()
const studio = startStudio()
const lab = startLab(() => mode('sceneTab'))
startBuilder((strategy) => {
  if (strategy) lab.load(strategy)
  else lab.next()
  mode('labTab')
  window.scrollTo(0, 0)
})
function showRoute() {
  $('journey').replaceChildren()
  ;['8 卡', '16 卡', '64 卡', '512 卡', '4,096 卡', '16,384 卡', '131,072 卡'].forEach((label, i) => {
    const button = document.createElement('button')
    const done = i ? lab.finished(i - 1) : !!$('builder').dataset.complete
    button.textContent = (done ? '✓ ' : '') + label
    button.className = done ? 'won' : ''
    button.onclick = () => {
      if (i) {
        lab.next(i - 1)
        mode('labTab')
        window.scrollTo(0, 0)
      } else $('road').scrollIntoView({ block: 'nearest' })
    }
    $('journey').append(button)
  })
}
showRoute()
$('buildTab').addEventListener('click', showRoute)
new MutationObserver(showRoute).observe($('builder'), {
  attributes: true,
  attributeFilter: ['data-complete'],
})
$('help').onclick = () =>
  view === 'deepTab'
    ? deep.guide()
    : view === 'studioTab'
      ? studio.guide()
      : view === 'buildTab'
        ? $('readBook').click()
        : view === 'labTab'
          ? lab.guide()
          : dialog.showModal()
$('close').onclick = () => dialog.close()
document.addEventListener('keydown', (e) => {
  if (
    workspace() ||
    document.querySelector('dialog[open]') ||
    dialog.open ||
    e.target instanceof HTMLSelectElement ||
    e.altKey ||
    e.metaKey ||
    e.ctrlKey
  )
    return
  const offset = ({ ArrowRight: 1, ArrowLeft: -1, ArrowUp: -8, ArrowDown: 8 } as Record<string, number>)[
    e.key
  ]
  if (offset) {
    e.preventDefault()
    browse(view === 'listTab' ? Math.sign(offset) : offset)
    if ((e.target as Element)?.closest('#matrix'))
      document.querySelector<HTMLButtonElement>('[data-gpu="' + selected + '"]')?.focus()
  }
  if (e.code === 'Space' && (!(e.target instanceof HTMLButtonElement) || e.target.closest('#matrix'))) {
    e.preventDefault()
    togglePause()
  }
})
syncControls()
refresh()
// Both modes share controls but keep separate timelines. Pausing also freezes
// in-flight packets. Only redraw the overlay between step boundaries.
let last = performance.now()
function tick(now: number) {
  const elapsed = Math.min(0.25, Math.max(0, (now - last) / 1000))
  last = now
  requestAnimationFrame(tick)
  if (workspace() || paused || document.hidden || dialog.open) return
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

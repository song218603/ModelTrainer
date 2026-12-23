import './style.css'
import './communication.css'
import {
  createIcons,
  Boxes,
  List,
  Pause,
  Play,
  ChevronDown,
  CircleHelp,
  Layers,
  Minus,
  Plus,
  Scan,
  RotateCcw,
  Maximize,
  Minimize,
  Cpu,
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
} from 'lucide'
import { snapshot, sample, layers, statusNames, colors, nodeName, gpuName, pad } from './simulation'
import { makeScene } from './cluster'
import { type Parallel, transfer, role, blockMiB, stepCount, stepSeconds } from './ring'

const $ = (id: string) => document.getElementById(id)!
const select = (id: string) => $(id) as HTMLSelectElement
const icons = {
  Boxes,
  List,
  Pause,
  Play,
  ChevronDown,
  CircleHelp,
  Layers,
  Minus,
  Plus,
  Scan,
  RotateCcw,
  Maximize,
  Minimize,
  Cpu,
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
const dialog = document.querySelector('dialog')!
const table = document.querySelector('tbody')!
let selected = 10,
  seconds = 0,
  paused = false,
  list = false,
  layer: number = layers.length
const flowLayer = layers.length
let parallel: Parallel = 'DP'
let monitorTime = 0
let replayTime = 0
const replay = () => layer === flowLayer && !list && !!scene
const step = () => Math.floor(replayTime / stepSeconds) % stepCount
const progress = () => (replayTime / stepSeconds) % 1
const currentTransfer = () => transfer(selected, parallel, step())
let samples = snapshot(0)
let scene: ReturnType<typeof makeScene> | undefined
const total = (key: 'memory' | 'power' | 'util') => samples.reduce((n, s) => n + s[key], 0)
const unit = (v: number | string, label: string) => v + '<small>' + label + '</small>'
const dot = (index: number) => '<b style="--tone:' + colors[index] + '"></b>' + statusNames[index]
function options(id: string, labels: readonly string[]) {
  labels.forEach((label, i) => select(id).add(new Option(label, String(i))))
}
options('layer', [...layers, '通信路径'])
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
  b.title = (i < 7 ? 'Reduce-Scatter' : 'All-Gather') + ' · 第 ' + (i + 1) + ' 步'
  b.setAttribute('aria-label', b.title)
  b.onclick = () => jump(i)
  $('steps').append(b)
  return b
})
const members = Array.from({ length: 8 }, () => {
  const button = document.createElement('button')
  $('members').append(button)
  return button
})
function updateFlow() {
  const t = currentTransfer()
  $('dp').setAttribute('aria-pressed', String(parallel === 'DP'))
  $('tp').setAttribute('aria-pressed', String(parallel === 'TP'))
  $('fabric').textContent = parallel === 'DP' ? 'InfiniBand · 梯度同步' : 'NVLink · 张量归约'
  $('payload').textContent = '每卡 ' + blockMiB * 8 + ' MiB'
  $('phase').textContent = t.reducing ? 'Reduce-Scatter' : 'All-Gather'
  $('stepLabel').textContent = '第 ' + (t.step + 1) + ' / ' + stepCount + ' 步'
  steps.forEach((b, i) => {
    b.classList.toggle('done', i < t.step)
    b.setAttribute('aria-current', i === t.step ? 'step' : 'false')
  })
  $('rx').textContent = gpuName(t.previous)
  $('tx').textContent = gpuName(t.next)
  $('rxBlock').textContent = '分块 ' + pad(t.receiveBlock) + ' · ' + blockMiB + ' MiB'
  $('txBlock').textContent = '分块 ' + pad(t.sendBlock) + ' · ' + blockMiB + ' MiB'
  $('action').textContent = t.reducing
    ? '把收到的分块 ' +
      pad(t.receiveBlock) +
      ' 与本地数据相加，' +
      (t.step === 6 ? '得到该分块的完整归约结果。' : '下一步将部分和发给 ' + gpuName(t.next) + '。')
    : '保存分块 ' +
      pad(t.receiveBlock) +
      ' 的完整归约结果，' +
      (t.step === 13 ? '本轮结束后每张卡都有全部 8 个分块。' : '下一步继续向下游转发。')
  $('follow').querySelector('span')!.textContent =
    t.step === 13 ? '本轮结束 · 从头演示' : '跟随分块 ' + pad(t.sendBlock) + ' 到 ' + gpuName(t.next)
  members.forEach((b, i) => {
    const id = t.group[i]
    b.textContent = pad(id)
    b.title = gpuName(id) + ' · ' + nodeName(id)
    b.setAttribute('aria-label', b.title)
    b.setAttribute('aria-pressed', String(id === selected))
    b.className = role(t, id)
    b.onclick = () => choose(id)
  })
  $('legend').innerHTML =
    '<span><b style="--tone:#54bdff"></b>接收</span><span><b style="--tone:#ffb458"></b>发送</span><span><b style="--tone:#3ac8b2"></b>同组</span>'
  $('status').style.setProperty('--tone', '#54bdff')
  $('status').textContent = '通信演示'
  scene?.update(samples, selected, 0, t)
  scene?.animate(progress())
}
function syncControls() {
  const active = replay()
  for (const name of ['communication', 'modes']) $(name).hidden = !active
  for (const name of ['totals', 'monitor', 'tasks']) $(name).hidden = active
  $('connect').hidden = !scene
  $('live').classList.toggle('halt', paused)
  $('live').querySelector('span')!.textContent = paused
    ? '模拟已暂停'
    : active
      ? '通信演示中'
      : '模拟运行中'
  $('flowPause').textContent = paused ? '继续演示' : '暂停演示'
  $('flowPause').setAttribute('aria-label', $('flowPause').textContent!)
  setIcon('pause', paused ? 'play' : 'pause', paused ? '继续模拟' : '暂停模拟')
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
  $('status').style.setProperty('--tone', colors[s.status])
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
  if (list) refreshTable()
  else scene?.update(samples, selected, layer)
}
function choose(id: number) {
  selected = (id + 64) % 64
  refresh()
  if (list && !rows[selected].hidden) rows[selected].scrollIntoView({ block: 'nearest' })
}
function browse(step: number) {
  if (!list) return choose(selected + step)
  for (let i = 1; i <= 64; i++) {
    const id = (selected + i * step + 64) % 64
    if (!rows[id].hidden) return choose(id)
  }
}
function mode(showList: boolean) {
  list = showList
  $('view').hidden = list
  $('inventory').hidden = !list
  $('sceneTab').setAttribute('aria-pressed', String(!list))
  $('listTab').setAttribute('aria-pressed', String(list))
  if (list && document.body.classList.contains('wide')) expand()
  syncControls()
  refresh()
  if (list && !rows[selected].hidden) rows[selected].scrollIntoView({ block: 'nearest' })
}
function setIcon(id: string, icon: string, label: string) {
  $(id).title = label
  $(id).setAttribute('aria-label', label)
  $(id).innerHTML = '<i data-lucide="' + icon + '"></i>'
  createIcons({ icons })
}
function expand() {
  const wide = document.body.classList.toggle('wide')
  setIcon('expand', wide ? 'minimize' : 'maximize', wide ? '显示详情' : '放大场景')
}
function togglePause() {
  paused = !paused
  syncControls()
}
function changeLayer(value: number) {
  layer = value
  select('layer').value = String(value)
  if (list) mode(false)
  else {
    syncControls()
    refresh()
  }
  document.querySelector('.sideBody')!.scrollTop = 0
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
  if (parallel === 'TP') scene?.frameNode(selected)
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
$('connect').onclick = () => changeLayer(flowLayer)
$('inspect').onclick = () => changeLayer(0)
$('layer').onchange = () => changeLayer(+select('layer').value)
$('filter').onchange = $('stateFilter').onchange = refreshTable
$('sceneTab').onclick = () => mode(false)
$('listTab').onclick = () => mode(true)
$('prev').onclick = () => browse(-1)
$('next').onclick = () => browse(1)
$('pause').onclick = togglePause
$('in').onclick = () => scene?.zoom(1.2)
$('out').onclick = () => scene?.zoom(1 / 1.2)
$('reset').onclick = () => scene?.reset()
$('above').onclick = () => scene?.reset(true)
$('expand').onclick = expand
$('help').onclick = () => dialog.showModal()
$('close').onclick = () => dialog.close()
document.addEventListener('keydown', (e) => {
  if (dialog.open || e.target instanceof HTMLSelectElement || e.altKey || e.metaKey || e.ctrlKey) return
  if (e.key === 'ArrowRight') browse(1)
  if (e.key === 'ArrowLeft') browse(-1)
  if (e.key === 'Escape' && document.body.classList.contains('wide')) expand()
  if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault()
    togglePause()
  }
})
try {
  scene = makeScene($('world') as HTMLCanvasElement, choose)
} catch (error) {
  console.error(error)
  mode(true)
  const btn = $('sceneTab') as HTMLButtonElement
  btn.textContent = '3D 场景不可用'
  btn.disabled = true
  btn.title = '请启用 WebGL 2 和硬件加速后刷新'
}
syncControls()
refresh()
// Both modes share controls but keep separate timelines. Pausing also freezes
// in-flight packets. Only redraw the overlay between step boundaries.
let last = performance.now()
function tick(now: number) {
  const elapsed = Math.min(0.25, Math.max(0, (now - last) / 1000))
  last = now
  requestAnimationFrame(tick)
  if (paused || document.hidden) return
  const delta = elapsed * Number(select('speed').value)
  if (replay()) {
    const before = step(),
      time = Math.floor(replayTime)
    replayTime += delta
    if (step() !== before) refresh()
    else {
      if (time !== Math.floor(replayTime)) refreshClock()
      scene?.animate(progress())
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

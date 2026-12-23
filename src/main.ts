import './style.css'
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
} from 'lucide'
import { snapshot, sample, layers, statusNames, colors, nodeName, gpuName, pad } from './simulation'
import { makeScene } from './cluster'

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
  layer = 0
let samples = snapshot(0)
let scene: ReturnType<typeof makeScene> | undefined
const total = (key: 'memory' | 'power' | 'util') => samples.reduce((n, s) => n + s[key], 0)
const unit = (v: number | string, label: string) => v + '<small>' + label + '</small>'
const dot = (index: number) => '<b style="--tone:' + colors[index] + '"></b>' + statusNames[index]
function options(id: string, labels: readonly string[]) {
  labels.forEach((label, i) => select(id).add(new Option(label, String(i))))
}
options('layer', layers)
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
function refresh() {
  const s = samples[selected]
  $('device').textContent = gpuName(selected)
  $('node').textContent = nodeName(selected)
  $('slot').textContent = 'Local Rank ' + s.local
  $('op').textContent = s.op
  $('rank').textContent = String(selected)
  $('status').style.setProperty('--tone', colors[s.status])
  $('status').innerHTML = dot(s.status)
  $('util').innerHTML = unit(s.util, '%')
  $('clock').textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(pad)
    .join(':')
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
  $('live').classList.toggle('halt', paused)
  $('live').querySelector('span')!.textContent = paused ? '模拟已暂停' : '模拟运行中'
  setIcon('pause', paused ? 'play' : 'pause', paused ? '继续模拟' : '暂停模拟')
}
$('layer').onchange = () => {
  layer = +select('layer').value
  refresh()
}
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
refresh()
setInterval(() => {
  if (paused) return
  seconds += Number(select('speed').value)
  samples = snapshot(seconds)
  refresh()
}, 1000)

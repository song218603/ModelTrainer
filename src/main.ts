import './app/style.css'
import './campaign/style.css'
import './builder/style.css'
import './qwen/style.css'
import './deepseek/style.css'
import './v3/style.css'
import { startGPU } from './gpu/controller.ts'
import { startV3 } from './v3/controller.ts'
import { startDeepSeek } from './deepseek/controller.ts'
import { startQwen } from './qwen/controller.ts'
import { startBuilder } from './builder/controller.ts'
import { startCampaign } from './campaign/controller.ts'
import { startCluster, type ClusterTab } from './cluster/controller.ts'
import { mountHandbook } from './app/handbook.ts'
import { $ } from './shared/dom.ts'
import { renderIcons } from './shared/icons.ts'

const openBook = mountHandbook()
const openRing = () => mode('sceneTab')
const cluster = startCluster(openRing)
const deep = startDeepSeek()
const studio = startQwen()

const lab = startCampaign({
  openRing,
  openBook,
  openBuilder: () => mode('buildTab'),
  builderDone: () => builder.finished(),
  trainingRuns: () => v3.records(),
  openTraining: () => mode('labV3'),
})
const builder = startBuilder((strategy) => {
  if (strategy) lab.load(strategy)
  else lab.next()
  mode('labTab')
  window.scrollTo(0, 0)
}, showRoute)
const v3 = startV3({
  strategy: lab.strategy,
  connected: builder.connected,
  placement: deep.placement,
  exit: () => mode('labTab'),
})
const gpu = startGPU(() => {
  mode(previous)
  window.scrollTo(0, previousY)
})
const pages = {
  gpuTab: { root: 'gpu', hash: '#gpu', guide: gpu.guide },
  labV3: { root: 'v3', hash: '#v3', guide: v3.guide },
  buildTab: { root: 'builder', hash: '#start', guide: openBook },
  labTab: { root: 'lab', hash: '#lab', guide: lab.guide },
  deepTab: { root: 'deep', hash: '#deepseek', guide: deep.guide },
  studioTab: { root: 'studio', hash: '#studio', guide: studio.guide },
}
type Page = keyof typeof pages
type Tab = Page | ClusterTab
const pageIds = Object.keys(pages) as Page[]
const tabs: Tab[] = [...pageIds, 'sceneTab', 'metricsTab', 'listTab']
const isPage = (id: Tab): id is Page => id in pages
let previous: Tab = 'buildTab',
  previousY = 0
const isFlash = () => location.hash === '#flash' || location.hash === '#flash-backward'
let view: Tab = isFlash()
  ? 'gpuTab'
  : (pageIds.find((id) => pages[id].hash === location.hash) ?? 'buildTab')

function mode(next: Tab, flash = false) {
  if (next === 'gpuTab' && view !== 'gpuTab') {
    previous = view
    previousY = window.scrollY
  }
  if (view === 'gpuTab') gpu.pause()
  if (view === 'labV3') v3.pause()
  if (view === 'deepTab') deep.pause()
  if (view === 'studioTab') studio.pause()
  view = next
  for (const id of tabs) $(id).setAttribute('aria-pressed', String(view === id))
  for (const id of pageIds) $(pages[id].root).hidden = view !== id
  $('legacy').hidden = isPage(view)
  if (isPage(view)) {
    cluster.show()
    if (view === 'gpuTab') gpu.open(flash)
    else history.replaceState(null, '', pages[view].hash)
    if (view === 'buildTab') showRoute()
    if (view === 'labV3') {
      $('labTab').setAttribute('aria-pressed', 'true')
      v3.open()
    }
  } else cluster.show(view)
}
function showRoute() {
  $('journey').replaceChildren()
  ;['8 卡', '16 卡', '64 卡', '512 卡', '4,096 卡', '16,384 卡', '131,072 卡'].forEach((label, i) => {
    const button = document.createElement('button')
    const done = i ? lab.finished(i - 1) : builder.finished()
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

for (const tab of tabs) $(tab).onclick = () => mode(tab)
$('hgLaunch').onclick = () => {
  gpu.load(0, { name: '集群 GPU ' + cluster.selected() + ' · 示例矩阵', m: 128, n: 512, k: 32 })
  mode('gpuTab')
}
document.addEventListener('click', (e) => {
  const el = (e.target as Element).closest<HTMLElement>('#studio [data-kernel], #v3 [data-kernel]')
  if (!el) return
  const { kernel, m, n, k } = el.dataset
  gpu.load(0, { name: kernel!, m: Number(m), n: Number(n), k: Number(k) })
  mode('gpuTab')
})
$('deepV3').onclick = $('buildV3').onclick = () => mode('labV3')
$('help').onclick = () => (isPage(view) ? pages[view].guide() : cluster.guide())
renderIcons()
window.addEventListener('hashchange', () => {
  if (isFlash() || location.hash === '#gpu') mode('gpuTab', isFlash())
})
mode(view, isFlash())

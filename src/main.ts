import './app/style.css'
import './campaign/style.css'
import './builder/style.css'
import './qwen/style.css'
import './deepseek/style.css'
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
})
const builder = startBuilder((strategy) => {
  if (strategy) lab.load(strategy)
  else lab.next()
  mode('labTab')
  window.scrollTo(0, 0)
}, showRoute)
const pages = {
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
let view: Tab = pageIds.find((id) => pages[id].hash === location.hash) ?? 'buildTab'

function mode(next: Tab) {
  if (view === 'deepTab') deep.pause()
  if (view === 'studioTab') studio.pause()
  view = next
  for (const id of tabs) $(id).setAttribute('aria-pressed', String(view === id))
  for (const id of pageIds) $(pages[id].root).hidden = view !== id
  $('legacy').hidden = isPage(view)
  if (isPage(view)) {
    cluster.show()
    history.replaceState(null, '', pages[view].hash)
    if (view === 'buildTab') showRoute()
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
$('help').onclick = () => (isPage(view) ? pages[view].guide() : cluster.guide())
renderIcons()
mode(view)

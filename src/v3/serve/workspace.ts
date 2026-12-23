import type { Job } from '../job.ts'
import { complete } from '../post/progress.ts'
import { compact, options, ready, reference, type Cluster } from './cluster.ts'
import { createService, factors, loadModel, simulate, type Trace } from './engine.ts'
import { initialFocus } from './network.ts'
import { serviceView } from './view.ts'
import './style.css'
import { button } from '../setup-view.ts'
import { initialSession } from './batch/missions.ts'
import { laboratory } from './batch/workspace.ts'
import './batch/style.css'
import { initialChat } from './chat/missions.ts'
import { conversations } from './chat/workspace.ts'
import { initialExperiment } from './spec/settings.ts'
import { initialExperts } from './experts/settings.ts'
import { balancing } from './experts/workspace.ts'
import { initialPD } from './pd/settings.ts'
import { dispatch } from './pd/workspace.ts'
import { speculation } from './spec/workspace.ts'

export function deployment(job: Job, save: () => void) {
  const post = job.post
  if (!post || !complete(post)) throw Error('Missing final policy')
  const model = loadModel(job.checkpoint, post.stages[3].net, post.stages[1].settings.scale)
  const s = (job.service ??= createService())
  let lab = s.online && s.batch ? laboratory(s.cluster, model, s.batch, save) : undefined
  let chat = s.chat?.open ? conversations(s.cluster, model, s.chat, save) : undefined
  const current = () => ({ text: s.request?.text, plan: s.batch?.plan })
  let spec = s.spec?.open ? speculation(s.cluster, model, s.spec, current, save) : undefined
  let pd = s.pd?.open ? dispatch(s.cluster, model, s.pd, save) : undefined
  let experts = s.experts?.open ? balancing(s.cluster, model, s.experts, save) : undefined
  const panel = () =>
    s.experts?.open
      ? experts
      : s.pd?.open
        ? pd
        : s.spec?.open
          ? spec
          : s.chat?.open
            ? chat
            : s.batch?.open
              ? lab
              : undefined
  const multi = () => !!panel()
  const focus = initialFocus()
  let trace: Trace | undefined
  let alternate: Trace | undefined
  function inspect(pos: number) {
    focus.pos = pos
    focus.node = focus.rank = -1
  }
  function seek(k: number) {
    if (!trace) return
    s.cursor = Math.max(0, Math.min(trace.frames.length - 1, k))
    inspect(Math.max(0, trace.frames[s.cursor].size - 1))
    save()
  }
  function restore() {
    if (!s.request) return
    alternate = undefined
    trace = simulate(model, s.cluster, s.request)
    seek(s.cursor)
  }
  restore()
  function submit(form: HTMLFormElement) {
    if (form.id === 'ccForm') return chat?.submit(form) ?? false
    const text = form.querySelector<HTMLInputElement>('#svPrompt')!.value.trim()
    if (!factors(text)) {
      return false
    }
    const read = (key: string) =>
      Number(form.querySelector<HTMLSelectElement>('[data-key="sv-' + key + '"]')!.value)
    s.request = {
      text,
      limit: read('limit'),
      temp: read('temp'),
      seed: Math.floor(Math.random() * 4294967296),
    }
    s.cursor = 0
    restore()
    return true
  }
  function configure(key: string, n: number) {
    if (key.startsWith('e-')) return experts?.change(key.slice(2), n)
    if (key.startsWith('p-')) return pd?.change(key.slice(2), n)
    if (key.startsWith('s-')) return spec?.change(key.slice(2), n)
    if (key.startsWith('c-')) return chat?.change(key.slice(2), n)
    if (key.startsWith('b-')) return lab?.change(key.slice(2), n)
    if (key === 'layer') {
      focus.layer = n
      inspect(focus.pos)
    } else if (key === 'node') {
      focus.node = n
      focus.rank = 8 * n
    } else if (!s.online && Object.hasOwn(options, key)) {
      const k = key as keyof Cluster
      if (options[k].includes(n)) s.cluster[k] = n
      save()
    }
  }
  function click(action: string, n: number) {
    if (
      ['multi', 'single', 'chat', 'spec', 'withspec', 'pd', 'withpd', 'experts', 'withexperts'].includes(
        action,
      )
    ) {
      const useExperts = action === 'experts' || action === 'withexperts'
      if (useExperts && (!experts || action === 'withexperts')) {
        if (action === 'withexperts')
          s.experts = {
            ...initialExperts(0, s.batch?.plan),
            wins: s.experts?.wins ?? initialExperts().wins,
          }
        s.experts ??= initialExperts()
        experts = balancing(s.cluster, model, s.experts, save)
      }
      if (s.experts) s.experts.open = useExperts
      const usePD = action === 'pd' || action === 'withpd'
      if (usePD && (!pd || action === 'withpd')) {
        if (action === 'withpd')
          s.pd = {
            ...initialPD(s.cluster, 0, s.batch?.plan),
            wins: s.pd?.wins ?? [false, false, false, false],
          }
        s.pd ??= initialPD(s.cluster)
        pd = dispatch(s.cluster, model, s.pd, save)
      }
      if (s.pd) s.pd.open = usePD
      const useSpec = action === 'spec' || action === 'withspec'
      if (useSpec && !spec) {
        s.spec ??= initialExperiment()
        if (s.request && !s.spec.lesson) s.spec.text = s.request.text
        spec = speculation(s.cluster, model, s.spec, current, save)
      }
      if (s.spec) s.spec.open = useSpec
      if (action === 'spec' && s.request && s.spec && !s.spec.lesson && s.spec.text !== s.request.text)
        spec?.click('slevel', 0)
      if (action === 'withspec') spec?.click('sload', 0)
      if (!chat && action === 'chat') {
        s.chat ??= initialChat()
        chat = conversations(s.cluster, model, s.chat, save)
      }
      if (s.chat) s.chat.open = action === 'chat'
      if (!lab && action === 'multi') {
        s.batch ??= initialSession()
        lab = laboratory(s.cluster, model, s.batch, save)
      }
      if (s.batch) s.batch.open = action === 'multi'
      save()
      return
    }
    if (multi() && action !== 'config') return panel()!.click(action, n)
    switch (action) {
      case 'compare':
        if (s.request && finished())
          alternate = simulate(model, s.cluster.split ? compact() : reference(), s.request)
        return
      case 'ref':
        s.cluster = reference()
        break
      case 'small':
        s.cluster = compact()
        break
      case 'deploy':
        s.online = ready(s.cluster)
        if (s.pd) s.pd = { ...initialPD(s.cluster), open: false, wins: s.pd.wins }
        break
      case 'config':
        if (s.experts) {
          s.experts = { ...initialExperts(), open: false, wins: s.experts.wins }
          experts = undefined
        }
        if (s.pd) {
          s.pd = { ...initialPD(s.cluster), open: false, wins: s.pd.wins }
          pd = undefined
        }
        if (s.spec) {
          s.spec.open = false
          s.spec.step = 0
          spec = undefined
        }
        if (s.chat) {
          s.chat.open = false
          s.chat.step = 0
          chat = undefined
        }
        if (s.batch) s.batch = { ...initialSession(), open: false, wins: s.batch.wins }
        lab = undefined
        trace = undefined
        s.cursor = 0
        s.request = undefined
        s.online = false
        break
      case 'step':
        seek(s.cursor + 1)
        return
      case 'back':
        seek(s.cursor - 1)
        return
      case 'jump':
        seek(n)
        return
      case 'dir':
        focus.reverse = !!n
        return
      case 'lane':
        focus.lane = n
        inspect(focus.pos)
        return
      case 'rank':
        focus.rank = n
        return
      case 'pos':
        inspect(n)
        return
    }
    save()
  }
  const finished = () => panel()?.finished() ?? (!trace || s.cursor >= trace.frames.length - 1)
  function render(body: HTMLElement, playing: boolean) {
    const tabs = s.online
      ? `<div class="vLine btTabs"><div class="dsRow">${button('sv-single', '单请求追踪', !multi())}${button('sv-multi', '多用户并发 · 调度关卡', !!s.batch?.open)}${button('sv-chat', '多轮对话 · 前缀缓存', !!s.chat?.open)}${button('sv-spec', 'MTP · 投机解码', !!s.spec?.open)}${button('sv-pd', 'P/D 分离调度', !!s.pd?.open)}${button('sv-experts', '专家负载均衡', !!s.experts?.open)}</div>${multi() ? button('sv-config', '调整部署') : ''}</div>`
      : ''
    body.innerHTML = tabs + (panel()?.view(playing) ?? serviceView(s, trace, focus, playing, alternate))
    const wall = body.querySelector<HTMLElement>('.exWall')
    if (wall)
      wall.scrollTop =
        Number(wall.style.getPropertyValue('--row')) *
          (wall.querySelector('.exRow')!.getBoundingClientRect().height + 4) -
        125
    const list = body.querySelector('.ccMessages')
    if (list) list.scrollTop = list.scrollHeight
    body
      .querySelectorAll<HTMLInputElement>('#svForm input,#svForm select,#svForm button')
      .forEach((el) => (el.disabled = playing))
  }
  return {
    submit,
    configure,
    click,
    finished,
    render,
    seek: (n: number) => (multi() ? panel()!.seek(n) : seek(n)),

    delay: () =>
      s.experts?.open ? 1600 : s.pd?.open ? 1250 : s.spec?.open ? 980 : multi() ? 280 : 1350,
  }
}

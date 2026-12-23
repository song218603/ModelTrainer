import type { Job } from '../job.ts'
import { complete } from '../post/progress.ts'
import { compact, options, ready, reference, type Cluster } from './cluster.ts'
import { createService, factors, loadModel, simulate, type Trace } from './engine.ts'
import { initialFocus } from './network.ts'
import { serviceView } from './view.ts'
import './style.css'

export function deployment(job: Job, save: () => void) {
  const post = job.post
  if (!post || !complete(post)) throw Error('Missing final policy')
  const model = loadModel(job.checkpoint, post.stages[3].net, post.stages[1].settings.scale)
  const s = (job.service ??= createService())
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
        break
      case 'config':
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
  const finished = () => !trace || s.cursor >= trace.frames.length - 1
  function render(body: HTMLElement, playing: boolean) {
    body.innerHTML = serviceView(s, trace, focus, playing, alternate)
    body
      .querySelectorAll<HTMLInputElement>('#svForm input,#svForm select,#svForm button')
      .forEach((el) => (el.disabled = playing))
  }
  return { submit, configure, click, finished, render, seek }
}

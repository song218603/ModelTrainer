import { anchor, cursor, finish, inputs, preset, standard, trace, type Trace } from './model.ts'
import { flashView, type Focus } from './view.ts'
import { startReverse } from './reverse/workspace.ts'
import './style.css'

function paint(root: HTMLElement, u: Focus, t: Trace) {
  const { c } = u,
    { tile, phase } = cursor(t, u.step),
    frame = t.frames[tile]
  for (const canvas of root.querySelectorAll<HTMLCanvasElement>('[data-fmap]')) {
    const kind = canvas.dataset.fmap!
    const values = kind === 'q' ? t.q : kind === 'k' ? frame.k : kind === 'v' ? frame.v : frame.s
    const cols = kind === 's' ? c.bc : c.d,
      rows = values.length / cols
    const w = canvas.width / cols,
      h = canvas.height / rows
    const ctx = canvas.getContext('2d')!
    const r = u.query - t.top,
      j = Math.min(u.key, c.n - frame.left - 1)
    canvas.classList.toggle('dim', kind === 's' ? phase < 2 : kind !== 'q' && !phase)
    for (let i = 0; i < values.length; i++) {
      const y = Math.floor(i / cols),
        x = i % cols,
        v = values[i]
      const pad = (kind === 'q' || kind === 's' ? t.top : frame.left) + y >= c.n || v === -Infinity
      ctx.fillStyle = pad ? '#26374c' : v > 0 ? '#50ebc4' : '#9187ff'
      ctx.globalAlpha = pad ? 1 : Math.min(1, 0.12 + Math.abs(v) * 0.52)
      ctx.fillRect(x * w, y * h, w - (w > 7 ? 2 : 1), h - (h > 7 ? 2 : 1))
    }
    ctx.globalAlpha = 1
    ctx.strokeStyle = '#ffdb8a'
    ctx.lineWidth = 3
    const highlight = kind === 'q' || kind === 's' ? r : j
    ctx.strokeRect(1, highlight * h + 1, canvas.width - 3, h - 2)
    if (kind === 's' || kind === 'v') {
      const x = kind === 's' ? j : u.channel
      ctx.strokeStyle = '#fff'
      ctx.strokeRect(x * w + 1, 1, w - 2, canvas.height - 3)
    } else {
      ctx.strokeStyle = '#e3fbff'
      ctx.strokeRect(u.slice * 16 * w + 1, 1, 16 * w - 3, canvas.height - 3)
    }
  }
}

function initial(): Focus {
  return {
    c: preset(),
    query: 42,
    key: 5,
    channel: 0,
    slice: 0,
    step: 0,
    playing: false,
    strong: true,
    scale: 0,
  }
}

export function startFlash(root: HTMLElement, back: () => void, guide: () => void) {
  const u = initial()
  let x = inputs(u.c, u.strong),
    t = trace(u.c, Math.floor(u.query / u.c.br) * u.c.br, x),
    ref = standard(u.c, x, u.query),
    timer = 0
  let reverse = false
  const gradient = startReverse(
    root,
    (state) => {
      reverse = false
      const { point, c } = state
      Object.assign(u, {
        c,
        query: point.i,
        key: point.j % c.bc,
        channel: point.h,
        strong: state.strong,
        scale: state.scale,
      })
      refresh(Math.floor(point.j / c.bc), 2)
      history.replaceState(null, '', '#flash')
      draw()
      window.scrollTo(0, 0)
    },
    guide,
  )
  function open(direct: boolean) {
    reverse = direct
    if (reverse) {
      t.frames.length = 0
      gradient.sample()
    } else {
      if (!t.frames.length) refresh(0, 0)
      draw()
    }
  }
  function draw() {
    if (reverse) return gradient.draw()
    const active = document.activeElement as HTMLElement | null
    const selector = active?.dataset.fopt
      ? '[data-fopt="' + active.dataset.fopt + '"]'
      : active?.dataset.fa
        ? '[data-fa="' + active.dataset.fa + '"]'
        : active?.hasAttribute('data-fa-time')
          ? '[data-fa-time]'
          : ''
    const tables = Array.from(root.querySelectorAll('.faTable'), (el) => el.scrollLeft)
    root.innerHTML = flashView(u, t, ref)
    root.querySelectorAll('.faTable').forEach((el, i) => (el.scrollLeft = tables[i] ?? 0))
    const row = root.querySelector<HTMLElement>('tr.current')!
    const table = row.closest<HTMLElement>('.faTable')!
    table.scrollTop = row.getBoundingClientRect().bottom - table.getBoundingClientRect().bottom + 4
    paint(root, u, t)
    if (selector) root.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
  }
  function pause() {
    gradient.pause()
    window.clearTimeout(timer)
    u.playing = false
  }
  function next() {
    u.step++
    if (u.step >= finish(t)) pause()
    else timer = window.setTimeout(next, 1450)
    draw()
  }
  function jump(tile: number, phase: number) {
    const i = Math.min(tile, t.frames.length - 1)
    u.step = phase === 0 ? 0 : phase === 6 ? finish(t) : 5 * i + phase
    u.key = Math.min(u.key, u.c.n - 1 - t.frames[cursor(t, u.step).tile].left)
  }
  function refresh(tile: number, phase: number) {
    const { c } = u
    u.query = Math.min(u.query, c.n - 1)
    u.slice = Math.min(u.slice, c.d / 16 - 1)
    u.channel = Math.min(u.channel, c.d - 1)
    u.key = Math.min(u.key, c.bc - 1)
    x = inputs(c, u.strong)
    t = trace(c, Math.floor(u.query / c.br) * c.br, x)
    ref = standard(c, x, u.query)
    jump(tile, phase)
  }
  root.addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement
    if (reverse) return gradient.change(el)
    const k = el.dataset.fopt,
      n = Number(el.value)
    pause()
    if (el.hasAttribute('data-fa-time')) u.step = n
    else if (k === 'key') u.key = n - t.frames[cursor(t, u.step).tile].left
    else if (k === 'scale' || k === 'channel') u[k] = n
    else {
      const { tile, phase } = cursor(t, u.step)
      if (k === 'query') u.query = n
      else if (k === 'strong') u.strong = !!n
      else if (k === 'causal') u.c.causal = !!n
      else if (k === 'n' || k === 'br' || k === 'bc' || k === 'd') {
        u.c[k] = n
        if (k === 'n') {
          u.query = anchor(n).query
          u.scale = 0
        }
      } else return
      refresh(k === 'bc' || k === 'n' ? 0 : tile, phase)
    }
    draw()
  })
  root.addEventListener('pointerdown', (e) => {
    if ((reverse || u.playing) && (e.target as HTMLElement).matches('[data-fa-time],select')) {
      pause()
      root.querySelector('[data-fa="play"]')!.textContent = '▶ 播放'
    }
  })
  root.addEventListener('click', (e) => {
    if (reverse) return gradient.click(e)
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-fa],[data-fmap]')
    if (!el) return
    const [k, v] = (el.dataset.fa ?? 'map').split(':'),
      n = Number(v),
      was = u.playing
    const { tile, phase } = cursor(t, u.step),
      { c } = u
    pause()
    switch (k) {
      case 'backward': {
        const point = { i: u.query, j: Math.min(c.n - 1, t.frames[tile].left + u.key), h: u.channel }
        reverse = true
        history.replaceState(null, '', '#flash-backward')
        const { top, out, lse } = t
        t.frames.length = 0
        gradient.enter(c, x, u.strong, point, { top, out, lse }, u.scale)
        window.scrollTo(0, 0)
        return
      }
      case 'back':
        return back()
      case 'guide':
        return guide()
      case 'sample':
        Object.assign(u, initial())
        refresh(1, 3)
        break
      case 'first':
        u.step = 0
        break
      case 'prev':
        u.step = Math.max(0, u.step - 1)
        break
      case 'next':
        u.step = Math.min(finish(t), u.step + 1)
        break
      case 'last':
        u.step = finish(t)
        break
      case 'play':
        if (!was) {
          if (u.step === finish(t)) u.step = 0
          u.playing = true
          timer = window.setTimeout(next, 1000)
        }
        break
      case 'qblock':
        u.query = n * c.br + (u.query % c.br)
        refresh(tile, phase)
        break
      case 'block':
        jump(n, phase === 0 || phase === 6 ? 1 : phase)
        break
      case 'history':
        jump(n, 5)
        break
      case 'phase':
        jump(tile, n)
        break
      case 'prob':
        if (Math.floor(n / c.bc) >= t.frames.length) return
        u.key = n % c.bc
        jump(Math.floor(n / c.bc), 3)
        root.querySelector('.faDeck')?.scrollIntoView({ block: 'start' })
        break
      case 'slice':
        u.slice = n
        break
      case 'map': {
        const kind = el.dataset.fmap
        const rect = el.getBoundingClientRect()
        const row = Math.floor(
          ((e.clientY - rect.top) / rect.height) * (kind === 'q' || kind === 's' ? c.br : c.bc),
        )
        const col = Math.floor(((e.clientX - rect.left) / rect.width) * (kind === 's' ? c.bc : c.d))
        if (kind === 's' || kind === 'q') u.query = t.top + row
        if (kind !== 'q') u.key = kind === 's' ? col : row
        if (kind === 'v') u.channel = col
        else if (kind !== 's') u.slice = Math.floor(col / 16)
        refresh(tile, phase)
        break
      }
    }
    draw()
  })
  return { draw, pause, open, isReverse: () => reverse }
}

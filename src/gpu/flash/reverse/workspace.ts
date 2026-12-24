import { bf16 } from '../../mma.ts'
import { backward, checkpoint, numerical, upstream, type Point, type Saved } from '../backward.ts'
import { anchor, inputs, preset, span, type Shape, type Input, type Trace } from '../model.ts'
import { count, reverseView, type State } from './view.ts'
import './style.css'

function paint(root: HTMLElement, u: State) {
  const { c, point, run } = u,
    { top, left } = run.order[run.index]
  for (const canvas of root.querySelectorAll<HTMLCanvasElement>('[data-grad]')) {
    const values = run.active[canvas.dataset.grad as 'p' | 'dp' | 'ds']
    const max = values.reduce((a, b) => Math.max(a, Math.abs(b)), 1e-12)
    const w = canvas.width / c.bc,
      h = canvas.height / c.br
    const ctx = canvas.getContext('2d')!
    for (let i = 0; i < values.length; i++) {
      const r = Math.floor(i / c.bc),
        j = i % c.bc
      const masked = run.active.s[i] === -Infinity
      ctx.fillStyle = masked ? '#273649' : values[i] < 0 ? '#a193ff' : '#4ff4c8'
      ctx.globalAlpha = masked ? 1 : 0.06 + 0.94 * Math.sqrt(Math.abs(values[i]) / max)
      ctx.fillRect(j * w, r * h, w - 1, h - 1)
    }
    ctx.globalAlpha = 1
    ctx.lineWidth = 2
    ctx.strokeStyle = '#ffdb8a'
    ctx.strokeRect(1, (point.i - top) * h + 1, canvas.width - 2, h - 2)
    ctx.strokeStyle = '#fff'
    ctx.strokeRect((point.j - left) * w + 1, 1, w - 2, canvas.height - 2)
  }
}

export function startReverse(root: HTMLElement, forward: (state: State) => void, guide: () => void) {
  let u: State,
    cache: Saved,
    timer = 0
  function pause() {
    window.clearTimeout(timer)
    if (u) u.playing = false
  }
  function draw() {
    const selected = document.activeElement as HTMLElement | null
    const opt = selected?.dataset.fopt,
      btn = selected?.dataset.fa
    const focus = opt
      ? '[data-fopt="' + opt + '"]'
      : btn
        ? '[data-fa="' + btn + '"]'
        : selected?.hasAttribute('data-fa-time')
          ? '[data-fa-time]'
          : ''
    root.innerHTML = reverseView(u)
    paint(root, u)
    if (focus) root.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true })
    for (const active of root.querySelectorAll<HTMLElement>('.fbMap .here,.fbList .on')) {
      const host = active.closest<HTMLElement>('.fbMap,.fbList')!
      const box = host.getBoundingClientRect(),
        target = active.getBoundingClientRect()
      host.scrollLeft = target.right - box.right + 8
      host.scrollTop = target.bottom - box.bottom + 8
    }
  }
  function calculate(
    c: Shape,
    x: Input,
    strong: boolean,
    point: Point,
    source: number | null,
    rounded: boolean,
    phase: number,
    scale: number,
  ) {
    const saved = rounded ? { out: cache.out.map(bf16), lse: cache.lse } : cache
    const g = upstream(c, source)
    const run = backward(c, x, saved, g, point)
    const check = numerical(c, x, g, point)
    u = { c, x, strong, point, source, rounded, phase, scale, saved, g, run, check, playing: false }
  }
  function enter(
    c: Shape,
    x: Input,
    strong: boolean,
    point: Point,
    t?: Pick<Trace, 'top' | 'out' | 'lse'>,
    scale = 0,
    rounded = true,
  ) {
    pause()
    cache = checkpoint(c, x, t)
    calculate({ ...c }, x, strong, point, null, rounded, 2, scale)
    draw()
  }
  function sample() {
    const c = preset(),
      a = anchor(c.n)
    enter(c, inputs(c, true), true, { i: a.query, j: a.key, h: 0 })
  }
  function select(point: Point, phase = u.phase, source = u.source, rounded = u.rounded) {
    const playing = u.playing
    calculate(u.c, u.x, u.strong, point, source, rounded, phase, u.scale)
    u.playing = playing
  }
  function move(step: number) {
    const { c, point, run } = u
    const at = Math.floor(step / count)
    if (run.index === at) u.phase = step % count
    else {
      const { top, left } = run.order[at]
      select(
        {
          i: Math.min(c.n - 1, top + (point.i % c.br)),
          j: Math.min(c.n - 1, left + (point.j % c.bc)),
          h: point.h,
        },
        step % count,
      )
    }
  }
  const last = () => u.run.order.length * count - 1
  const now = () => u.run.index * count + u.phase
  function tick() {
    move(now() + 1)
    if (now() === last()) pause()
    else timer = window.setTimeout(tick, 1250)
    draw()
  }
  function change(el: HTMLSelectElement) {
    const field = el.dataset.fopt,
      v = Number(el.value)
    pause()
    if (el.hasAttribute('data-fa-time')) move(v)
    else if (field === 'i' || field === 'j' || field === 'h') select({ ...u.point, [field]: v })
    else if (field === 'round') select(u.point, u.phase, u.source, !!v)
    else if (field === 'scale') u.scale = v
    else {
      const c = { ...u.c }
      if (field === 'n' || field === 'd' || field === 'br' || field === 'bc') c[field] = v
      if (field === 'causal') c.causal = !!v
      const strong = field === 'strong' ? !!v : u.strong
      const i = Math.min(c.n - 1, u.point.i),
        j = Math.min(u.point.j, span(c, Math.floor(i / c.br) * c.br) - 1)
      return enter(
        c,
        inputs(c, strong),
        strong,
        { i, j, h: Math.min(u.point.h, c.d - 1) },
        undefined,
        field === 'n' ? 0 : u.scale,
        u.rounded,
      )
    }
    draw()
  }
  function click(e: MouseEvent) {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-fa],[data-grad]')
    if (!el) return
    const [key, arg, phase] = (el.dataset.fa ?? 'map').split(':'),
      n = Number(arg)
    const was = u.playing
    pause()
    switch (key) {
      case 'guide':
        return guide()
      case 'forward':
        return forward(u)
      case 'sample':
        return sample()
      case 'first':
        move(0)
        break
      case 'prev':
        move(Math.max(0, now() - 1))
        break
      case 'next':
        move(Math.min(last(), now() + 1))
        break
      case 'last':
        move(last())
        break
      case 'play':
        if (!was) {
          if (now() === last()) move(0)
          u.playing = true
          timer = window.setTimeout(tick, 1100)
        }
        break
      case 'phase':
        u.phase = n
        break
      case 'tile':
        move(n * count + u.phase)
        break
      case 'term':
        move(n * count + Number(phase))
        break
      case 'seed':
        select(u.point, u.phase, u.source === null ? u.point.i * u.c.d + u.point.h : null)
        break
      case 'map': {
        const { top, left } = u.run.order[u.run.index],
          rect = el.getBoundingClientRect()
        const i = top + Math.floor(((e.clientY - rect.top) / rect.height) * u.c.br)
        const j = left + Math.floor(((e.clientX - rect.left) / rect.width) * u.c.bc)
        if (i < u.c.n && j < u.c.n) select({ i, j, h: u.point.h }, el.dataset.grad === 'p' ? 2 : 4)
        break
      }
    }
    draw()
  }
  return { enter, sample, pause, change, click, draw }
}

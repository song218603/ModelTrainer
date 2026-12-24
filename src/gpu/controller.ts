import { readSaved, save } from '../shared/storage.ts'
import { initial, grid, normalize, jobs, location, lastStep, type Job } from './kernel.ts'
import { execute, fragments, type Patch } from './mma.ts'
import { display, guide, passed, type State } from './view.ts'
import { startFlash } from './flash/workspace.ts'
import { flashGuide } from './flash/view.ts'
import { backwardGuide } from './flash/reverse/view.ts'
import './style.css'

const key = 'mt-h100-1'
export function startGPU(back: () => void) {
  const root = document.getElementById('gpu')!
  root.innerHTML = '<div id="hgView"></div><div id="faView" hidden></div><dialog id="hgGuide"></dialog>'
  const body = root.querySelector<HTMLElement>('#hgView')!
  const attention = root.querySelector<HTMLElement>('#faView')!
  const dialog = root.querySelector<HTMLDialogElement>('dialog')!
  const flash = startFlash(attention, () => open(false), help)
  const record = readSaved(key)
  const u: State = {
    c: initial(),
    step: 0,
    cell: 0,
    term: 0,
    playing: false,
    wins: [0, 1, 2].map((i) => Array.isArray(record) && record[i] === true),
    lesson: 0,
    attempt: false,
    patched: false,
  }
  let steps = execute(u.c),
    timer = 0,
    patch: Patch | undefined
  const last = () => lastStep(steps.length)
  function draw() {
    u.patched = !!patch
    body.innerHTML = display(u, steps[location(u.step, steps.length).slice])
  }
  function pause() {
    flash.pause()
    window.clearTimeout(timer)
    if (u.playing) {
      u.playing = false
      draw()
    }
  }
  function rebuild() {
    normalize(u.c)
    patch = undefined
    steps = execute(u.c)
    u.step = 0
    u.cell = 0
    u.term = 0
  }
  function load(lesson: number, job?: Job) {
    pause()
    u.c = initial()
    u.custom = job
    u.lesson = lesson
    u.attempt = false
    if (job) u.c.job = job
    if (lesson === 2) u.c.job = jobs[4]
    if (lesson === 3) u.c.job = { name: '搬运演练', m: 16, n: 128, k: 128 }
    rebuild()
    if (lesson === 1) u.step = 4
    draw()
  }
  function play() {
    if (!u.playing) return
    if (u.step < last()) u.step++
    if (u.step === last()) u.playing = false
    else timer = window.setTimeout(play, 850)
    draw()
  }
  function field(k: string, n: number) {
    const c = u.c
    u.attempt = false
    if (k === 'slice') {
      u.step = n * 5 + Math.min(location(u.step, steps.length).phase, 4)
    } else if (k === 'buffers') c.buffers = n + 1
    else {
      if (k === 'job') {
        c.job = jobs[n] ?? u.custom!
        c.sm = c.wave = c.warp = c.fragment = 0
      } else if (k === 'tile' || k === 'wave' || k === 'warp' || k === 'fragment' || k === 'sm') {
        c[k] = n
        if (k === 'tile') c.sm = c.wave = c.warp = c.fragment = 0
      } else return
      rebuild()
    }
    draw()
  }
  function help() {
    pause()
    if (!attention.hidden) flash.draw()
    dialog.innerHTML = attention.hidden ? guide : flash.isReverse() ? backwardGuide : flashGuide
    dialog.showModal()
  }
  function open(showFlash = false) {
    pause()
    body.hidden = showFlash
    attention.hidden = !showFlash
    const reverse = showFlash && window.location.hash === '#flash-backward'
    history.replaceState(null, '', showFlash ? (reverse ? '#flash-backward' : '#flash') : '#gpu')
    if (showFlash) flash.open(reverse)
    else draw()
    window.scrollTo(0, 0)
  }
  root.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement
    if (!t.dataset.hfield) return
    const k = t.dataset.hfield,
      n = Number(t.value)
    pause()
    field(k, n)
  })
  root.addEventListener('submit', (e) => {
    e.preventDefault()
    const fields = new FormData(e.target as HTMLFormElement)
    pause()
    const g = grid(u.c),
      slice = location(u.step, g.depth).slice
    patch = {
      row: g.row + (u.cell >> 3),
      col: g.col + (u.cell % 8),
      k: slice * 16 + u.term,
      a: Number(fields.get('a')),
      b: Number(fields.get('b')),
    }
    steps = execute(u.c, patch)
    u.step = slice * 5 + 4
    draw()
  })
  root.addEventListener('click', (e) => {
    const data = (e.target as Element).closest<HTMLElement>('[data-h]')?.dataset.h
    if (!data) return
    const [action, value] = data.split(':'),
      n = Number(value),
      was = u.playing
    pause()
    const { slice } = location(u.step, steps.length)
    u.attempt = false
    switch (action) {
      case 'flash':
        return open(true)
      case 'close':
        dialog.close()
        return
      case 'guide':
        help()
        return
      case 'return':
        back()
        return
      case 'level':
        load(n)
        return
      case 'check':
        u.attempt = true
        if (passed(u)) {
          u.wins[u.lesson - 1] = true
          save(key, u.wins)
        }
        break
      case 'sm':
      case 'warp':
        return field(action, n)
      case 'buffer':
        u.c.buffers = n
        break
      case 'reset':
        u.step = 0
        break
      case 'prev':
        u.step = Math.max(0, u.step - 1)
        break
      case 'next':
        u.step = Math.min(last(), u.step + 1)
        break
      case 'end':
        u.step = last()
        break
      case 'phase':
        u.step = n === 5 ? last() : slice * 5 + n
        break
      case 'tick':
        u.step = n
        break
      case 'play':
        if (!was) {
          if (u.step === last()) u.step = 0
          u.playing = true
          timer = window.setTimeout(play, 650)
        }
        break
      case 'lane': {
        const [r, j] = fragments(n).d[0]
        u.cell = r * 8 + j
        break
      }
      case 'a':
        u.term = n % 16
        u.cell = (n >> 4) * 8 + (u.cell % 8)
        break
      case 'b':
        u.term = n >> 3
        u.cell = (u.cell >> 3) * 8 + (n % 8)
        break
      case 'd':
        u.cell = n
        break
      case 'term':
        u.term = n
        break
      case 'clear':
        patch = undefined
        steps = execute(u.c)
        break
    }
    draw()
  })
  return { pause, guide: help, load, open }
}

import type { Estimate, Segment } from '../training/estimate.ts'

const fmt = (v: number) => v.toFixed(v >= 100 ? 0 : 1)
export function createTrace(canvas: HTMLCanvasElement, readout: HTMLElement) {
  const ctx = canvas.getContext('2d')!
  const left = 39,
    pad = 10
  let active: Estimate | undefined, chosen: Segment | undefined
  let note = '',
    windowMs = 0,
    unit = 0,
    line = 0
  function paint() {
    const graph = active
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h || !graph) return
    const scale = Math.min(2, devicePixelRatio)
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    // At high accumulation, individual events would be smaller than a pixel.
    windowMs = graph.m > 32 ? graph.lanes[0].find((s) => s.micro === 23 && s.backward)!.end : graph.time
    unit = (w - left - pad) / windowMs
    line = (h - 25) / graph.lanes.length
    ctx.font = '12px Consolas, monospace'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    graph.lanes.forEach((lane, i) => {
      const y = 2 + i * line,
        height = Math.min(40, line * 0.78)
      const top = y + (line - height) / 2
      ctx.fillStyle = '#99afc4'
      ctx.fillText('P' + i, 2, y + line / 2)
      ctx.fillStyle = '#1d2d41'
      ctx.fillRect(left, top, Math.min(windowMs, graph.span) * unit, height)
      function rect(start: number, end: number, color: string, gap = 0) {
        if (end <= start || start >= windowMs) return
        end = Math.min(windowMs, end)
        ctx.fillStyle = color
        ctx.fillRect(left + start * unit, top, Math.max(0.4, (end - start) * unit - gap), height)
      }
      for (const event of lane) {
        const { start, end, mathEnd, backward, micro } = event
        if (start >= windowMs) break
        ctx.globalAlpha = chosen && micro !== chosen.micro ? 0.28 : 1
        const large = unit * (end - start) > 19
        rect(start, mathEnd, backward ? '#809cff' : '#43d7b1')
        rect(mathEnd, end, '#ffc175', unit * (end - mathEnd) > 2 ? 1 : 0)
        if (large && height > 13 && unit * (mathEnd - start) > 23) {
          ctx.textAlign = 'center'
          ctx.fillStyle = '#0a1928'
          ctx.fillText(
            (backward ? 'B' : 'F') + (micro + 1),
            left + (unit * (start + mathEnd)) / 2,
            top + height / 2,
          )
          ctx.textAlign = 'left'
        }
        ctx.globalAlpha = 1
      }
      rect(graph.span, graph.time, '#ffc175')
    })
    ctx.fillStyle = '#95a7be'
    const ticks = w > 540 ? 6 : 3
    for (let i = 0; i <= ticks; i++) {
      const x = left + ((w - left - pad) * i) / ticks
      ctx.textAlign = i === 0 ? 'left' : i === ticks ? 'right' : 'center'
      ctx.fillText(((windowMs * i) / ticks / 1000).toFixed(2) + 's', x, h - 9)
    }
  }
  function pick(e: MouseEvent) {
    const graph = active
    if (!graph || !unit) return
    const stage = Math.floor((e.offsetY - 2) / line),
      time = (e.offsetX - left) / unit
    chosen = graph.lanes[stage]?.find((event) => time >= event.start && time < event.end)
    if (stage < 0 || stage >= graph.lanes.length || time < 0 || time > windowMs)
      readout.textContent = note
    else if (chosen) {
      const part = time >= chosen.mathEnd ? '张量同步' : chosen.backward ? '反向传播' : '前向计算'
      readout.textContent =
        'P' +
        stage +
        ' · 微批 ' +
        (chosen.micro + 1) +
        ' · ' +
        part +
        ' · 此任务 ' +
        fmt(chosen.end - chosen.start) +
        ' ms'
    } else if (time >= graph.span)
      readout.textContent = '数据并行梯度同步 · ' + fmt(graph.dpTail) + ' ms 未被计算覆盖'
    else readout.textContent = 'P' + stage + ' · 空闲，等待下一份输入或反向梯度'
    paint()
  }
  function clear() {
    chosen = undefined
    readout.textContent = note
    paint()
  }
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') pick(e)
  })
  canvas.addEventListener('click', pick)
  canvas.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') clear()
  })
  canvas.addEventListener('keydown', (e) => {
    const graph = active
    if (!graph) return
    if (e.key === 'Escape') clear()
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const count = graph.m > 32 ? 24 : graph.m
    const index =
      ((chosen?.micro ?? (e.key === 'ArrowLeft' ? 0 : -1)) + (e.key === 'ArrowLeft' ? -1 : 1) + count) %
      count
    chosen = graph.lanes[0].find((s) => s.micro === index)
    readout.textContent = '高亮微批 ' + (index + 1) + ' · F 前向，B 反向'
    paint()
  })
  new ResizeObserver(paint).observe(canvas)
  return (result?: Estimate) => {
    if (!result) ctx.clearRect(0, 0, canvas.width, canvas.height)
    active = result
    note = result
      ? result.lanes.length +
        ' 段 · ' +
        result.m +
        ' 个微批 / 副本 · ' +
        (result.m > 32 ? '局部放大至第 24 次反向结束' : '选中色块追踪微批')
      : '配置暂时无法执行'
    clear()
  }
}

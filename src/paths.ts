import type { Camera, Vector3 } from 'three'
import { type Transfer, role, tones } from './ring'
import { pad } from './simulation'

type Point = { x: number; y: number }
function route(a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const length = Math.hypot(dx, dy)
  const bend = Math.min(42, length * 0.25)
  const nx = dy / (length || 1),
    ny = -dx / (length || 1)
  // Curve outwards from the ring. The midpoint stays visible in the top view.
  function at(t: number) {
    const arc = 4 * t * (1 - t) * bend
    return { x: a.x + dx * t + nx * arc, y: a.y + dy * t + ny * arc }
  }
  return { at, length, nx, ny }
}

// Composite moving packets in screen space. A camera change reprojects the GPU
// anchors; advancing the packet alone never redraws the static WebGL scene.
export function makePaths(canvas: HTMLCanvasElement, anchors: Vector3[], camera: Camera) {
  const ctx = canvas.getContext('2d')!
  let points: Point[] = [],
    edges: ReturnType<typeof route>[] = []
  let transfer: Transfer | undefined
  let scale = 1
  function project(t: Transfer | undefined, w: number, h: number) {
    transfer = t
    canvas.hidden = !t
    if (!t) return
    const dpr = Math.min(2, window.devicePixelRatio)
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    points = t.group.map((id) => {
      const p = anchors[id].clone().project(camera)
      return { x: ((p.x + 1) * w) / 2, y: ((1 - p.y) * h) / 2 }
    })
    edges = points.map((p, i) => route(p, points[(i + 1) % 8]))
    scale = Math.max(0.62, Math.min(1, w / 830))
  }
  function stroke(path: Path2D, color: string, width: number) {
    ctx.lineWidth = width
    ctx.strokeStyle = color
    ctx.stroke(path)
  }
  function draw(progress: number) {
    if (!transfer || !edges.length) return
    const t = transfer
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.lineCap = 'round'
    for (const [i, { at, length, nx, ny }] of edges.entries()) {
      if (length < 5) continue
      const tx = i === t.rank,
        rx = (i + 1) % 8 === t.rank
      const active = tx || rx
      const color = tx ? tones.send : rx ? tones.receive : tones.member
      const size = scale * (active ? 1 : 0.62)
      const path = new Path2D()
      const a = at(0),
        b = at(1),
        mid = at(0.5)
      path.moveTo(a.x, a.y)
      path.quadraticCurveTo(2 * mid.x - (a.x + b.x) / 2, 2 * mid.y - (a.y + b.y) / 2, b.x, b.y)
      stroke(path, '#04111eaf', size * 6)
      stroke(path, color + (active ? 'ef' : '97'), size * 2.8)
      const tip = at(0.68),
        prev = at(0.67)
      ctx.save()
      ctx.translate(tip.x, tip.y)
      ctx.rotate(Math.atan2(tip.y - prev.y, tip.x - prev.x))
      const arrowSize = Math.min(size, length / 55)
      ctx.scale(arrowSize, arrowSize)
      const arrow = new Path2D('M-7 -7 L9 0 L-7 7 L-4 0 Z')
      stroke(arrow, '#031222', 3)
      ctx.fillStyle = color
      ctx.fill(arrow)
      ctx.restore()
      const p = at(progress)
      ctx.save()
      ctx.shadowColor = color
      ctx.shadowBlur = active ? 13 : 4
      for (let j = 6; j > 0; j--) {
        const q = at(Math.max(0, progress - j * 0.014))
        ctx.fillStyle = color + '65'
        ctx.beginPath()
        ctx.arc(q.x, q.y, (5 - j * 0.55) * size, 0, 2 * Math.PI)
        ctx.fill()
      }
      ctx.fillStyle = active ? 'white' : color
      ctx.beginPath()
      ctx.arc(p.x, p.y, 4.4 * size, 0, 2 * Math.PI)
      ctx.fill()
      ctx.restore()
      // Follow the packet ID when there's space. Short hops use the side panel.
      if (active && length > 94 && scale > 0.7) {
        const labelX = p.x + nx * 39,
          labelY = p.y + ny * 32
        const free = points.every((q) => Math.abs(q.x - labelX) > 44 || Math.abs(q.y - labelY) > 23)
        if (
          free &&
          labelX > 32 &&
          labelX < canvas.clientWidth - 32 &&
          labelY > 10 &&
          labelY < canvas.clientHeight - 10
        ) {
          const pill = new Path2D()
          pill.roundRect(labelX - 28, labelY - 10, 56, 20, 5)
          ctx.fillStyle = '#061322ef'
          ctx.fill(pill)
          stroke(pill, color + 'aa', 1)
          ctx.fillStyle = color
          ctx.font = '600 11px "Segoe UI", sans-serif'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText('分块 ' + pad(tx ? t.sendBlock : t.receiveBlock), labelX, labelY)
        }
      }
    }
    // Keep IDs centered on their chips, including when orbiting the camera.
    points.forEach((p, i) => {
      const id = t.group[i]
      const kind = role(t, id)
      if (kind === 'outside') return
      const color = tones[kind]
      const gap = Math.min(edges[i].length, edges[(i + 7) % 8].length)
      if (gap < 19 && kind === 'member') return
      ctx.save()
      ctx.translate(p.x, p.y)
      const s = Math.min(1, Math.max(0.75, scale), Math.max(0.5, gap / 38))
      ctx.scale(s, s)
      const badge = new Path2D()
      badge.roundRect(-15, -10, 30, 20, 5)
      ctx.fillStyle = kind === 'member' ? '#0b2730' : color
      ctx.fill(badge)
      stroke(badge, kind === 'member' ? color : '#071b28', 1.4)
      ctx.fillStyle = kind === 'member' ? color : '#091824'
      ctx.font = 'bold 14px Consolas,monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(pad(id), 0, 1)
      ctx.restore()
    })
  }
  return { project, draw }
}

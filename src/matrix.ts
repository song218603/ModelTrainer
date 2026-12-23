import { role, type Transfer } from './ring'
import { gpuName, nodeName, pad, layerColor, statusNames, type Sample } from './simulation'

export function createMatrix(choose: (id: number) => void) {
  const root = document.getElementById('matrix')!
  const links = document.getElementById('links')!
  const chain = document.getElementById('chain')!

  function label(value: string) {
    const span = document.createElement('span')
    span.textContent = value
    root.append(span)

    return span
  }
  label('节点')
  const cols = Array.from({ length: 8 }, (_, i) => label(String(i)))
  const rows: HTMLSpanElement[] = []
  const cells = Array.from({ length: 64 }, (_, i) => {
    if (i % 8 === 0) rows.push(label(nodeName(i)))
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.gpu = String(i)
    button.onclick = () => choose(i)
    root.append(button)
    return button
  })
  const members = Array.from({ length: 8 }, () => {
    const button = document.createElement('button')
    document.getElementById('members')!.append(button)
    return button
  })
  const edges = members.map(() => {
    const create = (name: 'path' | 'circle') =>
      document.createElementNS('http://www.w3.org/2000/svg', name)
    const route = create('path') as SVGPathElement
    const arrow = create('path')
    const packet = create('circle')
    packet.setAttribute('r', '3.5')
    links.append(route, arrow, packet)
    return { route, arrow, packet, length: 0 }
  })
  let fraction = 0
  function animate(progress: number) {
    fraction = progress

    document.getElementById('communication')!.style.setProperty('--progress', String(progress))
    for (const { route, length, packet } of edges) {
      if (!length) continue
      const p = route.getPointAtLength(progress * length)
      packet.setAttribute('cx', String(p.x))
      packet.setAttribute('cy', String(p.y))
    }
  }
  function layout() {
    const w = chain.clientWidth,
      h = chain.clientHeight
    if (!w || !h) return
    const y = members[0].offsetHeight / 2,
      hw = members[0].offsetWidth / 2
    const dx = w / 8
    for (const [i, edge] of edges.entries()) {
      const x = (i + 0.5) * dx
      const end = x + dx - hw
      edge.route.setAttribute(
        'd',
        i === 7
          ? 'M' +
              x +
              ' ' +
              y +
              ' V' +
              (h - 10) +
              ' Q' +
              x +
              ' ' +
              (h - 4) +
              ' ' +
              (x - 6) +
              ' ' +
              (h - 4) +
              ' H' +
              (dx / 2 + 6) +
              ' Q' +
              dx / 2 +
              ' ' +
              (h - 4) +
              ' ' +
              dx / 2 +
              ' ' +
              (h - 10) +
              ' V' +
              y
          : 'M' + (x + hw) + ' ' + y + ' H' + end,
      )
      edge.arrow.setAttribute(
        'd',
        i === 7
          ? 'M' + (w / 2 + 4) + ' ' + (h - 8) + ' l-7 4 7 4'
          : 'M' + (end - 7) + ' ' + (y - 4) + 'l6 4 -6 4',
      )
      edge.length = edge.route.getTotalLength()
    }
    animate(fraction)
  }
  new ResizeObserver(layout).observe(chain)
  function render(samples: Sample[], selected: number, layer: number, t?: Transfer) {
    root.classList.toggle('monitor', !t)
    cols.forEach((col, i) => col.classList.toggle('accent', i === selected % 8))
    rows.forEach((row, i) => row.classList.toggle('accent', i === Math.floor(selected / 8)))
    const roles = { self: '选中', receive: '上游', send: '下游', member: '同组', outside: '其他组' }
    for (const s of samples) {
      const b = cells[s.id]
      const r = t ? role(t, s.id) : s.id === selected ? 'self' : 'outside'
      b.className = r
      b.setAttribute('aria-pressed', String(s.id === selected))
      const value = [statusNames[s.status], s.util + '%', s.memory.toFixed(1) + ' GB', s.temp + ' °C'][
        layer
      ]
      b.title = [gpuName(s.id), nodeName(s.id), 'Local Rank ' + s.local, t ? roles[r] : value].join(
        ' · ',
      )
      b.setAttribute('aria-label', b.title)
      if (t) b.textContent = pad(s.id)
      else {
        b.style.setProperty('--metric', layerColor(s, layer))
        b.innerHTML = pad(s.id) + '<small>' + value + '</small>'
      }
    }
    if (!t) return
    members.forEach((b, i) => {
      const id = t.group[i]
      b.textContent = pad(id)
      b.title = cells[id].title
      b.setAttribute('aria-label', b.title)
      b.setAttribute('aria-pressed', String(id === selected))
      b.className = role(t, id)
      b.onclick = () => choose(id)
      const color = id === t.id ? '#f5b45b' : id === t.previous ? '#67bcff' : '#939abc'
      const { route, arrow, packet } = edges[i]
      route.setAttribute('stroke', color)
      arrow.setAttribute('stroke', color)
      packet.setAttribute('fill', color)
    })
    layout()
  }
  return { render, animate }
}

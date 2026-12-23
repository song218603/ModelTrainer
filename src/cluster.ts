import * as T from 'three'
import { makePaths } from './paths'
import { role, tones, type Transfer } from './ring'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { layerColor, nodeName, gpuName, type Sample, statusNames } from './simulation'

function texture(w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  paint(canvas.getContext('2d')!)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

function front(index: number) {
  return texture(1536, 128, (c) => {
    const metal = c.createLinearGradient(0, 0, 0, 128)
    metal.addColorStop(0, '#37475a')
    metal.addColorStop(0.16, '#223040')
    metal.addColorStop(1, '#101824')
    c.fillStyle = metal
    c.fillRect(0, 0, 1536, 128)
    for (const x of [8, 1450]) {
      c.fillStyle = '#0b121c'
      c.fillRect(x, 6, 78, 116)
      c.fillStyle = '#42556a'
      c.fillRect(x + 12, 15, 52, 98)
      c.fillStyle = '#263747'
      c.fillRect(x + 16, 21, 44, 92)
    }
    c.fillStyle = '#0a131c'
    c.fillRect(110, 9, 384, 110)
    c.fillStyle = '#60ffd2'
    c.beginPath()
    c.arc(149, 64, 10, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#eff6ff'
    c.font = '600 71px Arial'
    c.fillText(nodeName(index * 8).toUpperCase(), 182, 90)
    for (let x = 516; x < 1320; x += 164) {
      c.fillStyle = '#080f18'
      c.fillRect(x, 12, 152, 104)
      c.fillStyle = '#2b394b'
      for (let i = 0; i < 12; i++) c.fillRect(x + 7 + i * 12, 20, 4, 84)
    }
    for (let i = 0; i < 3; i++) {
      c.fillStyle = ['#41ebcf', '#38dda9', '#5cacef'][i]
      c.fillRect(1352, 26 + i * 31, 48, 10)
    }
  })
}

const position = (id: number) => {
  const n = Math.floor(id / 8)
  return new T.Vector3(
    (n % 2 ? 4.56 : -4.56) + ((id % 4) - 1.5) * 1.83,
    1.14,
    (Math.floor(n / 2) - 1.5) * 5.32 + (Math.floor((id % 8) / 4) - 0.5) * 1.74,
  )
}
const axisY = new T.Vector3(0, 1, 0)
export function makeScene(canvas: HTMLCanvasElement, onSelect: (id: number) => void) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-11, 11, 8, -8, 0.01, 200)
  const controls = new OrbitControls(camera, canvas)
  controls.minZoom = 0.56
  controls.maxZoom = 6
  controls.maxPolarAngle = Math.PI * 0.415
  controls.screenSpacePanning = false
  controls.zoomToCursor = true
  let w = 1,
    h = 1,
    angle = 0.31,
    elevation = 0.57,
    selected = 10,
    over = -1
  let data: Sample[] = [],
    dirty = true
  const anchors = Array.from({ length: 64 }, (_, i) => position(i))
  const paths = makePaths(document.getElementById('arcs') as HTMLCanvasElement, anchors, camera)
  let flow: Transfer | undefined
  let progress = 0
  const tag = document.createElement('span')
  document.getElementById('tags')!.append(tag)
  const tip = document.getElementById('tip')!
  const light = new T.DirectionalLight(0xddefff, 2.15)
  light.position.set(-6, 15, 9)
  const rim = new T.DirectionalLight(0x99caff, 1.55)
  rim.position.set(2, 6, -10)
  scene.add(new T.HemisphereLight(0xdceaff, 0x4c6276, 1.5), light, rim)

  // Combine repeated static hardware into two instanced draw calls.
  type Box = [number, number, number, number, number, number, string]
  const metal: Box[] = [],
    leds: Box[] = []
  const cube = new T.BoxGeometry()
  const basic = new T.MeshBasicMaterial()
  const matrix = new T.Matrix4()
  function batch(parts: Box[], material: T.Material) {
    const mesh = new T.InstancedMesh(cube, material, parts.length)
    parts.forEach(([x, y, z, width, height, depth, color], i) => {
      mesh.setMatrixAt(i, matrix.makeScale(width, height, depth).setPosition(x, y, z))
      mesh.setColorAt(i, new T.Color(color))
    })
    scene.add(mesh)
    return mesh
  }
  function panel(
    tex: T.Texture,
    width: number,
    depth: number,
    x: number,
    y: number,
    z: number,
    upright = false,
  ) {
    const m = new T.Mesh(
      new T.PlaneGeometry(width, depth),
      new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
    )
    m.position.set(x, y, z)
    if (!upright) m.rotation.x = -Math.PI / 2
    scene.add(m)
  }
  const shadow = texture(512, 256, (c) => {
    c.shadowBlur = 24
    c.shadowColor = '#000'
    c.fillStyle = '#01050b'
    c.fillRect(33, 32, 446, 192)
    c.fillRect(33, 32, 446, 192)
  })
  // Floor with distance fade and cross marks at major grid intersections.
  const grid: T.Vector3[] = [],
    tints: number[] = []
  function segment(x: number, z: number, xx: number, zz: number, bright: number) {
    for (const [a, b] of [
      [x, z],
      [xx, zz],
    ]) {
      grid.push(new T.Vector3(a, -0.05, b))
      tints.push(0.29, 0.48, 0.66, bright * Math.max(0, 1 - Math.hypot(a, b) / 23))
    }
  }
  for (let x = -25; x <= 25; x++)
    for (let z = -25; z <= 25; z++) {
      segment(x, z, x + 1, z, 0.12)
      segment(x, z, x, z + 1, 0.12)
      if (x % 4 === 0 && z % 4 === 0) {
        segment(x - 0.13, z, x + 0.13, z, 1.8)
        segment(x, z - 0.13, x, z + 0.13, 1.8)
      }
    }
  const g = new T.BufferGeometry().setFromPoints(grid)
  g.setAttribute('color', new T.Float32BufferAttribute(tints, 4))
  scene.add(
    new T.LineSegments(
      g,
      new T.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      }),
    ),
  )

  for (let n = 0; n < 8; n++) {
    const x = n % 2 ? 4.56 : -4.56,
      z = (Math.floor(n / 2) - 1.5) * 5.32
    panel(shadow, 9.3, 5.4, x, 0.01, z + 0.04)
    metal.push(
      [x, 0.38, z, 7.78, 0.68, 3.94, '#263343'],
      [x, 0.705, z, 7.67, 0.13, 3.89, '#46576b'],
      [x, 0.78, z, 7.5, 0.08, 3.7, '#101d29'],
    )
    panel(front(n), 7.76, 0.637, x, 0.38, z + 1.974, true)
    for (const dir of [-1, 1]) {
      metal.push(
        [x + dir * 3.83, 0.75, z, 0.115, 0.13, 3.9, '#687b91'],
        [x, 0.78, z + dir * 1.92, 7.68, 0.075, 0.085, '#62758b'],
      )
      for (let a = 0; a < 27; a++)
        metal.push([x + dir * 3.896, 0.355, z - 1.72 + 0.132 * a, 0.028, 0.38, 0.062, '#0a121d'])
      for (let a = 0; a < 4; a++)
        leds.push([x + dir * 3.83, 0.822, z + 0.15 * a - 1.63, 0.072, 0.022, 0.085, '#5bc5fa'])
    }
    // Slim network traces to the central spine.
    const sign = n % 2 ? 1 : -1
    for (let k = -1; k <= 1; k++) {
      leds.push([sign * 0.39, 0.31, z + k * 0.12, 0.64, 0.032, 0.034, '#478eca'])
    }
    metal.push([sign * 0.57, 0.33, z, 0.28, 0.23, 0.48, '#314861'])
    leds.push([sign * 0.55, 0.45, z, 0.05, 0.015, 0.33, '#60cefa'])
  }
  metal.push([0, 0.12, 0, 0.33, 0.2, 16.6, '#253b50'])
  for (const dir of [-1, 1]) leds.push([dir * 0.077, 0.23, 0, 0.029, 0.018, 16.5, '#368acf'])
  for (let i = 0; i < 4; i++) {
    const z = (i - 1.5) * 5.32
    metal.push([0, 0.26, z, 0.56, 0.35, 0.68, '#465e75'], [0, 0.44, z, 0.5, 0.04, 0.59, '#13283e'])
    for (let j = -1; j <= 1; j++) leds.push([0, 0.48, z + 0.12 * j, 0.24, 0.02, 0.041, '#71d1ff'])
  }
  const die: Box[] = [],
    accents: Box[] = []
  for (const { x, z } of anchors) {
    metal.push(
      [x, 0.84, z, 1.7, 0.11, 1.6, '#263848'],
      [x, 0.915, z, 1.56, 0.105, 1.45, '#070f19'],
      [x, 1.0, z, 1.29, 0.15, 1.26, '#485c71'],
      [x, 1.09, z, 1.23, 0.05, 1.2, '#0a1722'],
    )
    for (const sign of [-1, 1]) {
      for (let a = -4; a <= 4; a++)
        metal.push([x + 0.737 * sign, 0.98, z + 0.145 * a, 0.118, 0.073, 0.084, '#687789'])
      for (let a = -3; a <= 3; a++)
        metal.push([x + 0.148 * a, 0.985, z + 0.689 * sign, 0.091, 0.07, 0.064, '#526372'])
      for (const d of [-1, 1])
        metal.push([x + 0.77 * sign, 0.907, z + 0.73 * d, 0.061, 0.045, 0.061, '#acbcc8'])
    }
    accents.push([x, 1.12, z, 1.13, 0.04, 1.094, '#fff'])
    metal.push([x, 1.142, z, 1.06, 0.016, 1.023, '#0d1723'])
    die.push([x, 1.157, z, 0.956, 0.025, 0.916, '#fff'])
  }
  batch(metal, new T.MeshLambertMaterial())
  batch(leds, basic)
  const dies = batch(die, basic),
    borders = batch(accents, basic)
  const hit = batch(
    anchors.map((p) => [p.x, 1.1, p.z, 1.72, 0.15, 1.61, '#fff']),
    basic,
  )
  hit.visible = false
  const halo = texture(128, 128, (c) => {
    const grad = c.createRadialGradient(64, 64, 7, 64, 64, 63)
    grad.addColorStop(0, '#ffffff')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    c.fillStyle = grad
    c.fillRect(0, 0, 128, 128)
  })
  const glow = new T.InstancedMesh(
    new T.PlaneGeometry(2.8, 2.8),
    new T.MeshBasicMaterial({
      map: halo,
      transparent: true,
      blending: T.AdditiveBlending,
      opacity: 0.3,
      depthWrite: false,
    }),
    64,
  )
  anchors.forEach((p, i) =>
    glow.setMatrixAt(i, matrix.makeRotationX(-Math.PI / 2).setPosition(p.x, 1.19, p.z)),
  )
  scene.add(glow)
  // Thin die markings are shared across every accelerator.
  const detail = texture(128, 128, (c) => {
    c.strokeStyle = '#f0ffff66'
    c.lineWidth = 2
    c.strokeRect(3, 3, 122, 122)
    c.fillStyle = '#04171999'
    c.font = 'bold 34px Arial'
    c.textAlign = 'center'
    c.fillText('H100', 64, 79)
    for (let i = 0; i < 6; i++) c.fillRect(25 + i * 14, 22, 8, 4)
    c.fillRect(25, 103, 77, 2)
  })
  const print = new T.InstancedMesh(
    new T.PlaneGeometry(0.95, 0.915),
    new T.MeshBasicMaterial({ map: detail, transparent: true, depthWrite: false }),
    64,
  )
  anchors.forEach((p, i) =>
    print.setMatrixAt(i, matrix.makeRotationX(-Math.PI / 2).setPosition(p.x, 1.18, p.z)),
  )
  print.renderOrder = 2
  scene.add(print)
  function bracket(color: string) {
    const frame = new T.Group()
    const mat = new T.MeshBasicMaterial({ color })
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        for (const horiz of [true, false]) {
          const bar = new T.Mesh(cube, mat)
          bar.scale.set(horiz ? 0.49 : 0.078, 0.069, horiz ? 0.078 : 0.49)
          bar.position.set(sx * (horiz ? 0.63 : 0.84), 0, sz * (horiz ? 0.8 : 0.59))
          frame.add(bar)
        }
      }
    scene.add(frame)
    return frame
  }
  const focus = bracket('#f5ffff'),
    hover = bracket('#ade3ff')
  hover.visible = false
  const ray = new T.Raycaster()
  const pointer = new T.Vector2()
  function pick(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect()
    pointer.set(((e.clientX - rect.left) / w) * 2 - 1, 1 - ((e.clientY - rect.top) / h) * 2)
    ray.setFromCamera(pointer, camera)
    return ray.intersectObject(hit, false)[0]?.instanceId ?? -1
  }
  let down: PointerEvent | null = null
  function unhover() {
    over = -1
    hover.visible = false
    tip.hidden = true
    canvas.style.cursor = 'grab'
    dirty = true
  }
  canvas.addEventListener('pointerdown', (e) => {
    down = e
    unhover()
    canvas.style.cursor = 'grabbing'
  })
  canvas.addEventListener('pointerup', (e) => {
    if (down && e.button === 0 && Math.hypot(down.clientX - e.clientX, down.clientY - e.clientY) < 5) {
      const id = pick(e)
      if (id >= 0) onSelect(id)
    }
    down = null
    unhover()
  })
  canvas.addEventListener('pointercancel', () => {
    down = null
    unhover()
  })
  canvas.addEventListener('pointerleave', unhover)
  canvas.addEventListener('pointermove', (e) => {
    if (e.buttons || e.pointerType === 'touch') return
    const id = pick(e)
    if (id < 0) {
      if (over >= 0) unhover()
      return
    }
    over = id
    canvas.style.cursor = 'pointer'
    hover.visible = id !== selected
    hover.position.copy(anchors[id])
    hover.position.y = 1.215
    tip.hidden = false
    tip.style.left = Math.max(84, Math.min(w - 84, e.offsetX)) + 'px'
    tip.style.top = Math.max(32, e.offsetY - 15) + 'px'
    dirty = true
  })

  function resize() {
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    const compact = w < 620
    const top = compact ? 93 : h < 740 ? 102 : 123,
      bottom = compact ? 52 : 71
    const width = 17.2 * Math.cos(angle) + 20.25 * Math.sin(angle)
    const depth = (20.25 * Math.cos(angle) + 17.2 * Math.sin(angle)) * Math.sin(elevation) + 1.08
    const scale = Math.min(
      (w * (compact ? 0.95 : 0.91)) / width,
      Math.max(h - top - bottom, 120) / depth,
    )
    camera.left = -w / scale / 2
    camera.right = -camera.left
    camera.top = (h + top - bottom) / scale / 2
    camera.bottom = camera.top - h / scale
    camera.updateProjectionMatrix()
    dirty = true
  }
  let focusedNode: number | undefined
  function reset(top = false) {
    focusedNode = undefined
    angle = top ? 0 : 0.31
    elevation = top ? 1.569 : canvas.clientWidth < 620 ? 0.96 : 0.57
    controls.target.set(0, 0.59, 0)
    camera.position
      .set(0, Math.sin(elevation), Math.cos(elevation))
      .applyAxisAngle(axisY, angle)
      .multiplyScalar(55)
      .add(controls.target)
    camera.zoom = 1
    resize()
    controls.update()
    unhover()
  }
  reset()
  new ResizeObserver(() => {
    if (canvas.clientWidth && w && w < 620 !== canvas.clientWidth < 620 && elevation < 1.5) reset()
    else resize()
  }).observe(canvas)
  controls.addEventListener('change', () => {
    dirty = true
  })
  function zoom(factor: number) {
    camera.zoom = T.MathUtils.clamp(camera.zoom * factor, 0.56, 6)
    camera.updateProjectionMatrix()
    dirty = true
  }
  function frameNode(id: number) {
    const first = id - (id % 8)
    focusedNode = first / 8
    const center = anchors[first].clone().lerp(anchors[first + 7], 0.5)
    center.y = 0.78
    controls.target.copy(center)
    camera.position.set(0.15, 0.89, 0.94).normalize().multiplyScalar(55).add(center)
    camera.zoom =
      (Math.min((w * 0.84) / 8.85, ((h - (w < 620 ? 155 : 193)) * 0.86) / 6) *
        (camera.right - camera.left)) /
      w
    camera.zoom = T.MathUtils.clamp(camera.zoom, 1, 3.2)
    camera.updateProjectionMatrix()
    controls.update()
    unhover()
  }
  function draw() {
    requestAnimationFrame(draw)
    if (!dirty || !w || !h) return
    dirty = false
    renderer.render(scene, camera)
    paths.project(flow, w, h)
    paths.draw(progress)
    const p = anchors[selected].clone().project(camera)
    const x = ((p.x + 1) * w) / 2,
      y = ((1 - p.y) * h) / 2
    tag.hidden = !!flow || x < 0 || x > w || y < 0 || y > h
    tag.style.left = Math.max(34, Math.min(w - 34, x)) + 'px'
    tag.style.top = Math.max(32, y - 9 - (h / (camera.top - camera.bottom)) * camera.zoom * 0.58) + 'px'
    if (over >= 0 && data[over])
      tip.textContent = flow
        ? gpuName(over) +
          ' · ' +
          {
            self: '已选中',
            receive: '接收自此卡',
            send: '发送至此卡',
            member: '同组 GPU',
            outside: '切换通信组',
          }[role(flow, over)]
        : gpuName(over) + ' · ' + statusNames[data[over].status] + ' ' + data[over].util + '%'
  }
  draw()
  function update(samples: Sample[], id: number, kind: number, communication?: Transfer) {
    const previousFlow = flow
    const enteringTP = communication?.parallel === 'TP' && flow?.parallel !== 'TP'
    flow = communication
    if (focusedNode !== undefined && flow?.parallel !== 'TP') reset()
    if (
      flow?.parallel === 'TP' &&
      (enteringTP || (focusedNode !== undefined && focusedNode !== Math.floor(id / 8)))
    ) {
      if (canvas.clientWidth) {
        reset()
        frameNode(id)
      }
    } else if (selected !== id) {
      const p = anchors[id].clone().project(camera)
      if (Math.abs(p.x) > 0.92 || Math.abs(p.y) > 0.89) {
        const delta = anchors[id].clone().sub(controls.target)
        delta.y = 0
        controls.target.add(delta)
        camera.position.add(delta)
        controls.update()
      }
    }
    // Make room for rank badges without hiding the other chips' markings.
    if (previousFlow?.group[0] !== flow?.group[0] || previousFlow?.parallel !== flow?.parallel) {
      for (const index of previousFlow?.group ?? []) {
        const p = anchors[index]
        print.setMatrixAt(index, matrix.makeRotationX(-Math.PI / 2).setPosition(p.x, 1.18, p.z))
      }
      for (const index of flow?.group ?? []) print.setMatrixAt(index, matrix.makeScale(0, 0, 0))
      print.instanceMatrix.needsUpdate = true
    }
    data = samples
    selected = id
    tag.textContent = gpuName(id)
    focus.position.copy(anchors[id])
    focus.position.y = 1.21
    for (const s of samples) {
      const r = flow ? role(flow, s.id) : null
      const c = new T.Color(!r ? layerColor(s, kind) : r === 'outside' ? '#355065' : tones[r])
      borders.setColorAt(s.id, c)
      glow.setColorAt(s.id, c)
      dies.setColorAt(s.id, c.clone().multiplyScalar(0.66))
    }
    for (const m of [dies, borders, glow]) m.instanceColor!.needsUpdate = true
    dirty = true
  }
  function animate(fraction: number) {
    progress = fraction
    if (flow && w && h && !dirty) paths.draw(progress)
  }
  return { update, reset, zoom, animate, frameNode }
}

/** Seeded pixel landscape. All drawing is at the low resolution of the sprite. */
export function drawBase(canvas: HTMLCanvasElement) {
  const w = 768,
    h = 128
  canvas.width = w
  canvas.height = h
  const c = canvas.getContext('2d')!
  let seed = 516
  function rng() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  function box(x: number, y: number, width: number, height: number, color: string | CanvasGradient) {
    c.fillStyle = color
    c.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height))
  }
  function line(x: number, y: number, x2: number, y2: number, color: string) {
    const steps = Math.ceil(Math.max(Math.abs(x2 - x), Math.abs(y2 - y), 1))
    for (let j = 0; j <= steps; j++)
      box(x + ((x2 - x) * j) / steps, y + ((y2 - y) * j) / steps, 1, 1, color)
  }
  function glow(x: number, y: number, r: number, color: string) {
    const grad = c.createRadialGradient(x, y, 0, x, y, r)
    grad.addColorStop(0, color)
    grad.addColorStop(1, color.slice(0, 7) + '00')
    box(x - r, y - r, 2 * r, 2 * r, grad)
  }
  const sky = c.createLinearGradient(0, 0, 0, 99)
  ;['#0b193a', '#273c73', '#5964ae', '#bf7aa0', '#fe977b', '#fdb073'].forEach((v, i) =>
    sky.addColorStop(i / 5, v),
  )
  box(0, 0, w, h, sky)
  glow(555, 54, 112, '#ff977c99')
  for (let i = 0; i < 340; i++) {
    const x = rng() * w,
      y = rng() * 61
    box(x, y, 1, 1, rng() > 0.5 ? '#ceddff' : '#8d9fee')
    if (i % 33 === 0) {
      box(x - 1, y, 3, 1, '#b9ecff')
      box(x, y - 1, 1, 3, '#ddfbff')
      glow(x, y, 6, '#6fcbff6a')
    }
  }
  const sun = 552
  glow(sun, 54, 58, '#ffbd76ab')
  for (let j = -30; j <= 30; j++) {
    const dx = Math.round(Math.sqrt(918 - j * j))
    if (j > 9 && j % 5 === 0) continue
    box(sun - dx, 52 + j, 2 * dx, 1, j < 0 ? '#fff7cd' : j < 9 ? '#ffe1a0' : '#ffbb85')
  }
  for (let i = 0; i < 27; i++) {
    const x = 284 + rng() * 480,
      y = 31 + rng() * 43
    for (let n = 0; n < 12; n++)
      box(
        x + rng() * 42,
        y + rng() * 5,
        rng() * 31 + 4,
        1 + rng() * 1.5,
        n > 8 ? '#ffb2a476' : '#8e699470',
      )
  }
  for (const [x, y] of [
    [416, 13],
    [717, 11],
    [475, 38],
  ]) {
    for (let j = 0; j < 24; j++) box(x - j, y + j * 0.42, 1, 1, 'rgba(255,231,206,' + (1 - j / 24) + ')')
  }
  function mountain(y: number, top: string, shade: string, offset: number) {
    const pts = [
      80, 68, 73, 51, 63, 49, 39, 53, 59, 45, 71, 66, 72, 52, 61, 68, 41, 63, 51, 78, 53, 48, 70, 46, 62,
    ]
    let drift = 0
    for (let x = 258; x < w; x++) {
      const p = (x - 258) / 23 + offset
      const a = pts[Math.floor(p) % pts.length],
        b = pts[(Math.floor(p) + 1) % pts.length]
      drift = 0.72 * drift + 3 * (rng() - 0.5)
      const yy = y + a + (b - a) * (p % 1) + drift
      box(x, yy, 1, h, shade)
      if (b > a === x < sun) box(x, yy, 1, rng() * 4 + Math.min(9, Math.abs(a - b) / 3), top)
    }
  }
  mountain(8, '#ca8298', '#765985', 0.45)
  mountain(23, '#625688', '#3d416f', 1.45)
  // Distant city and viaduct.
  for (let x = 260; x < w; x += 4) {
    const y = 77 + rng() * 16
    box(x, y, 5, 39, '#232f57')
    box(x + 2, y - 4, 1, 4, '#36446b')
    for (let j = 1; j < 23; j += 3) if (rng() > 0.6) box(x + 1, y + j, 2, 1, '#ffbb78')
  }
  box(270, 92, 510, 36, '#152342')
  function tower(x: number, y: number, k: number) {
    box(x - 1, y, 3, 102 - y, '#0a1630')
    box(x - 3, y + 16, 7, 8, '#172a47')
    box(x, y - k, 1, k, '#081629')
    for (let j = 0; j < 5; j++) {
      const z = y + 20 + j * 10
      line(x - 4 - j, z, x - 5 - j, z + 10, '#10233b')
      line(x + 4 + j, z, x + 5 + j, z + 10, '#10233b')
      line(x - 4 - j, z, x + 5 + j, z + 10, '#101a32')
      line(x + 4 + j, z, x - 5 - j, z + 10, '#101a32')
      box(x - 6 - j, z, 12 + j * 2, 2, '#182239')
      box(x - 5 - j, z, 3, 1, '#ff9272')
    }
    box(x - 5, y + 10, 11, 2, '#0a142a')
    box(x - 2, y + 2, 4, 2, '#19253c')
    box(x, y - k, 2, 2, '#ffae69')
    glow(x + 1, y - k, 6, '#ff774b75')
    box(x, y - k, 1, 1, '#ffffc4')
  }
  tower(432, 43, 7)
  tower(460, 26, 12)
  tower(639, 32, 9)
  tower(737, 46, 14)
  function cable(x1: number, y1: number, x2: number, y2: number, sag: number) {
    for (let x = x1; x <= x2; x++) {
      const t = (x - x1) / (x2 - x1)
      box(x, y1 + (y2 - y1) * t + 4 * sag * t * (1 - t), 1, 1, '#09142b')
    }
  }
  for (let i = 0; i < 3; i++) {
    cable(280, 33 + i * 5, 432, 53 + i * 5, 32 - i * 6)
    cable(432, 53 + i * 4, 460, 37 + i * 5, 8)
    cable(639, 42 + i * 5, 737, 56 + i * 3, 22 - i * 4)
  }
  // Huge receiver at the east station, with a stepped parabolic reflector.
  const dish = (x: number, y: number, size: number) => {
    const project = (u: number, v: number) => [x + u * 0.84 + v * 0.54, y - u * 0.54 + v * 0.84]
    const [fx, fy] = project(0, -size * 0.78)
    box(x - 5, y, 10, 65, '#111d36')
    for (let j = -1; j <= 1; j++) line(x + j, y - 2, fx + j, fy, '#0e1b32')
    for (const sign of [-1, 1]) {
      const [a, b] = project(sign * size, -size * 0.37)
      line(a, b, fx, fy, '#172739')
      line(x, y + 9, a, b, '#192841')
      line(x, y + 22, x + sign * 12, y + 42, '#0b1832')
    }
    for (let j = -size; j <= size; j += 0.42) {
      const [a, b] = project(j, (-0.37 * j * j) / size)
      line(
        a,
        b,
        a + 0.54 * (1 - (j * j) / (size * size)) * 8,
        b + 0.84 * (1 - (j * j) / (size * size)) * 8,
        '#101c36',
      )
      box(a, b, 2, 2, '#344772')
    }
    const [a, b] = project(-size, -size * 0.37),
      [d, e] = project(size, -size * 0.37)
    line(a, b, d, e, '#ffa578')
    for (let j = -size; j <= size; j += 5) {
      const [a, b] = project(j, (-0.37 * j * j) / size)
      line(a, b, x + 2, y + 7, '#1c3150')
    }
    box(fx - 2, fy - 1, 5, 3, '#0c1937')
    glow(fx, fy, 7, '#ff744299')
    box(fx, fy - 1, 2, 1, '#ffcb86')
  }
  dish(696, 56, 35)
  dish(395, 76, 18)
  function dataCenter(x: number, y: number, n: number, height: number) {
    const width = 16 * n + 8
    box(x - 3, y + 3, width + 6, height + 8, '#080f20')
    box(x, y, width, height, '#253b60')
    box(x, y, width, 1, '#f29886')
    box(x + width, y + 4, 7, height, '#101e32')
    for (let i = 0; i < n; i++) {
      const left = x + 4 + i * 16
      box(left, y - 3, 12, 4, '#11233e')
      box(left, y - 3, 12, 1, '#b47a86')
      box(left, y + 2, 14, height - 3, '#101d33')
      box(left + 1, y + 6, 12, height - 9, '#071224')
      box(left + 2, y + 3, 9, 1, '#547391')
      for (let a = 8; a < height - 3; a += 4) {
        box(left + 2, y + a, 10, 2, '#163355')
        box(left + 3, y + a, 3 + rng() * 5, 1, rng() > 0.25 ? '#48ead4' : '#4693ab')
        box(left + 11, y + a, 1, 1, rng() > 0.5 ? '#c6ffff' : '#ffa566')
      }
      box(left + 2, y + height - 2, 9, 1, '#3a5a80')
    }
    for (let j = 0; j < 3; j++) box(x + width + 1, y + 8 + j * 4, 5, 2, '#384e69')
    box(x, y + height, width + 7, 2, '#102039')
  }
  dataCenter(335, 94, 6, 23)
  dataCenter(418, 83, 5, 24)
  dataCenter(604, 72, 7, 31)
  dataCenter(694, 88, 5, 31)
  dataCenter(479, 91, 6, 29)
  dataCenter(579, 98, 8, 29)
  for (let i = 0; i < 6; i++) {
    const x = [388, 474, 531, 602, 663, 725][i]
    box(x, 98 - i, 1, 28, '#09132a')
    glow(x, 98 - i, 6, '#ffad5777')
    box(x - 1, 98 - i, 3, 1, '#ffd591')
  }
  for (let i = 0; i < 7; i++) box(250, 120 + i * 2, 530, 1, i % 2 ? '#13253c' : '#060d1d')
  for (let x = 250; x < w; x += 12) box(x, 123, 2, 1, '#32daca')
  const fade = c.createLinearGradient(0, 0, 500, 0)
  fade.addColorStop(0, '#101b30')
  fade.addColorStop(0.44, '#101b30')
  fade.addColorStop(0.64, '#101b30eb')
  fade.addColorStop(1, '#101b3000')
  box(0, 0, 500, h, fade)
}

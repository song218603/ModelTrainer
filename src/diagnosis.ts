// A separate synchronous data-parallel trace. Waiting is derived from the
// last arrival at a barrier, so victims appear slow in the collective.
export function buildIncident(slow: number) {
  const ranks = Array.from({ length: 64 }, (_, i) => {
    const clock = i === slow ? 1100 : 1800
    const compute = Math.round(((394 + ((i * 7) % 13)) * 1800) / clock)
    return { clock, compute }
  })
  const last = Math.max(...ranks.map((x) => x.compute))
  return ranks.map((r) => ({ ...r, waiting: last - r.compute }))
}

export function diagnose(root: HTMLElement, complete: () => void) {
  const slow = Math.floor(Math.random() * 64)
  const ranks = buildIncident(slow)
  const transfer = 42
  const step = ranks[0].compute + ranks[0].waiting + transfer
  const healthy = Math.max(...ranks.filter((_, i) => i !== slow).map((r) => r.compute)) + transfer
  const label = (id: number) => 'GPU ' + String(id).padStart(2, '0')
  root.innerHTML = `<p>独立的 64 卡数据并行作业，单步从 ${healthy} ms 涨到 ${step} ms。每卡处理同样多的数据，所有卡同时开算。请定位拖慢同步的一张卡。</p>
 <div class="segments" id="layers"><button>同步前等待</button><button>计算耗时</button><button>核心频率</button></div>
 <div id="heat"></div><div class="row scale"><span id="lo"></span><i></i><span id="hi"></span></div>
 <div id="probe"></div><p id="verdict" aria-live="polite">格内是 GPU 编号。点选设备查看本步记录，切换图层对照。</p>
 <div class="jobButtons"><button id="isolate" disabled>换下所选卡并验证</button><button id="clue">提示</button></div>`
  const el = (id: string) => root.querySelector<HTMLElement>('#' + id)!
  const isolate = el('isolate') as HTMLButtonElement
  let selected = -1,
    done = false,
    tries = 0
  const buttons = ranks.map((r, i) => {
    const b = document.createElement('button')
    b.textContent = label(i).slice(-2)
    b.onclick = () => {
      if (done) return
      selected = i
      buttons.forEach((btn, j) => btn.setAttribute('aria-pressed', String(i === j)))
      el('probe').textContent =
        label(i) +
        '　' +
        r.clock +
        ' MHz　·　计算 ' +
        r.compute +
        ' + 等待 ' +
        r.waiting +
        ' + 传输 ' +
        transfer +
        ' ms'
      isolate.disabled = false
    }
    el('heat').append(b)
    return b
  })
  const layers = Array.from(el('layers').querySelectorAll('button'))
  function plot(k: number) {
    const values = ranks.map((r) => [r.waiting, r.compute, r.clock][k])
    const unit = k === 2 ? ' MHz' : ' ms'
    const min = Math.min(...values),
      max = Math.max(...values)
    el('lo').textContent = min + unit
    el('hi').textContent = max + unit
    layers.forEach((b, i) => b.setAttribute('aria-pressed', String(i === k)))
    buttons.forEach((b, i) => {
      b.style.backgroundColor =
        'color-mix(in srgb, #ad4825 ' + ((values[i] - min) / (max - min)) * 100 + '%, #184563)'
      b.title = label(i) + ' · ' + values[i] + unit
      b.setAttribute('aria-label', b.title)
    })
  }
  layers.forEach((b, k) => (b.onclick = () => plot(k)))
  plot(0)
  el('clue').onclick = () =>
    (el('verdict').textContent = '同步必须等最后一张卡算完。想一想，自己算得最慢的那张卡，会等很久吗？')
  isolate.onclick = () => {
    if (selected < 0 || done) return
    tries++
    const r = ranks[selected]
    if (selected !== slow) {
      el('verdict').textContent =
        '换卡后仍需 ' +
        step +
        ' ms，已还原。' +
        label(selected) +
        ' 算完后还等了 ' +
        r.waiting +
        ' ms。看看别的卡谁最晚到达同步点。'
      return
    }
    done = true
    complete()
    el('verdict').textContent =
      '排查成功 · 尝试 ' +
      tries +
      ' 次。' +
      label(slow) +
      ' 在这段模拟记录中降频，最后才算完，其他卡都在等它。换卡后单步恢复到 ' +
      healthy +
      ' ms，吞吐提升 ' +
      ((step / healthy - 1) * 100).toFixed(1) +
      '%。上方保留故障现场。'
    el('clue').hidden = true
    isolate.textContent = '再来一局'
    isolate.onclick = () => diagnose(root, complete)
  }
}

import { within } from '../shared/dom.ts'
import { percent as pct } from '../shared/format.ts'
import {
  defaults,
  modes,
  initialState,
  sigmoid,
  train,
  type Mode,
  type Observation,
} from './alignment.ts'

const f = (n: number) => n.toFixed(4)

const lossNames = ['全词交叉熵', '回答交叉熵', '偏好损失', 'PPO 策略损失']
type Metric = 'loss' | 'afterP' | 'grad' | 'kl' | 'reward' | 'valueLoss'
const labels: Record<Metric, string> = {
  loss: 'Loss',
  afterP: '更新后 P(4)',
  grad: '回答梯度',
  kl: 'KL 散度',
  reward: '平均奖励',
  valueLoss: '价值损失',
}
export function monitor(host: HTMLElement) {
  let mode: Mode = '预训练',
    state = initialState(),
    rows: Observation[] = [],
    timer = 0,
    metric: Metric = 'loss',
    origin = '从零初始化'
  const h = { ...defaults }
  let selected = -1

  const el = within(host)
  function pause() {
    clearInterval(timer)
    timer = 0
    if (el('playRun')) el('playRun').textContent = rows.length >= 200 ? '本轮结束' : '连续运行'
  }
  function restart(carry = false) {
    pause()
    origin = carry ? '接续参数 w = ' + f(state.w) : '从零初始化'
    state = initialState(carry ? state : undefined)
    selected = -1
    rows = []
    metric = 'loss'
    render()
  }
  function step() {
    if (rows.length >= 200) return
    const { next, row } = train(mode, state, h)
    state = next
    rows.push(row)
    selected = -1
    show()
    if (rows.length === 200) pause()
  }
  function render() {
    const pref = mode === 'DPO' || mode === 'RLHF',
      ppo = mode === 'RLHF'
    const index = modes.indexOf(mode)
    const pair = '2+2　' + (h.preferA ? '4 优于 5' : '5 优于 4')
    const data = [
      '8 条二位置样本。第一个位置有 6 次是「2+2」，2 次是「2+3」。答案有 5 次是 4，3 次是 5。两个位置都监督。',
      '示范「2+2 → 4」。提示词作为输入，它的标签被遮住，只有回答 4 计算损失。',
      '同一问题「2+2」有两条回答。比较当前策略和冻结参考策略对这对答案的对数概率差。',
      '先用偏好拟合一个标量奖励模型，再让策略采样 32 次。每轮由奖励、参考策略和价值基线共同指导更新。',
    ][index]
    host.innerHTML = `<div class="qMonitor"><div class="qPanel"><h2>训练方式</h2><div class="qSwitch">${modes.map((m) => '<button data-train="' + m + '" aria-pressed="' + (mode === m) + '">' + m + '</button>').join('')}</div>
  <p>${data}</p><div class="qExample">${index === 0 ? '输入位置 → 回答位置' : index === 1 ? '[忽略提示标签] → 4' : '偏好标注　' + pair}</div>
  <div class="qForm"><label>学习率 η<select id="learnRate">${[0.05, 0.2, 0.5, 1, 4].map((n) => '<option ' + (n === h.lr ? 'selected' : '') + '>' + n + '</option>').join('')}</select></label>
  ${pref ? '<label>偏好数据<select id="preferred"><option value="a">4 优于 5</option><option value="b" ' + (h.preferA ? '' : 'selected') + '>5 优于 4（错误标注）</option></select></label>' : ''}
  ${pref ? '<label>' + (ppo ? 'KL 惩罚系数' : '偏好强度 β') + '<select id="strength">' + [0.05, 0.15, 0.5, 1, 2].map((n) => '<option ' + (n === (ppo ? h.kl : h.beta) ? 'selected' : '') + '>' + n + '</option>').join('') + '</select></label>' : ''}</div>
  <div class="qButtons"><button class="qAction" id="playRun">连续运行</button><button id="oneStep">走一步</button><button id="clearRun">重置</button></div>
  <small>${origin} · 最多 200 轮。切换训练方式会沿用当前参数，重开曲线并冻结新的参考副本。改偏好或系数会从零重来，学习率可中途改。</small>
  <p class="qNote">这里实际运行双参数教学模型。P(4) 表示输出 4 的概率，只取决于一个共享权重，无法理解问题内容。分卡或换芯片不会改变这里的损失。</p></div>
  <div class="qPanel"><div class="qBetween"><h2>${lossNames[index]}</h2><button id="exportRun">导出 CSV ↓</button></div>
  <div class="qNumbers" id="runStats"></div><div class="qBetween"><select id="metricPick" aria-label="曲线指标">${(['loss', 'afterP', 'grad', ...(pref ? ['kl'] : []), ...(ppo ? ['reward', 'valueLoss'] : [])] as Metric[]).map((k) => '<option value="' + k + '">' + labels[k] + '</option>').join('')}</select><span id="stepCount"></span></div>
  <div id="qGraph"></div><input type="range" id="inspectPoint" min="1" max="1" value="1" aria-label="回看步骤"><small>暂停后拖动滑块或点击曲线，查看每轮的实际数字。</small>
  <div id="derivation"></div></div></div>`
    host.querySelectorAll<HTMLButtonElement>('[data-train]').forEach(
      (b) =>
        (b.onclick = () => {
          if (mode === b.dataset.train) return
          mode = b.dataset.train as Mode
          restart(true)
        }),
    )
    const val = (id: string) => (el(id) as HTMLSelectElement).value
    el('learnRate').onchange = () => {
      h.lr = +val('learnRate')
      show()
    }
    if (pref) {
      el('preferred').onchange = () => {
        h.preferA = val('preferred') === 'a'
        restart()
      }
      el('strength').onchange = () => {
        if (ppo) h.kl = +val('strength')
        else h.beta = +val('strength')
        restart()
      }
    }
    el('metricPick').onchange = () => {
      metric = val('metricPick') as Metric
      show()
    }
    el('clearRun').onclick = () => restart()
    el('oneStep').onclick = () => {
      pause()
      step()
    }
    el('playRun').onclick = () => {
      if (timer) return pause()
      if (rows.length >= 200) return
      timer = window.setInterval(step, 180)
      el('playRun').textContent = '暂停'
      step()
    }
    el('inspectPoint').oninput = () => {
      pause()
      selected = +val('inspectPoint') - 1
      show()
    }
    el('qGraph').onclick = (e) => {
      if (!rows.length) return
      pause()
      const rect = el('qGraph').getBoundingClientRect()
      selected = Math.max(
        0,
        Math.min(
          rows.length - 1,
          Math.round(((((e.clientX - rect.left) / rect.width) * 650 - 72) / 550) * (rows.length - 1)),
        ),
      )
      show()
    }
    el('exportRun').onclick = () => {
      if (!rows.length) return
      const data = [
        ['mode', 'preferA', 'beta', 'klPenalty', ...Object.keys(rows[0])].join(','),
        ...rows.map((r) => [mode, h.preferA, h.beta, h.kl, ...Object.values(r)].join(',')),
      ].join('\n')
      const link = document.createElement('a')
      link.download = 'ModelTrainer-' + mode + '-toy.csv'
      link.href = URL.createObjectURL(new Blob([data], { type: 'text/csv' }))
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    }
    show()
  }
  function show() {
    const pos = selected < 0 ? rows.length - 1 : selected
    const r = rows[pos] ?? train(mode, state, h).row
    const ppo = mode === 'RLHF'
    const slider = el('inspectPoint') as HTMLInputElement
    slider.max = String(Math.max(1, rows.length))
    slider.value = String(pos + 1)
    slider.disabled = !rows.length
    for (const id of ['playRun', 'oneStep']) (el(id) as HTMLButtonElement).disabled = rows.length >= 200
    ;(el('exportRun') as HTMLButtonElement).disabled = !rows.length
    el('stepCount').textContent = 'Step ' + (pos + 1) + ' / ' + rows.length
    const stats = [
      ['Loss', rows.length ? f(r.loss) : '—'],
      ['P(4)', pct(rows.length ? r.afterP : r.p)],
      ppo ? ['奖励', rows.length ? f(r.reward) : '—'] : ['回答梯度', rows.length ? f(r.grad) : '—'],
      ['学习率', r.lr],
    ]
    el('runStats').innerHTML = stats
      .map(([k, v]) => '<div><small>' + k + '</small><b>' + v + '</b></div>')
      .join('')
    const ys = rows.map((a) => a[metric])
    const max = ys.length ? Math.max(...ys) : 1,
      min = ys.length ? Math.min(...ys) : 0
    const pad = Math.max(0.0001, (max - min) * 0.1)
    const x = (i: number) => 72 + (550 * i) / Math.max(1, ys.length - 1)
    const y = (v: number) => 18 + (160 * (max + pad - v)) / (max - min + 2 * pad)
    const line = ys.map((v, i) => x(i) + ',' + y(v)).join(' ')
    const grid = [0, 0.25, 0.5, 0.75, 1]
      .map(
        (i) =>
          '<path d="M72 ' +
          (18 + i * 160) +
          'h550" stroke="#2a4055"/><text x="62" y="' +
          (23 + i * 160) +
          '" text-anchor="end">' +
          f(max + pad - i * (max - min + 2 * pad)) +
          '</text>',
      )
      .join('')
    el('qGraph').innerHTML =
      `<svg viewBox="0 0 650 210" role="img" aria-label="${labels[metric]} 变化曲线"><g fill="#98aec6" font-size="14">${grid}<text x="72" y="202">1</text><text x="622" y="202" text-anchor="end">Step ${ys.length}</text></g>${pos < 0 ? '<text x="340" y="105" text-anchor="middle" fill="#b2c5dc">点击「走一步」记录第一个数据点</text>' : '<polyline fill="none" stroke="#55e6bb" stroke-width="3" points="' + line + '"/><path stroke="#ffbb78" stroke-dasharray="4" d="M' + x(pos) + ' 18V178"/><circle cx="' + x(pos) + '" cy="' + y(ys[pos]) + '" r="5" fill="#ffbe73"/>'}</svg>`
    const common = 'w = ' + f(r.w) + '　p = sigmoid(w) = ' + f(r.p)
    const formula = [
      '两处交叉熵求平均。提示位置预测率 ' +
        f(r.q) +
        '，目标 0.75。答案目标 0.625。回答梯度 = (p − 0.625) / 2 = ' +
        f(r.grad) +
        '，前缀梯度 ' +
        f(r.contextGrad) +
        '。',
      '只对回答求 −ln p，得到 ' + f(r.loss) + '。回答梯度 p − 1 = ' + f(r.grad) + '，提示位置梯度为 0。',
      'Δ = log(π优 / π劣) − log(π参考优 / π参考劣) = ' +
        f(r.delta) +
        '。损失 −ln σ(βΔ) = ' +
        f(r.loss) +
        '。冻结的参考策略 P(4) = ' +
        pct(sigmoid(r.ref)) +
        '。',
      '① 偏好对拟合 24 步，奖励差 R(4) − R(5) = ' +
        f(r.margin) +
        '。② 本轮 32 次采样中有 ' +
        r.count +
        ' 个 4。③ 奖励减去采样 KL 惩罚与基线 V = ' +
        f(r.value) +
        ' 得优势 A。④ 同一批做 4 轮 PPO，最小化 −mean[min(ρA, clip(ρ, 0.8, 1.2)A)]。ρ 是新旧采样概率比。最后一轮 ' +
        r.clipped +
        ' 个样本被截断。另用回报更新 V。图中 KL 为采样前策略对冻结参考的精确散度。',
    ][modes.indexOf(mode)]
    el('derivation').innerHTML =
      '<h3>' +
      (pos < 0
        ? '首轮预演 · 尚未写入'
        : '第 ' + r.n + ' 轮 · ' + labels[metric] + ' = ' + f(r[metric])) +
      '</h3><code>' +
      common +
      '</code><p>' +
      formula +
      '</p><code>' +
      (ppo ? '4 次策略更新后 w = ' : 'w − η × 梯度 = ') +
      f(r.after) +
      '　→　P(4) ' +
      pct(r.afterP) +
      '</code><p>' +
      (ppo
        ? '策略损失和梯度取第 4 次更新前。请结合奖励与 KL 判断，策略损失不必单调下降。'
        : '损失按更新前计算。跨训练方式时，损失定义不同，请分别比较。') +
      '</p>'
  }
  render()
  return pause
}

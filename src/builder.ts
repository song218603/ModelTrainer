import { drawBase } from './base-art'
import { simulate, type Strategy } from './training'
import { miniStep, counts } from './lesson'
import bookHtml from './handbook.html?raw'
const $ = (id: string) => document.getElementById(id)!
const text = (id: string, value: string) => ($(id).textContent = value)
const button = (id: string) => $(id) as HTMLButtonElement
const stages = ['装入显卡', '选择模型', '分配数据', '训练一步']
const key = 'mt-workshop-1'
const start = () => ({
  stage: 0,
  slots: 0,
  connected: false,
  model: '' as '' | '1B' | '7B' | '70B',
  micro: 0,
  phase: 0,
  lr: 1,
  done: false,
})
function read() {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null')
    if (
      v &&
      Number.isInteger(v.slots) &&
      v.slots >= 0 &&
      v.slots <= 255 &&
      [0, 1, 2, 3].includes(v.stage) &&
      ['', '1B', '7B', '70B'].includes(v.model) &&
      [0, 1, 2, 4, 8].includes(v.micro) &&
      [0, 1, 2, 3, 4].includes(v.phase) &&
      [0.1, 1, 16].includes(v.lr) &&
      typeof v.done === 'boolean' &&
      typeof v.connected === 'boolean'
    )
      return v as ReturnType<typeof start>
  } catch {}
  return start()
}
export function startBuilder(openLab: (config?: Strategy) => void) {
  drawBase($('buildArt') as HTMLCanvasElement)
  const book = $('book') as HTMLDialogElement
  $('readBook').onclick = () => {
    const reader = $('reader') as HTMLIFrameElement
    if (!reader.srcdoc) {
      reader.onload = () => {
        const doc = reader.contentDocument
        doc?.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach(
          (a) =>
            (a.onclick = (event) => {
              event.preventDefault()
              doc.getElementById(a.getAttribute('href')!.slice(1))?.scrollIntoView()
            }),
        )
      }
      reader.srcdoc = bookHtml
    }
    book.showModal()
  }
  $('shutBook').onclick = () => book.close()
  let s = read()
  const choices = $('choices'),
    preview = $('preview')
  function update() {
    try {
      localStorage.setItem(key, JSON.stringify(s))
      text('savedBuild', '进度已保存')
    } catch {
      text('savedBuild', '仅本次有效')
    }
    if (s.done) $('builder').dataset.complete = 'true'
    const filled = s.slots.toString(2).split('1').length - 1
    const c: Strategy = {
      model: s.model || '7B',
      gpus: 8,
      seq: 2048,
      global: 32,
      tp: 1,
      pp: 1,
      micro: s.micro || 1,
      recompute: false,
    }
    const r = simulate(c)
    const step = s.stage
    const complete = step === 3 && s.phase === 4
    const allowed =
      step === 0
        ? s.connected
        : step === 1
          ? !!s.model && r.error === null && !r.oom
          : step === 2
            ? s.micro > 0 && r.error === null
            : true
    const next = button('advance')
    next.disabled = !allowed
    button('backBuild').disabled = !step
    next.textContent =
      step < 3
        ? '下一步 · ' + stages[step + 1] + ' →'
        : ['执行前向计算', '计算本地梯度', '同步 8 张卡', '更新参数', '进入第 2 关 · 16 卡 →'][s.phase]
    text(
      'stepName',
      complete
        ? miniStep(0, s.lr).after > miniStep(0, s.lr).before
          ? '再试一次'
          : '首步完成！'
        : '0' + (step + 1) + '　' + stages[step],
    )
    $('road').innerHTML = stages
      .map(
        (name, i) =>
          '<div class="' +
          (step === i ? 'current' : step > i ? 'passed' : '') +
          '"><b>' +
          (step > i ? '✓' : i + 1) +
          '</b>' +
          name +
          '</div>',
      )
      .join('')
    function display(title: string, stat: string, left: string, right: string, tip: string, issue = '') {
      text('previewTitle', title)
      text('benchStat', stat)
      choices.innerHTML = left
      preview.innerHTML = right
      text('buildTip', tip)
      text('issue', issue)
      $('issue').hidden = !issue
    }
    function options(key: string, vals: (string | number)[], current: string | number) {
      return (
        '<div class="buildOptions">' +
        vals
          .map(
            (v) =>
              '<button data-' +
              key +
              '="' +
              v +
              '" aria-pressed="' +
              (v === current) +
              '">' +
              v +
              '</button>',
          )
          .join('') +
        '</div>'
      )
    }
    function bind(attr: string, action: (value: string) => void) {
      document.querySelectorAll<HTMLButtonElement>('#builder [data-' + attr + ']').forEach(
        (b) =>
          (b.onclick = () => {
            action(b.dataset[attr]!)
            s.phase = 0
            update()
            document
              .querySelector<HTMLButtonElement>('#builder [data-' + attr + '="' + b.dataset[attr] + '"]')
              ?.focus({ preventScroll: true })
          }),
      )
    }
    const slots = Array.from({ length: 8 }, (_, i) => i)
    if (step === 0) {
      display(
        '01 号服务器',
        filled + ' / 8 张 GPU',
        '<h3>先装满一台服务器</h3><p>GPU 负责大部分训练计算。一台服务器有 8 个卡槽，每张卡有 80 GB 显存，存放模型和计算时的中间结果。</p><button id="install" ' +
          (filled === 8 ? 'disabled' : '') +
          '>＋ 装入一张 H100</button><button id="fillSlots" ' +
          (filled === 8 ? 'disabled' : '') +
          '>一次装满剩余卡槽</button><button id="wire" ' +
          (filled !== 8 || s.connected ? 'disabled' : '') +
          '>' +
          (s.connected ? '✓ 机内互联已就绪' : '连接机内高速网络') +
          '</button>',
        '<div class="rack ' +
          (s.connected ? 'connected' : '') +
          '"><div class="rackHead"><i></i> NODE 01 <span>H100　/　80 GB</span></div><div class="sockets">' +
          slots
            .map((i) => {
              const on = !!(s.slots & (1 << i))
              return (
                '<button data-slot="' +
                i +
                '" aria-label="卡槽 ' +
                i +
                (on ? ' 卸下' : ' 装入') +
                '" aria-pressed="' +
                on +
                '"><small>0' +
                i +
                '</small><b>' +
                (on ? 'GPU' : '+') +
                '</b></button>'
              )
            })
            .join('') +
          '</div><div class="rail">NVLink　·　' +
          (s.connected ? '已连通' : '待连接') +
          '</div></div><p>点击卡槽可装入或卸下。合计 ' +
          filled * 80 +
          ' GB，每张卡仍有自己的 80 GB 上限。</p>',
        s.connected
          ? '现在 8 张卡可以互相传数据。下一步选模型，看看它们各自要存多少东西。'
          : filled < 8
            ? '硬件从 0 开始。点「装入一张 H100」，或直接点空卡槽。8 张卡就构成这次练习的一个节点。'
            : '卡已经插好了。用「连接机内高速网络」完成连通检查。这一步简化了机器内部的互联配置。',
      )
      bind('slot', (v) => {
        s.slots ^= 1 << +v
        s.connected = false
      })
      $('install').onclick = () => {
        s.slots |= s.slots + 1
        update()
      }
      $('fillSlots').onclick = () => {
        s.slots = 255
        update()
      }
      $('wire').onclick = () => {
        s.connected = true
        update()
      }
    } else if (step === 1) {
      const mem = r.error === null ? r.memory : 0
      display(
        '显存预检',
        s.model ? '每卡 ' + mem.toFixed(1) + ' GB' : '等待选型',
        '<h3>选一个能放下的模型</h3><p>B 代表十亿个参数。参数是模型在学习中调整的数字。第一关每张卡各放一份完整模型，用不同数据一起训练。</p>' +
          options('model', ['1B', '7B', '70B'], s.model) +
          '<p>初次建议选 7B。也可以先选 70B，看看预检为什么会拦住它。</p>',
        !s.model
          ? '<p>选择模型后，将逐项估算每张卡的显存。这里采用混合精度，优化器状态由 8 张卡分摊。</p>'
          : r.error === null
            ? (
                [
                  ['参数与梯度', r.weights],
                  ['优化器与主权重', r.optimizer],
                  ['中间结果', r.activation],
                  ['运行时预留', r.reserved],
                ] as [string, number][]
              )
                .map(
                  ([k, n]) =>
                    '<div class="breakdown"><div class="row">' +
                    k +
                    '<span>' +
                    n.toFixed(1) +
                    ' GB</span></div><div class="meter"><div style="width:' +
                    Math.min((n / 80) * 100, 100) +
                    '%"></div></div></div>',
                )
                .join('') +
              '<p>每条以 80 GB 为满格。按微批 ' +
              c.micro +
              ' 预估，下一步会重新计算。</p>'
            : '请先返回数据设置。',
        '8 份模型同时读不同样本，算完后同步梯度。这叫数据并行，简称 DP。这里 DP = 8。',
        s.model && mem > 80
          ? '显存超出 ' + (mem - 80).toFixed(1) + ' GB。第一关不切模型，先换一个较小的模型。'
          : '',
      )
      bind('model', (v) => {
        s.model = v as typeof s.model
      })
    } else if (step === 2) {
      display(
        '数据去向',
        '32 条 × 2,048 token',
        '<h3>一次交给每张卡多少条？</h3><p>一段文字切成的基本单位叫 token。我们每步处理 32 条序列，每条 2,048 个 token。8 张卡平分，每张拿 4 条。</p><h4>微批大小 · 每卡一次处理的序列数</h4>' +
          options('micro', [1, 2, 4, 8], s.micro) +
          '<p>点 2 试试。分几次算完都可以，处理完这 32 条才更新一次参数。</p>',
        '<div class="batches">' +
          slots
            .map(
              (i) =>
                '<div><b>GPU 0' +
                i +
                '</b><div>' +
                Array.from(
                  { length: 4 },
                  (_, j) =>
                    '<span style="--gap:' +
                    (j && s.micro && j % s.micro === 0 ? 10 : 1) +
                    'px">' +
                    (i * 4 + j + 1) +
                    '</span>',
                ).join('') +
                '</div></div>',
            )
            .join('') +
          '</div><p>格内是样本编号。' +
          (s.micro && r.error === null
            ? '每卡 ' + r.m + ' 个微批 · 每卡约 ' + r.memory.toFixed(1) + ' GB'
            : '每行是同一张卡拿到的数据。') +
          '</p>',
        '全局批次等于所有卡合计处理的序列数。本步读取 65,536 个 token。保留相同的总量，改变微批就能比较显存。',
        s.micro && r.error ? '一张卡只有 4 条，凑不出 8 条的完整微批。换一个能整除 4 的数。' : '',
      )
      bind('micro', (v) => (s.micro = +v))
    } else if (r.error === null) {
      const ex = miniStep(0, s.lr)
      const fmt = (v: number) => v.toFixed(3)
      const notes = [
        '先算预测。参数 w 从 0 开始，模型只在「茶」和「水」之间选一个。',
        '实际有 24 条的答案是茶，8 条是水。模型给茶的概率是 50%。下一步看每张卡想把参数往哪个方向调。',
        '每卡梯度等于预测概率减去本卡茶的比例。各卡数据一样多，所以可以直接对 8 个梯度求平均。',
        '每张卡拿到相同的平均梯度。学习率决定沿梯度反方向走多远。先试 1，再试 16 比较结果。',
        ex.after > ex.before
          ? '损失变大了。更新方向虽然正确，一次走得太远也会变差。把学习率调小再试。'
          : '损失下降了！8 张卡各自用同一个梯度更新，所以参数仍然一致。这里只看了一个批次。',
      ]
      const p = s.phase
      display(
        '八卡同步实验',
        '步骤 ' + p + ' / 4',
        '<h3>' +
          [
            '读取样本',
            '预测与损失',
            '计算梯度',
            '同步后更新',
            ex.after < ex.before ? '更新成功' : '学习率过大',
          ][p] +
          '</h3><p>用一个参数演示「我喜欢喝 ___」。下面真算这个小例子，和 ' +
          s.model +
          ' 的资源估算分开。</p>' +
          (p >= 3 ? '<h4>学习率</h4>' + options('lr', [0.1, 1, 16], s.lr) : '') +
          '<p>' +
          notes[p] +
          '</p>' +
          (complete ? '<button id="transfer">用这套八卡配置自由试跑 ↗</button>' : ''),
        '<div class="replicas">' +
          slots
            .map(
              (i) =>
                '<div><small>GPU 0' +
                i +
                '</small><b>' +
                (p < 2
                  ? counts[i] + ' 茶 ' + (4 - counts[i]) + ' 水'
                  : p === 2
                    ? fmt(ex.local[i])
                    : p === 3
                      ? fmt(ex.gradient)
                      : 'w ' + fmt(ex.updated)) +
                '</b></div>',
            )
            .join('') +
          '</div><p>' +
          [
            '每卡 4 个答案。全体一共 32 个。',
            '前向 · 茶 50%　水 50%　平均损失 ' + fmt(ex.before),
            '反向 · 格内是各卡的本地梯度。',
            '同步 · 8 张卡的平均梯度为 ' + fmt(ex.gradient),
            '参数更新 · 0 − ' + s.lr + ' × (' + fmt(ex.gradient) + ') = ' + fmt(ex.updated),
          ][p] +
          '</p>' +
          (complete
            ? '<div class="resultLine">平均损失　' + fmt(ex.before) + ' → ' + fmt(ex.after) + '</div>'
            : '') +
          '<p>' +
          s.model +
          ' 方案估算 · 每步 ' +
          (r.time / 1000).toFixed(2) +
          ' 秒 · 每卡 ' +
          r.memory.toFixed(1) +
          ' GB</p>',
        '损失是预测偏差的一种度量，越小表示越符合这批样本。梯度描述参数变化时损失怎么变。这里用二分类交叉熵和最简单的梯度下降。',
      )
      document.querySelectorAll<HTMLButtonElement>('[data-lr]').forEach(
        (b) =>
          (b.onclick = () => {
            s.lr = Number(b.dataset.lr)
            s.phase = 3
            update()
          }),
      )
      if (complete) {
        $('transfer').onclick = () => openLab(c)
        if (ex.after >= ex.before) {
          next.textContent = '请调低学习率'
          next.disabled = true
        }
      }
    }
    next.onclick = () => {
      if (complete) return openLab()
      if (step === 3) {
        s.phase++
        if (s.phase === 4 && miniStep(0, s.lr).after < miniStep(0, s.lr).before) s.done = true
      } else s.stage++
      update()
      if (step !== s.stage && window.innerWidth < 981) $('road').scrollIntoView()
    }
  }
  $('backBuild').onclick = () => {
    s.stage--
    s.phase = 0
    s.micro = s.micro === 8 ? 0 : s.micro
    update()
  }
  $('newBuild').onclick = () => {
    if (confirm('清空本关配置并从空机房重新开始？通关记录会保留。')) {
      s = { ...start(), done: s.done }
      update()
    }
  }
  update()
}

import { $ } from '../shared/dom.ts'
import { pad } from '../shared/format.ts'
import { gpuName } from './simulation.ts'
import { type Transfer, reductionExample, blockMiB, stepCount } from './ring.ts'

export function createFlow(jump: (i: number) => void) {
  const steps = Array.from({ length: stepCount }, (_, i) => {
    const b = document.createElement('button')
    b.textContent = String(i + 1)
    b.title = (i < 7 ? 'Reduce-Scatter' : 'All-Gather') + ' · 第 ' + (i + 1) + ' 步'
    b.setAttribute('aria-label', b.title)
    b.onclick = () => jump(i)
    $('steps').append(b)
    return b
  })

  return (t: Transfer, dp: boolean) => {
    $('dp').setAttribute('aria-pressed', String(dp))
    $('tp').setAttribute('aria-pressed', String(!dp))
    $('summary').textContent = dp
      ? '同一列的 GPU 各自处理一部分样本，再同步同一参数分片的梯度。'
      : '同一行的 GPU 分担一层的计算，这里对行并行线性层的部分输出求和。'
    $('fabric').textContent = dp ? '跨节点 · InfiniBand' : '节点内 · NVLink'
    $('phase').textContent = t.reducing ? '归约分散 · 逐元素相加' : '全收集 · 保存归约结果'
    $('block').textContent = '分块 ' + pad(t.receiveBlock)
    document
      .querySelectorAll('.phases span')
      .forEach((el, i) => el.classList.toggle('active', i === (t.reducing ? 0 : 1)))
    $('stepLabel').textContent = '第 ' + (t.step + 1) + ' / ' + stepCount + ' 步'
    steps.forEach((b, i) => {
      b.classList.toggle('done', i < t.step)
      b.setAttribute('aria-current', i === t.step ? 'step' : 'false')
    })
    $('rx').textContent = gpuName(t.previous)
    $('tx').textContent = gpuName(t.next)
    $('rxBlock').textContent = '分块 ' + pad(t.receiveBlock) + ' · ' + blockMiB + ' MiB'
    $('txBlock').textContent = '分块 ' + pad(t.sendBlock) + ' · ' + blockMiB + ' MiB'

    const ex = reductionExample(t)
    const number = (label: string, n: number) =>
      '<div><b>' + n + '</b><small>' + label + '</small></div>'
    $('math').innerHTML =
      number('从 ' + pad(t.previous) + ' 收到', ex.incoming) +
      (t.reducing ? '<i>+</i>' + number('本地值', ex.local) + '<i>=</i>' : '<i>→</i>') +
      number(t.reducing ? (t.step === 6 ? '完整和' : '部分和') : '写入本地', ex.result)
    $('action').textContent = t.reducing
      ? t.step === 6
        ? '8 张卡的贡献已全部相加。下一步开始分发结果。'
        : '本步结束后已累加 ' +
          (t.step + 2) +
          ' 张卡的值。下一步把 ' +
          ex.result +
          ' 发给 ' +
          gpuName(t.next) +
          '。'
      : t.step === 13
        ? '本步结束后，组内每张卡都持有完整的 8 个分块。'
        : '分块已完成求和，直接保存并在下一步转发。'
    $('follow').querySelector('span')!.textContent =
      t.step === 13 ? '本轮结束 · 从头演示' : '跟随分块 ' + pad(t.sendBlock) + ' 到 ' + gpuName(t.next)

    $('legend').innerHTML =
      '<span class="self">选中</span><span class="receive">上游</span><span class="send">下游</span><span class="member">同组</span>'
  }
}

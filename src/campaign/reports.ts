import { $ } from '../shared/dom.ts'
import { bars, memoryBars } from '../shared/breakdown.ts'
import { num } from '../shared/format.ts'
import { sec, short } from './format.ts'
import type { Strategy, simulate } from '../training/estimate.ts'

type Report = { index: number; c: Strategy; result: ReturnType<typeof simulate> }
export function mountReports(
  panel: (title: string, html: string) => void,
  dialog: HTMLDialogElement,
  read: () => Report,
  baseline: () => ReturnType<typeof simulate>,
  openRing: () => void,
  openBook: () => void,
) {
  function explain() {
    const { c, result } = read()
    panel(
      '一个训练步怎么分到各张卡？',
      `<h3>1. 计算数据副本数</h3><p>${num(c.gpus)} 张卡 ÷ ${c.tp} 路张量并行 ÷ ${c.pp} 段流水线 = ${num(result.dp)} 个副本。</p>
<h3>2. 计算每个副本的微批数</h3><p>${num(c.global)} 条序列 ÷ ${num(result.dp)} 个副本 ÷ 每微批 ${c.micro} 条 = ${num(result.m)} 个微批。数量必须是正整数。</p>
<h3>3. 对照时间线</h3><p>每一行是一个流水线阶段。每个微批先从上到下完成前向，再从下到上传回梯度。所有副本总共完成 ${num(result.tokens)} 个 token 后才更新一次参数。</p>`,
    )
  }
  $('explain').onclick = $('chartHelp').onclick = explain
  function details(kind: string) {
    const { result: r } = read()
    if (r.error !== null) return explain()
    if (kind === 'memory') {
      panel(
        '单卡峰值显存',
        '<p>按混合精度和 ZeRO-1 估算。按十进制 GB 计，单卡上限 80 GB。</p>' +
          memoryBars(r, r.memory, '保留的激活') +
          '<p>流水线同一时刻保留的微批越多，激活占用越大。重计算会减少这部分开销。</p>',
      )
      return
    }
    if (r.oom) return details('memory')
    const b = baseline()
    panel(
      '单步耗时分解',
      bars(
        [
          ['计算（含重计算）', r.math],
          ['TP 通信', r.collective * 2 * r.m],
          ['流水线等待', r.wait],
          ['DP 同步尾部', r.dpTail],
        ],
        r.time,
        'ms',
      ) +
        '<p>吞吐 = ' +
        num(r.tokens) +
        ' tokens ÷ ' +
        sec(r.time) +
        ' ≈ ' +
        short(r.speed) +
        ' tok/s。按稳定步重复，100 步合计 ' +
        sec(r.time * 100) +
        '。</p><p>当前方案训练 10 亿 token 约需 ' +
        r.gpuHours.toFixed(1) +
        ' GPU 小时。' +
        (b.error !== null
          ? '初始批次无法拆分。'
          : b.oom
            ? '初始方案显存不足。'
            : '初始方案约需 ' + b.gpuHours.toFixed(1) + ' GPU 小时。') +
        '</p><p>空闲率为每段等待时间占流水线总时间的比例，含段间传输，排除最后的 DP 同步。减少等待也可能增加通信，最终看单步总时长。</p>',
    )
  }
  $('cost').onclick = () => details('time')
  document
    .querySelectorAll<HTMLButtonElement>('[data-detail]')
    .forEach((b) => (b.onclick = () => details(b.dataset.detail!)))
  $('hint').onclick = () =>
    panel(
      '下一次试验怎么做？',
      '<p>' +
        $('advice').textContent +
        '</p><h3>检查一个变量</h3><p>' +
        [
          '先接通训练网络，然后将微批大小调到 2。每个副本一次处理 2 条，16 个副本正好处理 32 条。',
          '可以把微批从 4 改成 2。也可以保留微批大小，在高级设置中开启重计算。比较两种方式的耗时。',
          '固定 TP 为 8，尝试 PP 为 1。减少流水线空闲会让每张卡多存一些层。',
          '先从 TP 为 8 改为 4。若继续减到 1，算一算需要同步多少个副本。',
          '把 GPU 数量翻倍，先记录微批大小为 2 的结果。再把微批改成 1，观察每个副本处理的微批数以及空闲率的变化。',
          '基线为节省显存开启了重计算。扩容后检查显存余量，再尝试关闭重计算，比较不同微批的耗时。',
          '固定模型和全局批次，多次扩容。什么时候 GPU 小时开始大幅增加？',
        ][read().index] +
        '</p>',
    )
  $('modelDetails').onclick = () => assumptions()
  function assumptions() {
    panel(
      '估算依据与边界',
      '<p>本模拟器按一条代表性流水线的事件依赖计算耗时。各数据副本同速，张量组在节点内，层按平均负载切分。未模拟实际网络竞争、收敛或硬件差异。长训预设一次节点掉线，保存、换机、恢复均使用固定时长。</p><h3>计算与通信假设</h3><p>稠密模型每 token 约 6N FLOPs，激活重计算额外加 2N。假设每卡有效算力 360 TFLOP/s，微批为 1 时取 88%。节点内、节点间带宽分别取 350、40 GB/s，TP、DP 分别保留 45%、35% 的未隐藏通信时间。</p><p>这些系数用于学习，不是 H100 实测。100 步试跑复用稳定步结果。</p><p><a href="https://arxiv.org/pdf/2104.04473" target="_blank" rel="noopener">参考 Megatron-LM 论文 §2.2 ↗</a></p>',
    )
  }
  function guide() {
    panel(
      '第一次接手训练集群',
      '<h3>01　先记录基线</h3><p>一次参数更新就是一步。点击「试跑 100 步」记下当前方案。目标是在同样的数据量下减少等待时间，提升每秒处理的 token 数。</p><h3>02　调整配置后观察</h3><p>修改参数即可预估结果，试跑后才记入实验记录。点左侧参数名查看含义。点时间线里的色块，可以追踪一个微批经过了哪些 GPU。</p><h3>03　值一次夜班</h3><p>点「排查慢卡」对照 64 张卡的计算时间和等待时间。试跑结束后点「长训演练」，定好检查点间隔。作业中断时，按日志判断故障原因，决定如何恢复。</p><h3>04　从万卡深入到单卡</h3><p>「通信实验」用独立的 64 卡小集群演示收发和求和。设备状态与列表展示合成负载，与这里的任务分开计时。</p><button class="manualLink" id="ringJump">进入 64 卡通信实验 →</button><button class="manualLink" id="method">查看模拟假设 →</button>',
    )
    const book = document.createElement('button')
    book.className = 'manualLink'
    book.textContent = '零基础说明书 · 从第一张卡开始 →'
    book.onclick = () => {
      dialog.close()
      openBook()
    }
    $('manualBody').prepend(book)
    $('method').onclick = assumptions
    $('ringJump').onclick = () => {
      dialog.close()
      openRing()
    }
  }

  return guide
}

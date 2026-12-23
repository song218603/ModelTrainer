import { type dual, detail, phases, type Job } from './dualpipe.ts'
import { btn, metric, options, n3 } from './controls.ts'

const jobLabel = (j: Job) => j.kind + (j.dir ? '←' : '→') + j.id
type ViewOptions = {
  p: number
  m: number
  overlap: boolean
  at: number
  follow: number
  playing: boolean
}
export function pipeView(
  plan: ReturnType<typeof dual>,
  baseline: ReturnType<typeof dual>,
  { p, m, overlap, at, follow, playing }: ViewOptions,
) {
  const slot = plan.events[at],
    end = plan.events.length - 1
  const width = Math.max(820, plan.span * 12)
  const timeline = plan.lanes
    .map(
      (lane, i) =>
        '<div class="dsLane"><b>P' +
        i +
        '</b><div style="width:' +
        width +
        'px">' +
        lane
          .map((s) => {
            const active = follow < 0 || s.jobs.some((j) => j.id + (j.dir * m) / 2 === follow)
            return (
              '<button data-ds="slot-' +
              plan.events.indexOf(s) +
              '" title="P' +
              i +
              ' · ' +
              s.jobs.map(jobLabel).join(' + ') +
              '" style="left:' +
              (100 * s.start) / plan.span +
              '%;width:' +
              (100 * (s.end - s.start)) / plan.span +
              '%;opacity:' +
              (active ? 1 : 0.25) +
              '" aria-pressed="' +
              (s === slot) +
              '">' +
              s.jobs
                .map(
                  (j) => '<i class="ds' + j.kind + '">' + (j.kind === 'W' ? 'W' : jobLabel(j)) + '</i>',
                )
                .join('') +
              '</button>'
            )
          })
          .join('') +
        '<em style="left:' +
        (100 * slot.start) / plan.span +
        '%"></em></div></div>',
    )
    .join('')
  const focus = slot.jobs
    .map((j) => {
      const dir = j.dir ? -1 : 1,
        forward = j.kind === 'F',
        step = forward ? dir : -dir
      const prev = slot.rank - step,
        next = slot.rank + step
      const before = prev < 0 || prev >= p ? (forward ? '输入样本' : '末端损失') : 'P' + prev
      const after = next < 0 || next >= p ? (forward ? '计算损失' : '到达输入端') : 'P' + next
      const label = (j.dir ? '反向注入' : '正向注入') + '的微批 ' + j.id
      return (
        '<div class="dsJob"><b>' +
        jobLabel(j) +
        '　' +
        label +
        '</b><p>' +
        (j.kind === 'W'
          ? '从先进先出的队列取出这份微批的权重梯度任务，不再发送输入梯度。'
          : before +
            ' → P' +
            slot.rank +
            ' → ' +
            after +
            '。' +
            (forward
              ? '传递前向激活。'
              : j.kind === 'X'
                ? '先算输入梯度并传回，权重梯度入队。'
                : '回传输入梯度并计算权重梯度。')) +
        '</p>' +
        btn('follow-' + (j.id + (j.dir * m) / 2), '追踪这份微批', follow === j.id + (j.dir * m) / 2) +
        '</div>'
      )
    })
    .join('')
  return `<div class="dsPanel"><div class="dsRow dsSpread"><div class="dsRow">${options('dsPP', '流水线段数', [2, 4, 8, 16], p)}${options(
    'dsMB',
    '总微批',
    [...new Set([p * 2, p * 2 + 4, p * 3, p * 4])].sort((a, b) => a - b),
    m,
  )}${btn('overlap', overlap ? '计算通信重叠 · 开' : '计算通信重叠 · 关', overlap)}</div><div class="dsRow">${btn('firstPair', '定位配对任务')}${btn('unfollow', '显示全部', follow < 0)}</div></div>
 <div class="dsStats">${metric('每端注入', m / 2 + ' 批')}${metric('总时长 · 示意单位', plan.span)}${metric('空闲占比', (plan.idle * 100).toFixed(2) + '%')}${metric('相对串行配对', n3(baseline.span / plan.span) + '×')}</div>
 <p>从 P0 和 P${p - 1} 同时送入样本。箭头标记微批的前向方向，梯度沿反方向返回。点击色块看细节，左右滚动查看全程。</p>
 <div class="dsScroll" id="dsTimeline"><div style="width:${width + 46}px">${timeline}</div></div>
 <div class="dsRow dsLegend"><i class="dsF">F 前向</i><i class="dsB">B 完整反向</i><i class="dsX">X 输入梯度</i><i class="dsW">W 权重梯度</i>灰色空隙为等待 · 上下叠放为配对</div>
 <div class="dsRow">${btn('rewind', '回到开头')}${btn('back', '上一步')}${btn('play', playing ? '暂停' : '播放', playing)}${btn('next', '下一步')}<input type="range" id="dsCursor" min="0" max="${end}" value="${at}" aria-label="调度事件"><small>事件 ${at + 1} / ${end}</small></div></div>
 <div class="dsGrid"><div class="dsPanel"><h2>P${slot.rank}　阶段 ${slot.part + 1} / 8 · ${phases[slot.part]}</h2><p>时间 ${slot.start} – ${slot.end}　·　按开始时间排序，同一时间的事件可以并行。</p>${focus}</div>
 <div class="dsPanel"><h2>这段时间里 GPU 在做什么？</h2><div class="dsUnits"><b>时刻</b><b>计算</b><b>通信</b>${detail(
   slot,
   overlap,
 )
   .map(
     ([a, z], i) =>
       '<span>' +
       (slot.start + i) +
       '</span><span class="' +
       (a ? 'dsMath' : '') +
       '">' +
       (a || '—') +
       '</span><span class="' +
       (z ? 'dsNet' : '') +
       '">' +
       (z || '—') +
       '</span>',
   )
   .join(
     '',
   )}</div><p>同一行表示同时执行。为便于观察，每项设为 1 单位。B 的分发与合并都沿反向传递梯度。未单独计入段间传输延迟。</p></div></div>
 <details class="dsPanel"><summary>排程规则与模拟边界</summary><p>按公开 DualPipe 实现的八段顺序构造每个 PP rank 的队列，两端各处理一半微批。后半的阶段交换两个方向的角色。每个 rank 承担两套反向排列的模型分段，会增加参数存储。微批数为偶数且至少为段数的两倍。</p><p>每项必须等本地前一任务结束、邻段交付激活或梯度。等待区间计为空闲。成对的 F 和 B 用一个完成时刻，打开重叠后把 10 个单位压为 6 个。关闭重叠仍沿用双向调度，配对改为先 F 后 B。这里演示一种资源安排，未复刻 CUDA 内核、实际通信隐藏率或实测吞吐。改变微批总数也改变工作量。</p></details>`
}

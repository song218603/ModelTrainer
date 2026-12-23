import { $, setText } from '../shared/dom.ts'
import { num } from '../shared/format.ts'
import type { Strategy, simulate } from '../training/estimate.ts'
import { missions, modelNames, gpuCounts, batches, lengths, sandbox } from './missions.ts'

const glossary = {
  gpus: [
    '集群规模',
    '一台服务器最多放 8 张 GPU。卡数翻倍时，如果 TP 和 PP 不变，能同时训练的数据副本也会翻倍。',
  ],
  micro: [
    '微批大小',
    '一次前向或反向中，一个副本处理多少条序列。固定全局批次后，微批越小，每步能拆出的微批越多，更容易填满流水线，但小矩阵运算可能更慢。',
  ],
  tp: [
    '张量并行 TP',
    '将同一层的矩阵切到几张 GPU 上计算。这里限定 TP 不超过 8，优先在一台服务器内完成。切得更细，每卡的参数更少，但要反复交换部分结果。',
  ],
  pp: [
    '流水线并行 PP',
    '沿模型深度切分，前一段把激活值发往后一段。每段只存一部分层，但刚开始和快结束时，总有一部分 GPU 在等。',
  ],
  recompute: [
    '激活重计算',
    '反向传播需要前向时的中间结果。开启后只保留少量激活，反向前再算一遍，能省显存，也会增加计算。',
  ],
  model: [
    '稠密模型',
    '1B、7B、70B、405B 是不同参数规模的教学模型。参数越多，训练计算量和显存需求通常越大。',
  ],
  global: [
    '全局批次',
    '每更新一次参数，所有副本合计处理的序列数。它会改变优化过程，所以挑战中固定这一项。',
  ],
  seq: ['序列长度', '训练样本的 token 数。固定长度时，每步 token 数等于全局批次乘以序列长度。'],
}

export function buildFields(
  index: number,
  c: Strategy,
  panel: (title: string, html: string) => void,
  change: (key: keyof Strategy, value: number | string | boolean) => void,
  toggleNetwork: () => void,
) {
  function field(key: keyof Strategy, choices: (string | number | boolean)[], advanced = false) {
    const host = document.createElement('div')
    host.className = 'option'
    const label = document.createElement('button')
    label.className = 'param'
    label.textContent = glossary[key][0]
    label.title = '解释这个参数'
    label.onclick = () => panel(glossary[key][0], '<p>' + glossary[key][1] + '</p>')
    host.append(label)
    const format = (v: string | number | boolean) =>
      typeof v === 'boolean' ? (v ? '开启' : '关闭') : typeof v === 'number' ? num(v) : v

    const controls = document.createElement('div')
    controls.id = 'cfg-' + key
    if (choices.length <= 4 && choices.length > 1) {
      controls.className = 'segments'
      choices.forEach((v) => {
        const b = document.createElement('button')
        b.textContent = format(v)
        b.dataset.value = String(v)
        b.onclick = () => change(key, v)
        controls.append(b)
      })
    } else {
      const select = document.createElement('select')
      select.setAttribute('aria-label', glossary[key][0])
      choices.forEach((v) => select.add(new Option(format(v), String(v))))
      select.disabled = choices.length === 1
      select.onchange = () => change(key, choices[select.selectedIndex])
      controls.append(select)
    }
    host.append(controls)
    $(advanced ? 'advanced' : 'fields').append(host)
  }

  $('fields').replaceChildren()
  $('advanced').replaceChildren()
  const count = missions[index].start.gpus
  field('gpus', index === sandbox ? gpuCounts : index < 4 ? [count] : [count, count * 2])
  if (index === 0) {
    const toggle = document.createElement('button')
    toggle.id = 'linkNodes'

    toggle.onclick = toggleNetwork
    $('fields').append(toggle)
  }
  field('micro', index === 2 || index === 3 ? [2] : [1, 2, 4, 8])
  field('tp', index === 0 || index === 2 ? [c.tp] : [1, 2, 4, 8])
  field('pp', index === 0 || index === 3 ? [1] : [1, 2, 4, 8])
  field('recompute', [false, true], true)
  if (index === sandbox) {
    field('model', modelNames, true)
    field('global', batches, true)
    field('seq', lengths, true)
  }
}

export function fields(c: Strategy, result: ReturnType<typeof simulate>) {
  for (const key of Object.keys(c) as (keyof Strategy)[]) {
    const group = $('cfg-' + key)
    if (!group) continue
    const select = group.querySelector('select')
    if (select) select.value = String(c[key])
    group
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === String(c[key]))))
  }
  $('more').setAttribute('aria-expanded', String(!$('advanced').hidden))
  $('more').firstChild!.textContent =
    ($('advanced').hidden ? '高级设置' : '收起设置') + (c.recompute ? ' · 已重计算 ' : ' ')
  setText('modelTitle', 'Dense ' + c.model + '  ·  H100 80 GB')
  setText('modelInfo', '全局批次 ' + num(c.global) + '   /   序列长度 ' + num(c.seq))
  setText('dpValue', num(result.dp))
  setText('mValue', num(result.m))
}

import { pad } from '../shared/format.ts'
import type { Placement, Batch } from './moe.ts'
import { btn, eName, n3, options } from './controls.ts'

type ViewOptions = { t: number; group: number; round: number; gamma: number; max: number }
export function routingView(b: Batch, pl: Placement, { t, group, round, gamma, max }: ViewOptions) {
  const r = b.routes[t]
  const g = r.groups.find((o) => o.node === group)!
  const chosen = new Set(r.picks.map((p) => p.id))
  const sum = r.picks.reduce((a, p) => a + p.raw, 0)
  const hot = b.hits.indexOf(max)
  return `<div class="dsGrid"><div class="dsPanel"><h2>① 计算亲和分数，选出候选节点</h2>
    <p>门控把 7,168 维向量投影成 256 个 logit。对每个做 sigmoid，再加平衡偏置。按每组最高两分之和排序，保留 ${b.limit} 个组。点组号查看全部 32 名专家。</p>
    <div class="dsGroups">${r.groups.map((o, i) => '<button class="' + (i < b.limit ? 'kept' : '') + '" data-ds="group-' + o.node + '" aria-pressed="' + (group === o.node) + '">N' + o.node + '<b>' + n3(o.score) + '</b><small>' + (i < b.limit ? '候选' : '排除') + '</small></button>').join('')}</div>
    <div class="dsRow dsSpread"><h3>N${group} 的组分　${n3(r.scores[g.ids[0]].adjusted)} + ${n3(r.scores[g.ids[1]].adjusted)}</h3>${btn('bestGroup', '最高分组')}</div>
    <div class="dsScore"><div><b>专家</b><b>logit</b><b>原分</b><b>偏置</b><b>选路分</b><b>任务</b></div>${g.ids
      .map((id) => {
        const v = r.scores[id]
        return (
          '<div class="' +
          (chosen.has(id) ? 'selected' : '') +
          '"><span>' +
          eName(id) +
          '</span><span>' +
          n3(v.logit) +
          '</span><span>' +
          n3(v.raw) +
          '</span><span>' +
          n3(b.bias[id]) +
          '</span><span>' +
          n3(v.adjusted) +
          '</span><span>' +
          b.hits[id] +
          '</span></div>'
        )
      })
      .join('')}</div>
    <h3>偏置更新 · 第 ${round} 轮</h3><div class="dsRow">${options('dsGamma', '步长', [0.001, 0.005, 0.02, 0.1], gamma)}${btn('adjust-1', '更新一轮')}${btn('adjust-5', '更新五轮')}${btn('clearBias', '归零')}</div>
    <p>平均 4 份，当前最忙 ${eName(hot)} 接到 ${max} 份。每轮向下调整过载专家的偏置，向上调整欠载专家，再路由同一批数据。步长过大可能震荡。</p></div>
    <div class="dsPanel"><h2>② 在候选组中取前 8</h2><p>只有入选用加偏置的分数。最终权重 = 2.5 × 原分 ÷ ${n3(sum)}。点击一行反查所在 GPU。</p>
    <div class="dsPick"><b>专家</b><b>GPU</b><b>原分</b><b>权重</b><b>贡献</b></div>
    ${r.picks.map((p) => '<button class="dsPick" data-ds="find-' + p.id + '"><b>' + eName(p.id) + '</b><span>G' + pad(pl.gpu[p.id]) + '</span><span>' + n3(p.raw) + '</span><span>' + n3(p.weight) + '</span><span>' + n3(p.value * p.weight) + '</span></button>').join('')}
    <h3>③ 加上共享专家</h3><p>取输出向量中的一个模拟分量。每行贡献为专家输出乘权重，8 个权重之和为 2.5。</p><code>${n3(r.output - r.shared)} + (${n3(r.shared)}) = ${n3(r.output)}</code><p>这里是 MoE 分支，未加外层残差。数值显示保留三位小数。</p>
    ${btn('traffic', '跟随这 8 条路径 →')}</div></div>`
}

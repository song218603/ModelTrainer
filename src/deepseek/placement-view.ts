import { pad, num } from '../shared/format.ts'
import { nodes, nodeOf, series, tokens, type Placement, type Batch, type Layout } from './moe.ts'
import { btn, eName, n3, metric, tName } from './controls.ts'

const layouts: Record<Layout, string> = { block: '连续放置', stripe: '轮流放置', balance: '按负载放置' }

type ViewOptions = {
  t: number
  gpu: number
  expert: number
  layout: Layout
  manual: boolean
  peak: number
}
export function placementView(
  b: Batch,
  pl: Placement,
  { t, gpu, expert, layout, manual, peak }: ViewOptions,
) {
  const r = b.routes[t],
    max = Math.max(...b.hits)
  const marked = new Set(r.picks.map((p) => p.id))
  const map = nodes
    .map(
      (n) =>
        '<div class="dsNode"><small>N' +
        n +
        '</small>' +
        nodes
          .map((k) => {
            const g = n * 8 + k
            return (
              '<button class="dsGPU ' +
              (r.source === g ? 'source' : '') +
              '" data-ds="gpu-' +
              g +
              '" aria-pressed="' +
              (g === gpu) +
              '"><span>G' +
              pad(g) +
              '<b>' +
              pl.load[g] +
              '</b></span><div>' +
              pl.cards[g]
                .map(
                  (e) =>
                    '<i data-ds="expert-' +
                    e +
                    '" title="E' +
                    e +
                    ' · ' +
                    b.hits[e] +
                    ' 份" class="' +
                    (marked.has(e) ? 'active' : '') +
                    '" style="--heat:' +
                    (0.06 + (b.hits[e] / max) * 0.65) +
                    '">' +
                    String(e).padStart(3, '0') +
                    '</i>',
                )
                .join('') +
              '</div></button>'
            )
          })
          .join('') +
        '</div>',
    )
    .join('')
  const best = pl.load.indexOf(peak)
  const active = tokens.filter((i) => b.routes[i].picks.some((p) => p.id === expert))
  return `<div class="dsGrid"><div class="dsPanel"><div class="dsRow dsSpread"><h2>8 台 × 8 卡 · EP64</h2><div class="dsRow">${Object.entries(
    layouts,
  )
    .map(([k, v]) => btn('lay-' + k, v, !manual && k === layout))
    .join('')}</div></div>
    <p>点小格选专家。绿色为当前 token 入选，橙色越深，整批负载越高。卡号旁的数字是本卡总任务数。</p><div class="dsScroll"><div class="dsMap">${map}</div></div></div>
    <div class="dsPanel"><div class="dsRow dsSpread"><h2>GPU ${pad(gpu)} · N${nodeOf(gpu)}</h2>${btn('gpu-' + best, '定位最忙卡')}</div>
    <div class="dsStats">${metric('本卡任务', pl.load[gpu])}${metric('每卡均值', 16)}${metric('峰均比', n3(peak / 16) + '×')}</div>
    ${pl.cards[gpu].map((e) => '<button class="dsHit" data-ds="expert-' + e + '" aria-pressed="' + (e === expert) + '">' + eName(e) + '<span><i style="width:' + (100 * b.hits[e]) / max + '%"></i></span>' + b.hits[e] + ' 份</button>').join('')}
    <div class="dsRow dsSwap"><label>${eName(expert)} 换到<select id="dsSwap" aria-label="同节点内互换专家">${series(
      32,
    )
      .map((i) => 32 * nodeOf(gpu) + i)
      .filter((id) => pl.gpu[id] !== gpu)
      .map(
        (id) =>
          '<option value="' +
          id +
          '">G' +
          pad(pl.gpu[id]) +
          ' · ' +
          eName(id) +
          ' (' +
          b.hits[id] +
          ' 份)</option>',
      )
      .join('')}</select></label>${btn('swap', '互换')}</div>
    <small>${manual ? '手动布局已固定。选择放置方案可取消手动调整。' : '在节点内互换两个专家。括号内是对方的任务数。'}</small>
    <h3>${eName(expert)} 接收的 token</h3><div class="dsRow dsTiny">${active.map((i) => btn('token-' + i, 'T' + i, t === i)).join('') || '本批没有入选'}</div>
    <h3>${tName(t)} → 8 个专家</h3><div class="dsRow dsTiny">${r.picks.map((p) => btn('expert-' + p.id, eName(p.id) + ' · G' + pad(pl.gpu[p.id]), expert === p.id)).join('')}</div>
    <p>共享专家另行处理每一个 token。4 个路由专家的三组矩阵共有 ${num(4 * 3 * 7168 * 2048)} 个参数。</p>
    <details><summary>三种放置怎样比较？</summary><p>手动调整仅在本层的模拟布局中生效，切换层时重置。连续放置让相邻 4 个专家同卡。轮流放置按编号余数分卡。按负载放置将本批热门专家优先放到任务最少且仍有空位的 GPU。这是已知需求的对照实验，未计迁移开销。</p></details></div></div>`
}

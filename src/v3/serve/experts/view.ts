import { experts, series, nodeOf } from '../../../deepseek/moe.ts'
import { num } from '../../../shared/format.ts'
import { button, select } from '../../setup-view.ts'
import { options } from '../batch/scheduler.ts'
import { expertGB, payload, type Cluster, type Pool } from '../cluster.ts'
import { capacity, primary, spares } from './placement.ts'
import { skew, windows, type Comparison, type Frame } from './simulation.ts'
import { choices, editable, goals, hints, lessons, type Session } from './settings.ts'
import type { Focus } from './workspace.ts'

const id = (e: number) => (e === 256 ? '共享' : 'E' + e)
const bytes = (n: number) =>
  n >= 1e9
    ? (n / 1e9).toFixed(2) + ' GB'
    : n >= 1e6
      ? (n / 1e6).toFixed(1) + ' MB'
      : (n / 1e3).toFixed(1) + ' KB'
const ms = (n: number) => n.toFixed(1) + ' ms'
const delta = (n: number, b: number) => ((n / b - 1) * 100).toFixed(1) + '%'
const metric = (label: string, v: string) => `<div><small>${label}</small><b>${v}</b></div>`
const routes = ['副本轮询', '负载优先', '拓扑优先']
const schedule = ['固定不变', '每窗更新', '每 2 窗', '每 3 窗']
function controls(c: Cluster, u: Session, r: Comparison, x: Focus) {
  const { lesson: l, a } = u,
    p = r.run.p
  const field = (key: keyof typeof choices, label: string, names?: string[]) =>
    editable(l, key)
      ? select(
          'sv-e-' + key,
          label,
          key === 'copies' ? choices.copies.filter((n) => n <= capacity(c, p)) : choices[key],
          a[key],
          names,
        )
      : ''
  const goal = goals(u, r)
  return `<section class="dsPanel btSetup exSetup">
 <div class="dsRow">${lessons.map(([name], i) => button('sv-elevel:' + i, (u.wins[i - 1] ? '✓ ' : '') + name, i === l)).join('')}</div>
 <p>${lessons[l][1]}</p>
 <div class="dsRow">
 ${
   field('stage', '观察阶段', ['Prefill', 'Decode']) +
   field('layer', 'MoE 层') +
   (l
     ? ''
     : select('sv-e-users', '请求数', options.users, a.plan.users) +
       select('sv-e-mix', '请求类型', options.mix, a.plan.mix, ['混合', '短问答', '长文集中'])) +
   field('heat', '热点流量', ['自然路由', '40%', '90%']) +
   field('drift', '热点变化', ['持续', '第 4 窗转移']) +
   field('copies', '全池冗余槽') +
   field('refresh', '部署调整', schedule) +
   field('routing', '副本路由', routes)
 }
 ${l ? button('sv-echeck', '验收方案', true) + button('sv-ehint', '提示') : ''}
 </div>
 <small>${l ? '独立关卡 · 352 卡参考集群' : '沿用当前推理部署'}　·　${a.stage ? 'Decode' : 'Prefill'} EP${p.ep}　·　L${a.layer}　·　${a.plan.users} 条请求　·　${a.heat ? a.heat + '% 热点流量' + (a.drift ? '，第 4 窗转移' : '') : '原始分布'}　·　${a.copies} 个副本　·　${schedule[a.refresh]}　·　${routes[a.routing]}</small>
 ${!capacity(c, p) ? '<p class="vWarn">当前池没有多余显存容纳完整副本，请调整部署。</p>' : ''}
 ${l ? `<div class="pdGoals">${goal.map(([name, ok]) => `<span class="${ok ? 'hit' : ''}">${ok ? '✓' : '○'} ${name}</span>`).join('')}${u.checked ? (goal.every((g) => g[1]) ? '<strong>✓ 挑战完成</strong>' : '<b class="vWarn">尚未达标</b>') : ''}</div>` : ''}
 ${x.hint ? '<p class="vWarn">' + hints[l] + '</p>' : ''}
 </section>`
}
function trend(u: Session, { base, run }: Comparison, playing: boolean) {
  const frames = run.frames,
    s = u.step,
    f = frames[s],
    v = run.metrics
  const max = Math.max(...frames.map(skew), ...base.frames.map(skew))
  return `<section class="dsPanel exTrend">
 <div class="vLine"><h2>热点回放　·　第 ${s + 1} / ${windows} 窗</h2><div class="dsRow">${button('sv-eback', '上一窗', false, !s) + button('sv-step', '下一窗', false, s === windows - 1) + button('sv-play', playing ? '暂停' : s === windows - 1 ? '重播' : '自动播放') + button('sv-ehot', '定位最忙 GPU')}</div></div>
 <div class="exWindows">${frames.map((t, i) => `<button data-v="sv-ewindow:${i}" class="${i === s ? 'current' : ''}"><small>窗 ${i + 1}${t.update.moved.length ? ' ↻' : ''}</small><b>${skew(t).toFixed(2)}×</b><i style="width:${(100 * skew(base.frames[i])) / max}%"></i><i style="width:${(100 * skew(t)) / max}%"></i></button>`).join('')}</div>
 <small>GPU 峰均比　<span class="exGold">上条 · 无副本</span>　<span class="exMint">下条 · 当前方案</span>　↻ 表示更换副本。峰均比 = 最忙 GPU 的调用量 ÷ 全池平均调用量。</small>
 <div class="btMetrics">${metric('本窗 · token', num(f.tokens)) + metric('本窗 · 最忙 / 平均', num(Math.max(...f.load)) + ' / ' + num(Math.round((f.tokens * 9) / run.p.ep))) + metric('整场 · 有效 token/s', num(Math.round(v.rate))) + metric('整场 · P95 总延迟', ms(v.end))}</div>
 <p>${u.a.heat ? '当前热点 E' + f.topic + '–E' + (f.topic + 3) + '。' : '未注入额外热点。'}${u.a.drift && u.a.heat && s === 3 ? '流量刚刚切换，控制器此时只能看到上一窗的统计。' : ''}本窗 ${num(f.tokens * 8)} 次路由专家调用，另有 ${num(f.tokens)} 次共享专家调用。每个 token 的 8 个逻辑专家不随副本策略变化。</p>
 </section>`
}
function heatmap(p: Pool, f: Frame, x: Focus) {
  const mean = (f.tokens * 9) / p.ep,
    peak = Math.max(...f.load)
  return `<section class="dsPanel"><div class="vLine"><h2>GPU 负载　·　${p.ep} 卡</h2><small>池内编号 G0 = 全局 GPU ${p.offset}</small></div>
 <p>每行一台 8 卡节点。点卡查看专家，描边标出 ${id(x.expert)} 的所有位置。</p>
 <div class="exWall" style="--row:${nodeOf(x.gpu)}">${series(p.ep / 8)
   .map(
     (n) =>
       `<div class="exRow"><small>N${n}</small>${series(8)
         .map((i) => {
           const g = n * 8 + i,
             t = f.load[g],
             ratio = t / mean,
             selected = x.gpu === g
           const color = ratio > 2 ? '255,108,100' : ratio > 1.25 ? '255,178,80' : '70,211,185'
           return `<button data-v="sv-egpu:${g}" class="${f.map.hosts[x.expert].includes(g) ? 'hosting' : ''} ${selected ? 'picked' : ''}" style="background:rgba(${color},${t ? 0.13 + 0.58 * Math.sqrt(t / peak) : 0.025})" title="G${g} · ${t} 次 · 均值的 ${ratio.toFixed(2)} 倍"><small>G${g}</small><b>${num(t)}</b></button>`
         })
         .join('')}</div>`,
   )
   .join('')}</div>
 <small>调用量相对均值　<span class="exMint">≤ 1.25×</span>　<span class="exGold">1.25–2×</span>　<span class="exRed">超过 2×</span>　灰色为空闲</small>
 <h3>G${x.gpu}　·　${num(f.load[x.gpu])} 次　·　${(f.load[x.gpu] / mean).toFixed(2)}×</h3>
 <div class="exChips">${
   [
     ...experts.filter((e) => f.map.hosts[e].includes(x.gpu)),
     ...(!p.direct || x.gpu >= 288 ? [256] : []),
   ]
     .map((e) => {
       const label =
         id(e) +
         (e < 256 && primary(p, e) !== x.gpu ? ' 副本' : '') +
         ' · ' +
         num(f.cards[x.gpu].get(e) ?? 0)
       return e === 256
         ? '<small>' + label + '</small>'
         : button('sv-eexpert:' + e, label, e === x.expert)
     })
     .join('') || '<small>空闲冗余槽</small>'
 }</div>
 </section>`
}
function detail(c: Cluster, p: Pool, u: Session, f: Frame, x: Focus, previous?: Frame) {
  const e = x.expert,
    hosts = f.map.hosts[e],
    a = u.a
  const top = experts
    .slice()
    .sort((i, j) => f.hits[j] - f.hits[i])
    .slice(0, 6)
  const ranks = spares(p).filter((g) => g !== primary(p, e))
  return `<section class="dsPanel">
 <div class="vLine"><h2>热门专家　·　Top 6</h2>${select('sv-e-expert', '查看任意专家', experts, e, experts.map(id))}</div>
 <div class="exBars">${top.map((k) => `<button data-v="sv-eexpert:${k}" class="${e === k ? 'current' : ''}"><b>E${k}</b><span><i style="width:${(100 * f.hits[k]) / f.hits[top[0]]}%"></i></span><b>${num(f.hits[k])}</b><small>${f.map.hosts[k].length} 份</small></button>`).join('')}</div>
 <h3>E${e} 接收 ${num(f.hits[e])} 个 token，分给 ${hosts.length} 张卡</h3>
 <div class="exChips">${hosts.map((g, i) => button('sv-ehost:' + g, (i ? '副' : '主') + ' G' + g + ' · ' + num(f.cards[g].get(e) ?? 0), x.gpu === g)).join('')}</div>
 ${f.cards[x.gpu].get(e) ? `<button class="hgJump" data-kernel="V3 · L${a.layer} · G${x.gpu} · E${e} 升维" data-m="${f.cards[x.gpu].get(e)}" data-k="7168" data-n="2048">把本窗 ${num(f.cards[x.gpu].get(e)!)} 个 token 合批，在 H100 上追踪升维 →</button>` : ''}
 <small>主卡与副本使用同一组权重，每次调用只执行一次。共享专家单独计数。</small>
 ${
   !u.lesson && a.copies
     ? `<div class="dsRow">${
         select(
           'sv-e-target',
           '固定 1 个冗余槽',
           ranks,
           x.target,
           ranks.map((g) => 'G' + g),
         ) +
         button('sv-epin', '放入 E' + e) +
         (a.pin >= 0 ? button('sv-efree', '解除 E' + a.pin + ' → G' + a.target) : '')
       }</div>`
     : ''
 }
 <h3>部署变动　·　${f.update.moved.length} 个槽位</h3>
 <p>${!a.copies ? '无冗余槽。' : !u.step ? '起始按历史热点 E0–E3 预置，冷启动不计费。' : f.update.moved.length ? '依据上一窗调用量调整，搬运 ' + bytes(f.update.bytes) + '，摊销 ' + ms(f.update.cost) + '。' : '本窗沿用原部署，无迁移。'}全池冗余权重 ${bytes(f.map.copies.length * expertGB * c.bytes * 1e9)}。</p>
 <div class="exChanges">${f.update.moved.map(({ id, rank }) => `<small>G${rank}　${previous?.map.copies.some((v) => v.rank === rank) ? 'E' + previous.map.copies.find((v) => v.rank === rank)!.id : '空'} → E${id}</small>`).join('')}</div>
 </section>`
}
function network(u: Session, p: Pool, f: Frame, x: Focus) {
  const n = f.links.length,
    max = Math.max(1, ...f.links.flat())
  const t = f.traces[x.token]
  const reverse = x.reverse
  const src = nodeOf(t.src)
  const destinations = new Set(t.lanes.map((l) => nodeOf(l.dest)).filter((n) => n !== src))
  const index = f.links.flat().indexOf(max)
  const from = Math.floor(index / n),
    to = index % n
  return `<div class="vSplit vEqual"><section class="dsPanel">
 <div class="vLine"><h2>All-to-All　·　L${u.a.layer}</h2><div class="dsRow">${button('sv-ereverse:0', 'Dispatch', !reverse) + button('sv-ereverse:1', 'Combine', reverse)}</div></div>
 <p>行发送，列接收。格子越亮，跨节点流量越大。${reverse ? '专家结果沿原路返回，按权重汇合。' : '把 token 的隐藏向量送到对应专家。'}</p>
 <div class="exMatrix" style="--n:${n}">${f.links
   .map((row, i) =>
     row
       .map((v, j) => {
         const count = reverse ? f.links[j][i] : v
         const active = reverse ? j === src && destinations.has(i) : i === src && destinations.has(j)
         return `<span class="${active ? 'active' : ''}" style="background:rgba(91,224,211,${0.025 + (0.66 * count) / max})" title="N${i} → N${j} · ${num(count)} 份 · ${bytes(count * payload)}">${n <= 8 ? num(count) : ''}</span>`
       })
       .join(''),
   )
   .join('')}</div>
 <p class="exGold">黄色描边标出该 token 的跨机路径。最忙链路　${index < 0 ? '无' : 'N' + (reverse ? to : from) + ' → N' + (reverse ? from : to) + ' · ' + bytes(max * payload)}</p>
 <p>本窗单向　IB ${bytes(f.ib * payload)}　·　NVLink ${bytes(f.nv * payload)}</p>
 <small>横纵轴均为 N0–N${n - 1}。每份 BF16 向量 7168 × 2 B。${p.direct ? 'EP320 跨节点按目标卡直发。' : '跨机按目标节点合包，接收后通过 NVLink 转发。'}</small></section>
 <section class="dsPanel"><div class="vLine"><h2>单个 token 去向</h2>${select(
   'sv-e-token',
   '本窗样本',
   series(f.traces.length),
   x.token,
   f.traces.map((t) => 'R' + (t.user + 1) + ' · ' + t.pos),
 )}</div>
 <p>请求 R${t.user + 1} · ${u.a.stage ? '第 ' + t.pos + ' 次 Decode' : '输入位置 ' + t.pos} · 源 G${t.src}。点击目标卡查看它的全部负载。</p>
 <div class="exPaths">${t.lanes
   .map((l, i) => {
     const path = [t.src, ...(l.via === t.src || l.via === l.dest ? [] : [l.via]), l.dest]
     if (reverse) path.reverse()
     return `<button data-v="sv-elane:${i}" class="${l.dest === x.gpu && l.id === x.expert ? 'current' : ''}"><b>${id(l.id)}</b><small>${l.weight.toFixed(3)}</small><span>${path.map((g) => 'G' + g).join(' → ')}</span><small>${l.kind}</small></button>`
   })
   .join(
     '',
   )}</div><small>展示前 ${f.traces.length} 个 token。8 个路由权重之和为 2.5，另加共享专家。数字为池内 GPU 编号。</small></section></div>`
}
function score({ run, base, fixed }: Comparison) {
  const v = run.metrics,
    b = base.metrics
  const row = (label: string, t: typeof v) =>
    `<tr><td>${label}</td><td>${t.skew.toFixed(2)}×</td><td>${bytes(t.ib)}</td><td>${bytes(t.nv)}</td><td>${ms(t.compute)}</td><td>${ms(t.network)}</td><td>${ms(t.updates)}</td><td>${t.rate.toFixed(1)}</td><td>${ms(t.first)}</td><td>${ms(t.gap)}</td><td>${ms(t.end)}</td></tr>`
  return `<section class="dsPanel exScore"><h2>同一批请求　·　整场对照</h2>
 <div class="spScroll"><table><thead><tr>${['方案', '峰均比', 'IB 往返', 'NVLink 往返', '专家计算', '通信', '迁移摊销', 'token/s', 'P95 首字', 'P95 字间隔', 'P95 总延迟'].map((k) => '<th>' + k + '</th>').join('')}</tr></thead>
 <tbody>${row('无副本', b) + (fixed ? row('固定副本', fixed.metrics) : '') + row('当前', v)}</tbody></table></div>
 <p>相对无副本　有效吞吐 ${delta(v.rate, b.rate)}　·　P95 总延迟 ${delta(v.end, b.end)}　·　IB 流量 ${delta(v.ib, b.ib)}　·　更新权重 ${bytes(v.migrated)}。</p>
 ${fixed ? `<p>同等副本数下，动态更新相对固定部署　吞吐 ${delta(v.rate, fixed.metrics.rate)}　·　P95 总延迟 ${delta(v.end, fixed.metrics.end)}。已计入迁移摊销。</p>` : ''}
 <small>处理 ${num(v.total)} 个阶段 token，输出 ${num(v.outputs)} 个 token。通信量为所选层双向合计。时间按 58 层同分布估算，峰均比按各窗 token 数加权。</small>
 <details><summary>如何读懂负载和时延</summary><p>从当前检查点读取路由偏置。用 512 种合成激活模拟用户输入，给热点样本的 4 个专家提高门控分数，保持 8 组中选 4 组、再选 8 个专家。副本只改变物理执行位置。控制器按上一窗的调用量除以已有份数，优先复制预计单份压力最大的专家。</p>
 <p>负载优先选择本批调用最少的卡。拓扑优先给新增跨机路径计入 6 次调用的代价，倾向复用已送达的节点。每次微批用最忙卡估计计算、最忙端口估计通信，加入原连续批处理调度器所选阶段。分离部署还要与另一阶段和 KV 交接取较慢者。</p>
 <p>整场按选中阶段的 token 顺序分六窗，跨界批次拆开计费。每个冗余槽存储 58 层的对应专家。按最忙来源的换入量和 IB 带宽估算更新时间，假设 100 个同等窗口分摊。未模拟迁移与业务争抢带宽、真实内核或完整 671B 权重，数值仅供教学对照。</p></details>
 </section>`
}
export function expertView(c: Cluster, u: Session, r: Comparison, x: Focus, playing: boolean) {
  const { p, frames } = r.run,
    f = frames[u.step]
  const report = score(r)
  return (
    controls(c, u, r, x) +
    trend(u, r, playing) +
    (u.lesson ? report : '') +
    `<div class="vSplit vEqual">${heatmap(p, f, x) + detail(c, p, u, f, x, frames[u.step - 1])}</div>` +
    network(u, p, f, x) +
    (u.lesson ? '' : report)
  )
}

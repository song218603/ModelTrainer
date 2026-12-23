import { series } from '../../deepseek/moe.ts'
import { num, pad, percent } from '../../shared/format.ts'
import { button, select, stats } from '../setup-view.ts'
import { cards, kvBytes, options, pool, ready, type Cluster } from './cluster.ts'
import { defaultPrompt, requestOptions, type Service, type Frame, type Trace } from './engine.ts'
import { networkView, type Focus } from './network.ts'

const safe = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const glyph = (s: string) => (s === ' ' ? '␣' : safe(s))
export const bytes = (n: number) =>
  n >= 1048576 ? (n / 1048576).toFixed(2) + ' MiB' : (n / 1024).toFixed(1) + ' KiB'
const ms = (n: number) => n.toFixed(2) + ' ms'
function poolView(c: Cluster, decode: boolean) {
  const p = pool(c, decode)
  return `<article class="svPool">
  <div class="vLine"><h3>${c.split ? (decode ? 'Decode · 逐步生成' : 'Prefill · 并行读入') : '共用推理池'}</h3><b>${p.ep / 8} 台 · ${p.ep} 卡</b></div>
  <div class="svRack">${series(p.ep / 8)
    .map(
      (i) =>
        `<i title="节点 ${p.offset / 8 + i} · GPU ${p.offset + 8 * i}–${p.offset + 8 * i + 7}"></i>`,
    )
    .join('')}</div>
  <p>注意力 TP${c.tp} × DP${p.dp}　·　MoE EP${p.ep}<br>${p.direct ? '256 卡各放 1 个专家，32 卡放副本，32 卡放共享专家。' : `每卡放 ${256 / p.ep} 个路由专家${p.extra ? '、1 个副本' : ''}和共享专家。`}</p>
  <div class="vLine"><small>单卡显存 · 估算</small><b class="${p.gb > 80 ? 'vWarn' : ''}">${p.gb.toFixed(1)} / 80 GB</b></div>
  <div class="svMemory"><i style="width:${(100 * p.weights) / 80}%"></i><i style="width:${(100 * p.cache) / 80}%"></i><i></i></div>
  <small>权重 ${p.weights.toFixed(1)}　·　KV 预留 ${p.cache.toFixed(1)}　·　运行预留 6 GB</small></article>`
}
function setup(c: Cluster) {
  const field = (key: keyof Cluster, label: string, names?: string[]) =>
    select('sv-' + key, label, options[key], c[key], names)
  return `<div class="vSplit vEqual"><section class="dsPanel"><h2>配置推理集群</h2>
 <p>使用最终 GRPO 权重和 58 层路由偏置。推理只做前向计算，重新分配专家，不再驻留梯度和优化器。</p>
 <div class="dsRow">${button('sv-ref', '论文规模 · 352 卡') + button('sv-small', '共用集群 · 16 卡')}</div>
 <div class="vFields">
 ${field('split', '服务架构', ['分离 Prefill / Decode', '共用 GPU'])}
 ${field('chip', '每台 8 卡 · 80 GB', ['H800', 'H100'])}
 ${field('pre', c.split ? 'Prefill 节点数' : '集群节点数')}
 ${c.split ? field('dec', 'Decode 节点数') : ''}
 ${field('tp', '注意力并行 TP')}
 ${field('bytes', '权重存储', ['FP8', 'BF16'])}
 ${field('ib', '跨机 IB · GB/s')}
 ${field('context', '每请求 KV 容量', ['4K', '32K', '128K'])}</div>
 <p>每个池的全部 GPU 组成一个专家并行组。试着把共用集群缩到一台，看看能否放下 671B 权重。</p>
 ${ready(c) ? '' : '<p class="vWarn">部署受阻 · 单卡超出 80 GB。扩容超限的池、增大 TP、换用 FP8 或减少 KV 预留。</p>'}
 ${button('sv-deploy', '加载最终模型并部署 →', true, !ready(c))}</section>
 <section class="dsPanel"><div class="vLine"><h2>服务器布局</h2><b>${cards(c)} × H${c.chip}</b></div>
 ${poolView(c, false)}${c.split ? '<div class="svBridge">↓　KV Cache 经 InfiniBand 交接　↓</div>' + poolView(c, true) : '<p>同一批 GPU 完成两个阶段，直接复用本地缓存。无需跨池搬运。</p>'}
 <small>每个条块是一台八卡服务器。预留按单请求最大长度计算，实际消耗随 token 数增长。</small></section></div>`
}
function composer(s: Service) {
  const r = s.request
  return `<section class="dsPanel"><div class="vLine"><h2>用户请求</h2>${button('sv-config', '调整部署')}</div>
 <form id="svForm"><div class="dsRow"><label class="svText">输入一道乘法题<input id="svPrompt" value="${safe(r?.text ?? defaultPrompt)}" maxlength="96" required autocomplete="off"></label>
 ${select('sv-temp', '采样温度', requestOptions.temp, r?.temp ?? 0, ['0 · 贪心', '1 · 采样', '2 · 探索'])}
 ${select('sv-limit', '最多生成', requestOptions.limit, r?.limit ?? 16)}
 <button type="submit" class="vOn" id="svSend">发送请求 →</button></div></form>
 <small>试试「128 × 8 等于多少？」。两个因数各限 1–3 位正整数。候选由算式模板生成，沿用最终策略对正确性与格式的偏好。按字符分词，最多 96 字符。请求保存在当前浏览器。</small>
 <div id="svError" class="vWarn" role="alert"></div></section>`
}
const labels = {
  input: '分词',
  prefill: 'Prefill',
  transfer: 'KV 交接',
  decode: 'Decode',
  release: '释放',
}
function explain(f: Frame, trace: Trace) {
  const last = trace.frames.at(-2)!
  switch (f.phase) {
    case 'input':
      return `收到请求。将输入拆成 ${trace.prompt.length} 个教学 token，空格用 ␣ 表示。下一步并行读入整段提示词。`
    case 'prefill':
      return `并行处理 ${f.size} 个输入位置，每个位置只看自己和左侧。最后一个位置预测首个输出「${f.sample!.emitted}」，它还没写进缓存。`
    case 'transfer':
      return `首个 token 已发给用户。将 ${bytes(f.size * kvBytes)} 的提示词缓存交给 Decode 池，无需重新处理整段输入。`
    case 'decode':
      return `只送入上次输出的「${trace.rows[f.from].token}」，复用 ${f.from} 个位置，写入 1 个新位置。${f.stop === 'EOS' ? '采到 EOS，结束生成。' : f.stop === 'length' ? '到达最大生成长度，停止。' : `预测并返回「${f.sample!.emitted}」。`}`
    case 'release':
      return `${last.stop === 'EOS' ? '收到 EOS' : '达到长度上限'}，已释放本次请求的 ${bytes(last.size * kvBytes)} 缓存。权重仍在 GPU，可继续接收请求。点击时间线回看任一步。`
  }
}
function playback(s: Service, t: Trace, playing: boolean) {
  const k = s.cursor,
    f = t.frames[k],
    end = k === t.frames.length - 1
  const visible = t.frames.slice(0, k + 1).filter((a) => a.sample && a.sample.emitted !== 'EOS')
  const speed =
    visible.length > 1 ? (visible.at(-1)!.elapsed - visible[0].elapsed) / (visible.length - 1) : null
  return `<section class="dsPanel svPlayer">
 <div class="vLine"><h2>${pad(k + 1)}　${labels[f.phase]}　<small>${ms(f.ms)} · 本步估算</small></h2>
 <div class="dsRow">${button('sv-back', '上一步', false, !k) + button('sv-step', '下一步 →', false, end) + button('sv-play', playing ? '暂停' : end ? '重新播放' : '自动播放', true)}</div></div>
 <div class="svTimeline">${t.frames.map((a, i) => button('sv-jump:' + i, a.phase === 'decode' ? 'D' + (a.size - t.prompt.length) : labels[a.phase], k === i)).join('')}</div>
 <p>${explain(f, t)}</p><div class="svStream"><small>流式输出</small><strong>${f.out || '等待首个 token'}</strong><span>${f.stop ?? (end ? '已结束' : f.out.length + ' token')}</span></div>
 ${stats(['首字延迟 TTFT', visible.length ? ms(visible[0].elapsed) : '—'], ['平均字间隔', speed ? ms(speed) : '—'], ['累计延迟', ms(f.elapsed)])}
 <small>${f.sample ? '下一个 token · ' + f.sample.choices.map((v) => `「${v.t}」 ${percent(v.prob)}`).join('　') + '　·　' + (s.request!.temp ? '温度采样' : '取最高概率') : '模拟耗时不含排队和互联网延迟。D1 是首次 Decode，输出第二个 token。'}</small>
 </section>`
}
function cacheView(t: Trace, f: Frame, focus: Focus) {
  const size = f.phase === 'release' ? 0 : f.size
  const token = t.rows[focus.pos]
  const att = token?.layers[focus.layer].att
  const input = f.phase === 'input'
  return `<section class="dsPanel">
 <div class="vLine"><h2>MLA · KV Cache</h2><b>${size} 个位置 · ${bytes(size * kvBytes)}</b></div>
 <p>${input ? '待处理的输入' : size ? '点击位置，检查该 token 的因果注意力与专家路径。' : '缓存已回收，当前请求占用为零。'}</p>
 <div class="svTokens">${(input ? t.prompt : t.rows.slice(0, size).map((r) => r.token)).map((token, i) => `<button data-v="sv-pos:${i}" class="${focus.pos === i && !input ? 'vOn' : ''} ${i >= f.from && !input ? 'svNew' : ''}" ${input ? 'disabled' : ''}><small>${i}</small>${glyph(token)}</button>`).join('')}</div>
 ${
   size
     ? `<small>下划线为本步写入　·　缓存按逻辑大小计，省略 TP 重复副本</small>
 <h3>L${pad(focus.layer)}　位置 ${focus.pos}「${glyph(token.token)}」读取哪些位置？</h3>
 <div class="svAttention">${t.rows
   .slice(0, size)
   .map(
     (row, i) =>
       `<i title="${i} · ${glyph(row.token)} · ${i > focus.pos ? '因果屏蔽' : percent(att.weights[i])}" style="height:${i > focus.pos ? 3 : Math.max(4, (72 * att.weights[i]) / Math.max(...att.weights))}px"></i>`,
   )
   .join('')}</div>
 <p>读取 0–${focus.pos}，屏蔽其后的位置。当前压缩值 ${att.latent.toFixed(3)}，注意力加权结果 ${att.value.toFixed(3)}。</p>`
     : ''
 }
 <small>每层缓存 512 维压缩 KV 与 64 维旋转位置键。BF16 下 (512 + 64) × 2 × 61 = ${num(kvBytes)} B/token。柱图使用单标量与一对旋转分量模拟注意力。</small></section>`
}
function compare(c: Cluster, t: Trace, alt?: Trace) {
  const label = c.split ? '16 卡共用' : '352 卡分离'
  const summary = (title: string, trace: Trace) => {
    const a = trace.frames
    const transfer = a.find((f) => f.phase === 'transfer')
    return `<strong>${title}</strong><span>${ms(a[1].ms)}</span><span>${transfer ? ms(transfer.ms) : '本地复用'}</span><span>${ms(a.at(-1)!.elapsed)}</span><span>${a.at(-1)!.out}</span>`
  }
  return `<section class="dsPanel"><div class="vLine"><h2>请求结算 · 同题对比</h2>${alt ? '' : button('sv-compare', '用' + label + '方案再算一次')}</div>
 <div class="ptCompare"><b>部署</b><b>首字延迟</b><b>KV 交接</b><b>总延迟</b><b>输出</b>${summary(cards(c) + ' 卡' + (c.split ? '分离' : '共用'), t)}${alt ? summary(label, alt) : ''}</div>
 <small>固定输入、最终权重、采样温度和随机种子。分离部署增加缓存搬运，同时可以单独扩容解码池。这里比较单请求的模拟延迟，不能据此推断并发吞吐量。</small></section>`
}
export function serviceView(
  s: Service,
  t: Trace | undefined,
  focus: Focus,
  playing: boolean,
  alternate?: Trace,
) {
  if (!s.online) return setup(s.cluster)
  const form = composer(s)
  if (!t)
    return (
      form +
      `<section class="dsPanel"><h2>请求将怎样流动？</h2><div class="ptRoad">${['01　输入分词', '02　Prefill → 首字', s.cluster.split ? '03　KV 跨池交接' : '03　本地复用 KV', '04　循环 Decode'].map((a) => '<div>' + a + '</div>').join('')}</div><p>点击发送后，可以逐步执行或自动播放。先看第一个 token 在哪一步生成，再观察下一步输入和已缓存的位置。</p></section>`
    )
  const f = t.frames[s.cursor]
  const active = f.size && f.phase !== 'release'
  return (
    form +
    `<div class="vSplit vEqual">${playback(s, t, playing)}${cacheView(t, f, focus)}</div>` +
    (active
      ? networkView(s.cluster, t.rows[focus.pos], focus, t.frames.find((a) => a.size > focus.pos)!)
      : f.phase === 'release'
        ? compare(s.cluster, t, alternate)
        : '')
  )
}

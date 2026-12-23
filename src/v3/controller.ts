import { drawBase } from '../shared/base-art.ts'
import { $, within } from '../shared/dom.ts'
import { num } from '../shared/format.ts'
import { readSaved, save as store } from '../shared/storage.ts'
import type { Strategy } from '../training/estimate.ts'
import type { Layout } from '../deepseek/moe.ts'
import { reference, empty, issues, peak, inspect, exchange, validConfig, type Config } from './plan.ts'
import { advance, checkpoint, createJob, recover, persist, restore } from './job.ts'
import { target, simulate, sample, type Frame } from './engine.ts'
import { button, clusterView, configView, routeView, type Focus } from './setup-view.ts'
import { monitor, trace } from './run-view.ts'
import { continuation } from './post/workspace.ts'
import { complete, titles } from './post/progress.ts'
import './post/style.css'
import { deployment } from './serve/workspace.ts'
import { cards } from './serve/cluster.ts'

type Sources = {
  strategy: () => Strategy
  connected: () => boolean
  placement: () => { layer: number; layout: Layout; map: number[] }
  exit: () => void
}
const focus = (): Focus => ({ layer: 3, t: 0, rank: 0, stage: 1, replica: 0, direction: 0 })
export function startV3(sources: Sources) {
  const historyKey = 'mt-v3-results-1'
  const history = readSaved(historyKey)
  const results: string[] = Array.isArray(history)
    ? history.filter((x) => typeof x === 'string').slice(0, 6)
    : []
  const saved = restore()
  let c = saved?.c ?? empty(),
    job = saved?.job ?? null
  let post: ReturnType<typeof continuation> | undefined
  let service: ReturnType<typeof deployment> | undefined
  let page = job?.service ? 5 : job?.post ? 4 : job ? 3 : 0,
    timer = 0,
    f = focus(),
    frame: Frame | undefined
  let phase = 0,
    cursor = 0,
    message = '',
    stored = true
  const root = $('v3'),
    el = within(root)
  root.innerHTML = `<section class="landscape"><canvas id="vSky"></canvas><div class="brief"><div class="dsRow">${button('exit', '← 训练基地')}${button('guide', '作业手册 ↗')}</div><h1>DeepSeek-V3 <span id="vTitle">预训练</span></h1><div id="vSummary"></div></div></section>
<div id="vSteps"></div><div id="vNotice" role="status"></div><div id="vBody"></div>
<dialog id="vGuide"><div class="vLine"><h2>从预训练到推理部署</h2>${button('close', '关闭')}</div>
<h3>第一次操作</h3><p>① 添加 256 台 H800 并联网。② 选择 DP128、TP1、PP16、EP64，确认显存与微批数。③ 选一层，点击最忙卡，试着交换专家或按负载放置。④ 执行第一步后，逐项查看计算回放，再快进至 14.8T。掉卡后从检查点恢复，观察重复计算的代价。</p>
<h3>分组与存储</h3><p>本作业用 DP 表示每端稠密层副本数。总卡数为 DP × PP × TP。专家组占用其中 EP 路，组内每个专家按 TP 分片。每台 8 卡，8 个逻辑专家组各自留在一台机器内。DualPipe 两端各有一份模型，放置顺序相反。两份参数一起同步，按 4 字节权重加梯度、12 字节 ZeRO-1 分摊状态估算，另加重算激活和 6 GB 预留。</p>
<h3>模拟精度</h3><p>按公开模型结构计算 61 层，前三层稠密、后 58 层各 256 个路由专家和 1 个共享专家。每窗口用 128 个合成样本，逐层执行分组 Top-8 和偏置更新。每个样本的隐藏状态压缩为一维，梯度通过冻结选路的残差链，更新 61 个残差系数和一个二分类头。MTP 使用额外二分类标签，不运行真实词表、MLA 内核或完整 MTP 模块。</p>
<p>采用固定全局批次，参考方案对照报告稳定期 15,360 条序列。省略前 469B 的批次爬升。预热 2,000 步、10T 后余弦衰减、14.3T 和 14.633T 切换收尾学习率。快进按段末步数与段起点 token 取学习率，段内沿用同一次测算。检查点只保存模拟状态，每次估算 60 秒。</p>
<h3>⑤ 从预训练终点继续</h3><p>满 14.8T 后点击「开始长上下文扩展」。已有存档请使用原浏览器和原网址。升级后会保留原来的预训练检查点并单独保存各阶段参数。点击「跑完本阶段」，观察损失、显存和奖励。若 128K 显存不足，增加激活分块数。每次切换阶段都要手动确认，结束后可以下载模拟模型记录。</p>
<p>按报告 §4.3、§5，先训练 32K 和 128K 各 1,000 步，再做两轮 SFT，最后做 GRPO。沿用 62 个标量和冻结路由偏置，用路由输出构造检索、格式和数值三个线性探针。YaRN 以 4K 为基准演示频率变化。检索距离惩罚、样本混合、SFT 每批 1,500 条、GRPO 的 32 组及其超参数为教学选择。长上下文沿用 AdamW，SFT 和 GRPO 开始时重置优化器动量。GRPO 用四个固定回答和规则奖励，省略神经奖励模型和真实文本生成。</p>
<p>时间根据预训练末步的单位 token 时间折算。长序列每增加一个 4K 长度增加 5.5% 代价，每翻倍分块增加 9% 搬运代价。SFT 按每例 4K 估算，RL 按每轮 1,024 个提示、每回答 1K 及 6 倍采样更新开销估算。各项均为教学假设。最终导出的 JSON 只包含模拟状态，无法作为真实大模型权重加载。</p>
<h3>⑥ 推理部署</h3><p>跑完 GRPO 后，打开「推理部署」。在分离方案中，每台 8 张卡，Prefill 用 4 台，Decode 用 40 台。先部署，再发送默认问题。单步执行，观察首个 token 何时出现。点选缓存位置，再换到 L03 查看专家分发和合并。切换到 16 卡共用集群，观察哪一步消失。</p>
<p>规模参考报告 §3.4。分离时 EP32 每卡增加一个热门专家副本，EP320 分为 256 个专家、32 个副本与 32 个共享专家。副本选择、注意力源卡及其他规模的布局均为教学设定。跨机收发按 BF16 激活 7,168 维估算。显存按 671B 参数分摊，压缩 KV 按每个 TP 成员预留完整一份，交接只传一份。</p>
<p>默认题沿用最终策略的四个候选，其他乘法题由模板替换数字。逐字符按前缀筛选候选，按概率求和，再用缓存、路由和残差计算得到的标量微调 logits。仅作教学，不具备开放问答能力。延迟取计算和读显存时间较大者，再加通信，按每卡有效 420 TFLOP/s、2.5 TB/s 和单请求活跃 37B 参数近似。忽略并发、排队与通信重叠。</p>
<h3>⑦ 多用户并发</h3>
<p>部署完成后切换到「多用户并发 · 调度关卡」。先发 128 条请求，点「到下次完成」，再点「单步」。看完成的请求怎样释放 KV、队列里的新请求怎样补位。跑完本场后可对比同一流量的两种调度。</p>
<p>固定批次等待整个批次结束才选下一批。连续批处理（Continuous Batching）每轮重新选人，按到达顺序入批。共用池先给每个可运行的 Decode 请求一个 token，再用剩余预算分块处理提示词。分离部署单独计算 Prefill、交接和 Decode 的耗时，取最长者作为同步轮时长。</p>
<p>分页注意力（PagedAttention）把逻辑上连续的 KV 放进可分散的物理块，最后一页常有空位。点请求看页表，点彩色块反查请求。每个位置按 70,272 字节计，页表读取用合成标量演示。交接先复制再归还源页。页池为最早占页的请求预留完成空间，其余请求必要时等待。每池配额是本次压测划出的逻辑空间，独立于单请求长度上限。</p>
<p>P95 表示将样本从小到大排列后第 95 百分位的值。首字延迟含排队，字间隔描述输出时的停顿，总延迟到最后一个输出为止。每秒输出 token 数越高，服务整体吞吐越高。播放速度不影响指标。请求长度由固定种子和最终策略生成，不运行真实文本生成、并行内核或线上服务。关卡目标随当前集群校准。</p>
<h3>⑧ 多轮对话与前缀缓存</h3>
<p>在已部署的服务中打开「多轮对话 · 前缀缓存」。点「到共享」，查看各用户的逻辑页怎样指向同一个物理块。分离部署下再单步一次，切换到 Decode 池。点「本轮结束」，完整页变成黄色，引用计数降为零。选择「清空 KV，保留记录」，再跑下一轮，对比重算量。</p>
<p>Prefix Caching 从第一个 token 开始逐页匹配完整前缀。只有稳定的公共系统页可以跨用户共享，私有历史页还要匹配用户。未满的尾页不会共享。缓存命中减少 Prefill，仍须生成各自的回答。Prefill 与 Decode 物理池独立，交接会跳过目标池命中的页。</p>
<p>对话记录保存在当前浏览器。输入窗口不足时，保留系统指令和新问题，移出最早的一整轮问答。显存紧张时，优先复用空闲块，再淘汰最久未用的零引用页。淘汰不删除原文，后续仍可重算。每个在场请求预留足够的增长空间。用精确 token 序列模拟前缀索引，每个字符和角色标记各算一个 token。</p>
<p>预设对话有四轮。手动模式用代号、乘法与追问测试历史，上限 32 条消息。代号回答由保留的消息决定，乘法模板复用最终策略概率。这里只演示缓存和上下文管理。对照组使用相同输入窗口与对话脚本，基于同一调度器估算延迟。</p>
<h3>⑨ MTP 与投机解码</h3>
<p>从「单请求追踪」发送一道乘法题，再切换到「MTP · 投机解码」。默认 K = 1，先看主模型产生首字，点「下一步」观察 MTP 如何使用前序隐藏状态和这个字的嵌入。也可以在「多用户并发」里把已有的流量配置带入压测。</p>
<p>V3 公开配置只有一层额外 MTP。K = 2、4 是递归草拟的教学扩展。单条回放用最终策略、61 层标量主干和一个简化的草稿模块。草稿共用候选输出分布，用标量投影与可控扰动模拟误差，没有加载真实 MTP 权重。各列沿同一批次逐层计算，浏览器用有序写入实现因果约束。</p>
<p>验证时，把上次提交的末字和草稿一起送入主模型。贪心模式只接受与主模型首选相同的 token。概率模式按 min(1, p/q) 验收，失败后按归一化的正差分布补采。拒绝后截断每层临时 KV，完整空页归还池，最后一个纠正或额外输出留待下轮输入。EOS 直接结束。</p>
<p>并发实验沿用批处理调度器，固定请求长度和到达时间，以匹配率模拟草稿误差，每深入一位降低 7 个百分点。草稿串行成本按每层草拟步骤占基础时长的 13% 估算，另按验证位置和带宽计费。KV 不足或预算紧张时主动缩短草稿。模拟值不用于预测生产性能。第一关有意注入第二位错误。</p>
<h3>⑩ Prefill / Decode 分离调度</h3>
<p>部署后打开「P/D 分离调度」。点「看 KV 传输」跟踪 P 节点、共享上行 L 和 D 节点，再点「最长网络排队」对照阻塞来源。每个节点是一个请求入口，专家仍由池内多台机器共同承载。点击节点可定位最后完成的请求。</p>
<p>P 读完输入即返回首字。KV 按逻辑页顺序搬运，跨节点后物理页号可以变化。D 确认收齐，P 才释放原页。第二字要等网络排队、传输、D 排队和首轮 Decode 都完成。试着减小页长，观察页数与传输字节各自怎样变化。</p>
<p>先选「长文摘要」并记住基线，固定卡数，点「比较所有配比」。再切到「长回答」重试。首字反映 P 的排队和计算，首二字间隔能揭示交接与生成侧的拥塞。节点峰均比接近 1 表示忙时更均匀。关卡使用独立预算，正常存档和原部署不变。</p>
<p>参考 <a href="https://arxiv.org/abs/2401.09670" target="_blank" rel="noopener">DistServe ↗</a> 的分阶段资源配置思路。教学模型按节点排队、预约网卡与上行、预留生成槽，不预测实机性能。</p>
<h3>⑪ 推理时的专家负载均衡</h3>
<p>部署后点「专家负载均衡」，或者从「多用户并发」带入同一批请求。先保持无副本，点最忙的卡，再增加 8 个冗余槽。比较同一逻辑专家分到各张卡上的调用数。每个 token 固定选 8 个路由专家并执行共享专家，副本不会把同一个选择多算一次。</p>
<p>试试 32 个副本，再从「负载优先」切到「拓扑优先」。前者偏向当前微批中调用量较少的卡，后者还会考虑能否复用目的节点已收到的隐藏向量。观察 Dispatch 和 Combine 两个方向。IB 传输量上涨时，只要最忙端口或最慢 GPU 的任务减少，批次仍可能变快。</p>
<p>选「第 4 窗转移」和「每窗更新」。E0–E3 的热度会转给 E128–E131。更新依据上一窗的统计，因而至少落后一个窗口。观察迁移量、最忙卡和尾延迟。自由实验还可以选中专家，固定一个冗余槽的位置。</p>
<p>参考 <a href="https://github.com/deepseek-ai/EPLB" target="_blank" rel="noopener">DeepSeek EPLB ↗</a>。采用合成热点与教学放置算法，按单层流量估算 58 层时间。节点内预聚合和权重迁移均为简化模型。</p>
<h3>训练硬件估算</h3>
<p>每 GPU 假设有效 420 TFLOP/s、IB 40 GB/s，H800 / H100 机内 250 / 450 GB/s。按去重后的 FP8 分发和 BF16 合并估算跨机载荷，样本峰均比超出 1 的部分按 25% 计入专家计算，配对最多隐藏互补工作量的 80%。均为教学假设，时间与 Loss 不用于预测真实训练效果。</p>
<p><a href="https://arxiv.org/html/2412.19437v1" target="_blank" rel="noopener">V3 技术报告 ↗</a>　<a href="https://github.com/deepseek-ai/DualPipe" target="_blank" rel="noopener">DualPipe 实现 ↗</a></p></dialog>`
  drawBase(el('vSky') as HTMLCanvasElement)
  const dialog = el('vGuide') as HTMLDialogElement
  function pause() {
    clearTimeout(timer)
    timer = 0
  }
  function save() {
    stored = persist(c, job)
  }
  function record(summary: string) {
    results.unshift(summary)
    results.splice(6)
    store(historyKey, results)
  }
  function serviceLoop() {
    if (!timer || !service) return
    service.click('step', 0)
    if (service.finished()) pause()
    render()
    if (timer) timer = window.setTimeout(serviceLoop, service.delay())
  }
  function postLoop() {
    if (!timer || !post) return
    if (!post.run(true)) pause()
    render()
    if (timer) timer = window.setTimeout(postLoop, 220)
  }
  function guide() {
    pause()
    render()
    dialog.showModal()
  }
  function errors() {
    const list = issues(c)
    if (!list.length && peak(c).gb > 80)
      list.push('峰值显存超过 80 GB。请提高 PP 或 EP、缩小微批，或增加卡数。')
    return list
  }
  function render() {
    const bad = errors()
    const body = el('vBody')
    const actions = ['检查并行策略 →', '分配专家 →', '启动预训练 · 执行首步 →']
    const blocked = page === 0 ? !c.linked || !c.nodes : !!bad.length
    el('vSummary').textContent =
      `${num(c.nodes * 8)} × ${c.chip}　·　DP ${c.dp}　TP ${c.tp}　PP ${c.pp}　EP ${c.ep}　·　${job ? '已部署' : '配置中'}`
    el('vTitle').textContent = page === 5 ? '推理部署' : page === 4 ? '长上下文与后训练' : '预训练'
    el('vSteps').innerHTML = ['集群搭建', '并行策略', '专家分配', '预训练监控', '续训与评测', '推理部署']
      .map((v, i) =>
        button(
          'page:' + i,
          (i < page ? '✓' : '0' + (i + 1)) + '　' + v,
          page === i,
          i === 5
            ? !job?.post || !complete(job.post)
            : i === 4
              ? job?.checkpoint.seen !== target || job.outage
              : i === 3
                ? !job
                : i === 2
                  ? !!bad.length
                  : false,
        ),
      )
      .join('')
    if (page === 5 && job) {
      if (!service) {
        service = deployment(job, save)
        save()
      }
      const { cluster: q, online } = job.service!
      el('vSummary').textContent =
        `${cards(q)} × H${q.chip}　·　${q.split ? '分离部署' : '共用推理池'}　·　TP${q.tp}　·　${online ? '在线' : '配置中'}`
      el('vNotice').innerHTML =
        `<span>${stored ? '' : '本次保存失败，请保持页面打开。'}DeepSeek-V3 · GRPO 最终策略　/　${online ? '已加载 · 只读推理' : '等待部署'}　·　教学模拟</span>${button('page:4', '← 查看最终模型')}`
      service.render(body, !!timer)
      return
    }
    if (page === 4 && job) {
      if (!post) {
        post = continuation(c, job, save, record)
        save()
      }
      el('vNotice').innerHTML =
        `<span>${stored ? '' : '保存失败，请保持页面打开。'}已载入 14.8T 预训练检查点 · 原始权重和路由偏置保留</span>${button('page:3', '← 查看预训练')}`
      post.render(body, !!timer)
      return
    }
    const info = job
      ? '部署已锁定，可查看同一作业的专家路径与监控。'
      : page === 0
        ? '准备集群，或载入参考方案快速开始。'
        : bad.join(' ') || '资源检查通过。所有分段均可放入显存。'
    el('vNotice').innerHTML =
      `<span class="${(bad.length && page !== 0) || !stored ? 'vWarn' : ''}">${stored ? '' : '本次存档失败，请保持页面打开。'}${message || info}</span><div class="dsRow">${job && page !== 3 ? button('edit', '重新配置') + button('page:3', '返回监控', true) : job ? (!timer && job.state.seen !== target ? button('edit', '重新配置') : '') : button('next', actions[page], true, blocked)}</div>`
    if (page === 0) body.innerHTML = clusterView(c, sources.connected(), sources.strategy().gpus)
    if (page === 1) body.innerHTML = configView(c)
    if (page === 2) {
      const snapshot = job ? sample(c, frame ? job.previous : job.state, f.layer) : inspect(c, f.layer)
      body.innerHTML = routeView(c, snapshot, f, !!job)
    }
    if (page === 3 && job)
      body.innerHTML =
        monitor(c, job, !!timer) +
        (frame
          ? trace(c, frame, f, cursor, phase)
          : '<p>检查点尚未完成第一个窗口。执行一步以生成新轨迹。</p>')
    if (job && page !== 3) {
      body.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select').forEach((x) => {
        if (page !== 2) x.disabled = true
      })
      if (page !== 2) body.querySelectorAll('button').forEach((x) => (x.disabled = true))
    }
  }
  function step(one: boolean) {
    if (!job || job.outage || job.state.seen >= target) {
      pause()
      return
    }
    frame = advance(c, job, one)
    if (job.state.seen >= target) {
      pause()
      const hours = (job.state.seconds + job.overhead) / 3600
      const layout = { block: '连续', stripe: '轮流', balance: '均衡' }[c.layout]
      record(
        `V3 · ${num(c.nodes * 8)} × ${c.chip} · DP${c.dp} TP${c.tp} PP${c.pp} EP${c.ep} · ${layout}部署 · ${num(job.state.step)} 步 · ${(hours / 24).toFixed(2)} 天 · ${num(Math.round(hours * c.nodes * 8))} GPU·h · 恢复 ${job.failures} 次`,
      )
    }
    save()
  }
  function loop() {
    if (!timer) return
    step(false)
    render()
    if (timer) timer = window.setTimeout(loop, 350)
  }
  function open() {
    if ((page === 3 || page === 2) && job && !frame && job.previous.round < job.state.round)
      frame = simulate(c, job.previous, job.one)
    render()
  }
  function change(next: Config) {
    if (!validConfig(next)) return
    if (next.tp !== c.tp || next.ep !== c.ep || next.layout !== c.layout) next.maps = {}
    if (next.ep !== c.ep || next.tp !== c.tp || next.dp !== c.dp) f = focus()
    c = next
    save()
  }
  root.addEventListener('submit', (e) => {
    const form = e.target as HTMLFormElement
    if (!['svForm', 'ccForm'].includes(form.id) || !service) return
    e.preventDefault()
    pause()
    if (service.submit(form)) render()
    else if (form.id === 'ccForm')
      el('ccError').textContent = '请使用下方示例中的句式，代号限 1–8 个字。'
    else {
      el('svError').textContent =
        '请输入两个 1–3 位正整数相乘的问题，例如 8 × 8 或 8 台机器每台 8 张卡。'
      const play = root.querySelector('[data-v="sv-play"]')
      if (play && !service.finished()) play.textContent = '自动播放'
    }
  })
  root.addEventListener('change', (e) => {
    const input = e.target as HTMLSelectElement,
      key = input.dataset.key
    if (!key || key === 'own' || key === 'other') return
    message = ''
    const n = Number(input.value)
    if (key.startsWith('sv-')) {
      if (input.closest('form')) return
      pause()
      service?.configure(key.slice(3), n)
    } else if (key.startsWith('post-')) post?.configure(key, n)
    else if (key === 't' || key === 'layer' || key === 'replica' || key === 'direction') f[key] = n
    else if (!job) {
      if (key === 'nodes')
        change({ ...c, nodes: Math.max(0, Math.min(16384, Math.round(n))), linked: false })
      else
        change({
          ...c,
          [key]: key === 'layout' || key === 'chip' ? input.value : n,
          ...(key === 'chip' ? { linked: false } : {}),
        })
    }
    render()
  })
  root.addEventListener('click', (e) => {
    const data = (e.target as Element).closest<HTMLElement>('[data-v]')?.dataset.v
    if (!data) return
    const [action, arg, extra] = data.split(':'),
      n = Number(arg)
    const running = !!timer
    pause()
    message = ''
    if (action.startsWith('sv-') && service) {
      if (action === 'sv-play') {
        if (!running) {
          if (service.finished()) service.seek(0)
          timer = window.setTimeout(serviceLoop, 500)
        }
      } else service.click(action.slice(3), n)
      render()
      return
    }
    switch (action) {
      case 'exit':
        sources.exit()
        return
      case 'guide':
        guide()
        return
      case 'close':
        dialog.close()
        return
      case 'page':
        page = n
        open()
        return
      case 'pt-one':
        post?.run(false)
        break
      case 'pt-play':
        if (!running) timer = window.setTimeout(postLoop, 100)
        break
      case 'pt-next':
        post?.next()
        break
      case 'pt-retry':
        post?.retry(arg === undefined ? undefined : n)
        if (job?.post && !complete(job.post)) {
          job.service = undefined
          service = undefined
          save()
        }
        break
      case 'pt-export':
        post?.download()
        break
      case 'edit':
        if (
          !confirm(
            '重新配置会结束当前作业，清除该作业的预训练和后训练进度及所有检查点，保留集群与专家设置。继续吗？',
          )
        ) {
          render()
          return
        }
        job = null
        post = undefined
        service = undefined
        frame = undefined
        page = 0
        phase = cursor = 0
        save()
        break
      case 'clear':
        change(empty())
        f = focus()
        break
      case 'builder':
        change({ ...empty(), nodes: 1, linked: true, chip: 'H100' })
        break
      case 'campaign': {
        const a = sources.strategy(),
          tp = a.tp,
          pp = Math.max(a.pp, 2)
        change({
          ...reference(),
          nodes: a.gpus / 8,
          chip: 'H100',
          tp,
          pp,
          ep: 64 / tp,
          dp: Math.max(1, a.gpus / tp / pp),
        })
        message = '已复制基地设备。DualPipe 至少需要 PP2，导入后请检查并行组和显存。'
        break
      }
      case 'add':
        change({ ...c, nodes: Math.min(16384, c.nodes + n), linked: false })
        break
      case 'link':
        change({ ...c, linked: !c.linked })
        break
      case 'reference':
      case 'small':
        change(
          action === 'reference'
            ? reference()
            : { ...reference(), nodes: 64, tp: 2, dp: 32, ep: 32, pp: 8, batches: 32 },
        )
        page = 1
        break
      case 'fit': {
        const dp = (c.nodes * 8) / c.tp / c.pp
        if (validConfig({ ...c, dp })) change({ ...c, dp })
        else message = '卡数无法匹配当前 TP 和 PP。请改用整组节点，或减小并行度。'
        break
      }
      case 'overlap':
        change({ ...c, overlap: !c.overlap })
        break
      case 'next':
        if (page === 2 && !errors().length) {
          if (c.layout === 'balance') for (let l = 3; l <= 60; l++) c.maps[l] ??= inspect(c, l).pl.gpu
          job = createJob()
          page = 3
          step(true)
        } else if (page < 2) page++
        break
      case 'rank':
        f.rank = n
        break
      case 'flow':
        f.stage = n
        break
      case 'import': {
        const lab = sources.placement()
        f.layer = lab.layer
        change({ ...c, maps: { ...c.maps, [lab.layer]: lab.map } })
        message = '已载入实验室 L' + lab.layer + ' 的专家位置。训练从初始路由偏置开始。'
        break
      }
      case 'swap': {
        const value = (id: string) =>
          Number(root.querySelector<HTMLSelectElement>('[data-key="' + id + '"]')!.value)
        change(exchange(c, f.layer, value('own'), value('other')))
        break
      }
      case 'undo':
        delete c.maps[f.layer]
        save()
        break
      case 'hot':
      case 'expert': {
        const snap = job ? sample(c, frame ? job.previous : job.state, f.layer) : inspect(c, f.layer)
        if (action === 'hot') f.rank = snap.pl.load.indexOf(Math.max(...snap.pl.load))
        else {
          const first = snap.b.routes.findIndex((r) => r.picks.some((p) => p.id === n))
          if (first < 0) message = '本窗口没有样本选中该专家。'
          else f.t = first
        }
        break
      }
      case 'play':
        if (!running) timer = window.setTimeout(loop, 120)
        break
      case 'one':
        step(true)
        break
      case 'save':
        if (job) {
          checkpoint(job)
          save()
          message = '已保存优化器、路由偏置与训练进度，计入 60 秒。'
        }
        break
      case 'fault':
        if (job) {
          job.outage = true
          save()
        }
        break
      case 'recover':
        if (job) {
          recover(job)
          frame = job.state.round ? simulate(c, job.previous, job.one) : undefined
          save()
          message = '已换机并恢复。执行下一步以重新计算。'
        }
        break
      case 'inspect':
        f.stage = phase === 3 ? 5 : 1
        page = 2
        break
      case 'follow':
        f.direction = n
        f.layer = Number(extra)
        page = 2
        break
      case 'phase':
        phase = n
        break
      case 'event':
        cursor = n
        break
      case 'pair':
        cursor = Math.max(0, frame?.timing.pipeline.events.findIndex((s) => s.jobs.length === 2) ?? 0)
        break
    }
    render()
  })
  function records(): string[] {
    if (job?.post && !complete(job.post)) {
      const stages = job.post.stages
      return [
        `V3 · 当前作业 · ${titles[stages.length - 1]} · ${num(stages.at(-1)!.step)} ${stages.length === 4 ? '组' : '步'}`,
        ...results,
      ]
    }
    if (!job || job.state.seen === target) return results
    return [
      `V3 · 当前作业 · ${num(c.nodes * 8)} 卡 · Step ${num(job.state.step)} · ${num(job.state.seen)} / 14.8T token`,
      ...results,
    ]
  }
  return { open, guide, pause, records }
}

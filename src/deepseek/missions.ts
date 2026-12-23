export const missions = [
  {
    name: '专家部署',
    title: '拆开热点',
    goal: '每卡放 4 个专家，把最忙 GPU 的任务数降到 36 以内。',
    hint: '找出同一卡上的高负载专家。试试把相邻的专家轮流分给同一节点内的 8 张卡。',
    metric: '最忙卡',
    success: '分卡调整成功。专家的总调用次数没有改变。',
  },
  {
    name: 'Token 路由',
    title: '缓解专家过载',
    goal: '保持每个 token 选 8 个专家，让单个专家的最高负载不超过 12。',
    hint: '观察最忙的专家。用小步长多更新几次偏置，再看看选中的专家和最终权重。',
    metric: '最忙专家',
    success: '过载下降了。入选集合变化也可能影响模型输出。',
  },
  {
    name: 'All-to-All',
    title: '节省跨机带宽',
    goal: '全批跨机分发降至 480 份以内，再跟随一次 token 走到合并。',
    hint: '比较不限制节点与最多 4 个节点。发往同一节点的向量能否只传一份？',
    metric: '跨机分发',
    success: '传输预算达标。合并同节点流量可减少跨机重复发送。',
  },
  {
    name: 'DualPipe',
    title: '填满流水线',
    goal: '用 4 段流水线把空闲率降至 5% 以下，同时让配对比串行快至少 25%。',
    hint: '开启重叠，让每一端多注入几份微批，观察填充和排空时间在全步中的占比。',
    metric: '流水线空闲',
    success: '调度达标。多微批能摊薄填充与排空开销，但会改变每步工作量。',
  },
]
type Attempt = {
  score: number
  layer: number
  limit: number
  round: number
  stage: number
  pp: number
  speedup: number
}
export function evaluate(page: number, { score, layer, limit, round, stage, pp, speedup }: Attempt) {
  const baselineMissing =
    (page !== 3 && layer !== 3) || (page === 0 && round > 0) || (page < 2 && limit !== 4)
  const pass =
    !baselineMissing &&
    [score <= 36, score <= 12, score <= 480 && stage === 6, pp === 4 && score < 0.05 && speedup >= 1.25][
      page
    ]
  const message = pass
    ? missions[page].success
    : baselineMissing
      ? '请点「重开本关」返回 L03 标准题，再试一次。'
      : page === 2 && score <= 480
        ? '流量达标了。请把路径播放到最后一步再检查。'
        : '还没达标。' + missions[page].hint
  return { pass, baselineMissing, message }
}

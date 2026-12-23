import { num, percent } from '../../shared/format.ts'
import type { Job } from '../job.ts'
import { target } from '../engine.ts'
import type { Config } from '../plan.ts'
import { features, policy } from './model.ts'
import {
  advancePost,
  blocker,
  complete,
  controls,
  limits,
  nextStage,
  startPost,
  titles,
  type Settings,
} from './progress.ts'
import { postView } from './view.ts'

export function continuation(c: Config, j: Job, save: () => void, finish: (summary: string) => void) {
  const base = j.checkpoint
  if (base.seen !== target || j.outage || j.state.seen !== target)
    throw Error('Missing final pretraining checkpoint')
  const post = (j.post ??= startPost(base))
  const x = features(base)
  const index = () => post.stages.length - 1
  const current = () => post.stages[index()]
  function configure(name: string, value: number) {
    const key = name.slice(5) as keyof Settings
    if (!current().step && Object.hasOwn(controls, key) && controls[key].includes(value)) {
      current().settings[key] = value
      save()
    }
  }
  function run(batch: boolean) {
    const i = index(),
      s = current()
    if (blocker(c, i, s.settings) || s.step === limits[i]) return false
    advancePost(post, x, c, j.rows.at(-1)!.ms, batch && i !== 3 ? 100 : 1)
    save()
    if (complete(post)) {
      const hours =
        (j.checkpoint.seconds + j.overhead + post.stages.reduce((a, b) => a + b.seconds, 0)) / 3600
      const [both, correctOnly, formatOnly] = policy(x, s.net)
      finish(
        `V3 · 最终策略 · 128K → SFT → GRPO · ${num(c.nodes * 8)} 卡 · ${num(Math.round(hours * c.nodes * 8))} GPU·h · 格式奖励权重 ${percent(s.settings.style)} · 数值正确 ${percent(both + correctOnly)} · 格式合规 ${percent(both + formatOnly)} · KL ${s.group!.kl.toFixed(4)}`,
      )
    }
    return s.step < limits[i]
  }
  function retry(i = index()) {
    if (
      i < 0 ||
      i > index() ||
      !confirm('从「' + titles[i] + '」的起点重试？当前和后续阶段的进度将被替换，预训练检查点会保留。')
    )
      return
    const settings = post.stages[i].settings
    post.stages.length = i
    if (i === 0) post.stages = startPost(base).stages
    else nextStage(post)
    current().settings = { ...settings }
    save()
  }
  function download() {
    if (!complete(post)) return
    const blob = new Blob(
      [
        JSON.stringify({
          format: 'ModelTrainer-V3-teaching-v1',
          config: c,
          pretrainStep: base.step,
          pretrainTokens: base.seen,
          context: 131072,
          parameters: current().net,
          bias: base.bias,
          stages: post.stages,
        }),
      ],
      { type: 'application/json' },
    )
    const link = document.createElement('a')
    link.download = 'ModelTrainer-V3-128K-GRPO.json'
    link.href = URL.createObjectURL(blob)
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  function render(body: HTMLElement, playing: boolean) {
    body.innerHTML = postView(c, j, post, x, playing)
    body
      .querySelectorAll<HTMLSelectElement>('#ptLab select')
      .forEach((el) => (el.disabled = playing || !!current().step))
  }
  return {
    render,
    run,
    retry,
    download,
    configure,
    next: () => {
      nextStage(post)
      save()
    },
  }
}

import { factors, nextToken, type Model } from '../engine.ts'

export const systemText =
  '你是训练基地的值班助手。请用中文简洁回答，按用户提供的数字计算集群规模，使用统一的答案格式，并在当前会话中记住用户的代号。'
export const people = ['小林', '阿岚', '小周', '小宁', '阿夏', '小齐']
export const options = {
  cache: [2, 1, 0],
  layout: [0, 1, 2],
  size: [8, 16, 32],
  quota: [256, 384, 768, 1536],
  window: [112, 160, 224],
  users: [2, 3, 6],
}
export type Settings = Record<keyof typeof options, number>
export type Message = { user: number; text: string; wave: number }
export type Turn = Message & {
  id: number
  answer: string
  input: number
  tokens: string[]
  publicLength: number
  publicEnd: number
  included: number[]
  removed: number[]
  recalled: boolean
  split: boolean
}
export function scenario(users: number) {
  const names = ['青松', '海星', '琥珀', '月白', '云杉', '星河']
  const prompts = [
    (i: number) => '我的代号是' + names[i],
    (i: number) => 8 + i + ' 台机器，每台 8 张卡，共有多少张？',
    () => '再乘 2',
    () => '我的代号是什么？',
  ]
  return prompts.flatMap((ask, wave) =>
    names.slice(0, users).map((_, user) => ({ user, text: ask(user), wave })),
  )
}
const recall = /^我的代号是(什么|多少|？|\?)/
const nameOf = (text: string) =>
  !recall.test(text) && text.match(/^我的代号是([\p{L}\p{N}]{1,8})[。！!]?$/u)?.[1]
const multiply = (text: string) => text.match(/^再乘以?\s*([1-9]\d{0,2})(?:[？?。])?$/)
export const supported = (text: string) =>
  !!(nameOf(text) || recall.test(text) || factors(text) || multiply(text))
function answer(text: string, history: Turn[], model: Model) {
  if (nameOf(text)) return '记住了。'
  if (recall.test(text)) {
    const prior = history
      .slice()
      .reverse()
      .find((t) => nameOf(t.text))
    return prior ? '你的代号是' + nameOf(prior.text) + '。' : '当前上下文没有代号。'
  }
  const follow = multiply(text)
  const last = history.at(-1)?.answer.match(/\d+/)?.[0]
  if (follow && !last) return '没有上次的数值。'
  const [a, b] = follow ? [Number(last), Number(follow[1])] : factors(text)!
  const correct = String(a * b),
    wrong = String(b === 1 ? a + 1 : a)
  const choices = ['答案：' + correct, correct, '答案：' + wrong, wrong]
  let out = ''
  while (out.length < 18) {
    const { emitted } = nextToken(choices, model.dist, out, 0, 0, 0)
    if (emitted === 'EOS') break
    out += emitted
  }
  return out
}
const exchange = (t: Turn) => ['<user>', ...t.text, '<assistant>', ...t.answer, '<end>']
export function buildTurns(
  messages: Message[],
  system: string,
  config: Settings,
  model: Model,
  split: boolean,
) {
  const turns: Turn[] = []
  for (const msg of messages) {
    const { user, text } = msg
    const history = turns.filter((t) => t.user === user)
    const kept = history.slice()
    const tag = Array.from('用户' + people[user] + '。')
    const header = ['<system>', ...(config.layout === 1 ? tag : []), ...system, '<end>']
    const prefix = [...header, ...(config.layout === 2 ? tag : [])]
    const query = ['<user>', ...text, '<assistant>']
    while (kept.length && prefix.length + kept.flatMap(exchange).length + query.length > config.window)
      kept.shift()
    const input = [...prefix, ...kept.flatMap(exchange), ...query]
    const result = answer(text, kept, model)
    turns.push({
      ...msg,
      id: turns.length,
      answer: result,
      input: input.length,
      tokens: [...input, ...result, '<end>'],
      publicLength: config.layout === 1 ? 0 : header.length,
      publicEnd: prefix.length,
      included: kept.map((t) => t.id),
      removed: history.slice(0, history.length - kept.length).map((t) => t.id),
      recalled: recall.test(text) && result.startsWith('你的代号是'),
      split,
    })
  }
  return turns
}

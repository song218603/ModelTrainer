import { num } from '../../shared/format.ts'
import { anchor, type Shape } from './model.ts'
export const seq = (n: number) => Array.from({ length: n }, (_, i) => i)
export const fmt = (x: number) =>
  x === -Infinity
    ? '−∞'
    : x === 0
      ? '0'
      : Math.abs(x) < 0.0001
        ? x.toExponential(2)
        : String(+x.toFixed(5))
export const bytes = (n: number) => {
  const i = n >= 1073741824 ? 3 : n >= 1048576 ? 2 : n >= 1024 ? 1 : 0
  return num(+(n / 1024 ** i).toFixed(3)) + ' ' + ['B', 'KiB', 'MiB', 'GiB'][i]
}
export const range = (start: number, len: number, n: number) =>
  start + '–' + (Math.min(n, start + len) - 1)
export const button = (action: string, text: string, on = false, disabled = false) =>
  `<button data-fa="${action}" class="${on ? 'on' : ''}" ${disabled ? 'disabled' : ''}>${text}</button>`
export const select = (key: string, label: string, value: number, opts: number[], titles?: string[]) =>
  `<label>${label}<select data-fopt="${key}">${opts.map((n, i) => `<option value="${n}" ${n === value ? 'selected' : ''}>${titles?.[i] ?? n}</option>`).join('')}</select></label>`
export function shapeFields(c: Shape, strong: boolean) {
  const a = anchor(c.n)
  return `${select('n', '序列 N', c.n, [16, 32, 45, 48, 64, 96, 128, 256])}${select('d', '头维 d', c.d, [16, 32, 64, 128])}${select('br', 'Q 行 Br', c.br, [16, 32, 64])}${select('bc', 'KV 行 Bc', c.bc, [16, 32, 64])}
 ${select('causal', '可见范围', +c.causal, [1, 0], ['因果遮罩', '双向注意力'])}
 ${select('strong', '合成输入', +strong, [1, 0], [`K${a.key} 匹配 Q${a.query}`, '原始随机值'])}`
}
export function transport(steps: string[], phase: number, step: number, last: number, playing: boolean) {
  return `<div class="faPlayer">
 ${button('first', '从头')}${button('prev', '上一步', false, !step)}${button('play', playing ? 'Ⅱ 暂停' : '▶ 播放', true)}${button('next', '下一步', false, step === last)}${button('last', '结果')}
 <input type="range" data-fa-time min="0" max="${last}" value="${step}" aria-label="回放步骤"><small>${step + 1} / ${last + 1}</small></div>
 <div class="faSteps">${steps.map((x, i) => button('phase:' + i, `<small>0${i + 1}</small> ${x}`, phase === i)).join('')}</div>`
}

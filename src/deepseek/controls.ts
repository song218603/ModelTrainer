export const eName = (n: number) => 'E' + String(n).padStart(3, '0')
export const n3 = (n: number) => n.toFixed(3)
export const btn = (id: string, label: string, on = false) =>
  '<button data-ds="' + id + '" aria-pressed="' + on + '">' + label + '</button>'
export const metric = (label: string, v: string | number) =>
  '<div><small>' + label + '</small><b>' + v + '</b></div>'
export const options = (id: string, label: string, items: (number | string)[], val: number | string) =>
  '<label>' +
  label +
  '<select id="' +
  id +
  '">' +
  items.map((n) => '<option ' + (n === val ? 'selected' : '') + '>' + n + '</option>').join('') +
  '</select></label>'
const samples = [
  '深',
  '度',
  '学',
  '习',
  '让',
  '模',
  '型',
  '看',
  '懂',
  '不',
  '同',
  '语',
  '言',
  '。',
  '今',
  '天',
]
export const tName = (t: number) =>
  'T' + String(t).padStart(3, '0') + ' · ' + samples[t % samples.length]

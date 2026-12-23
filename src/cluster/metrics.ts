import { $ } from '../shared/dom.ts'
import { sample, statusNames, colors, type Sample } from './simulation.ts'

const gauges = [
  ['memory', '显存占用', 'memory-stick', '#589fff', '/ 80 GB', 80],
  ['temp', '温度', 'thermometer', '#ffb45d', '°C', 100],
  ['power', '功耗', 'zap', '#aa90ff', '/ 700 W', 700],
] as const

const unit = (v: number | string, label: string) => v + '<small>' + label + '</small>'
export const dot = (index: number) => '<b style="--tone:' + colors[index] + '"></b>' + statusNames[index]

export function mountGauges() {
  $('gauges').innerHTML = gauges
    .map(
      ([key, label, icon, color]) =>
        `<div class="gauge"><div class="row"><span><i data-lucide="${icon}"></i>${label}</span><strong id="stat-${key}"></strong></div><div class="track"><div id="bar-${key}" style="background:${color}"></div></div></div>`,
    )
    .join('')
}
export function renderMetrics(samples: Sample[], selected: number, seconds: number, layer: number) {
  const s = samples[selected]
  const total = (key: 'memory' | 'power' | 'util') => samples.reduce((n, s) => n + s[key], 0)

  $('op').textContent = s.op

  $('status').innerHTML = dot(s.status)
  $('util').innerHTML = unit(s.util, '%')

  $('avg').innerHTML = unit((total('util') / 64).toFixed(1), '%')
  $('mem').innerHTML = unit((total('memory') / 1000).toFixed(2), 'TB')
  $('power').innerHTML = unit((total('power') / 1000).toFixed(1), 'kW')
  const trace = Array.from({ length: 61 }, (_, i) =>
    [5 * i, (89 - sample(selected, seconds - 60 + i).util * 0.88).toFixed(2)].join(' '),
  ).join(' L')
  $('line').setAttribute('d', 'M' + trace)
  $('area').setAttribute('d', 'M' + trace + ' V90 H0 Z')
  for (const [key, , , , label, max] of gauges) {
    $('stat-' + key).innerHTML = unit(key === 'memory' ? s[key].toFixed(1) : s[key], label)
    $('bar-' + key).style.width = (s[key] / max) * 100 + '%'
  }
  $('legend').innerHTML =
    layer === 0
      ? statusNames
          .map(
            (_, i) => '<span>' + dot(i) + ' ' + samples.filter((s) => s.status === i).length + '</span>',
          )
          .join('')
      : ['', '0%', '48 GB', '45°C'][layer] +
        '<i style="background:linear-gradient(to right,' +
        (layer === 3 ? '#986e0b,#ff5748' : '#0b3f98,#3ef0a6') +
        ')"></i>' +
        ['', '100%', '80 GB', '80°C'][layer]
}

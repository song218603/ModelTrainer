import { readFileSync, writeFileSync } from 'node:fs'
import { ok } from 'node:assert/strict'

const read = (path) => readFileSync(path, 'utf8')
const image = (name) =>
  'data:image/svg+xml;base64,' + readFileSync('dist/' + name + '.svg').toString('base64')
const notices = read('public/DualPipe-LICENSE.txt') + '\n' + read('node_modules/lucide/LICENSE')
const html = read('dist/index.html')
  .replace(
    /<link rel="stylesheet" crossorigin href="(\/assets\/[^"]+)">/g,
    (_, path) => '<style>' + read('dist' + path) + '</style>',
  )
  .replace(/<script type="module" crossorigin src="(\/assets\/[^"]+)"><\/script>/g, (_, path) => {
    const js = read('dist' + path).replace(/<\/script/gi, '<\\/script')
    return '<script type="module">/*\n' + notices + '\n*/\n' + js + '</script>'
  })
  .replaceAll('"/logo.svg"', '"' + image('logo') + '"')
  .replaceAll('"/mentor.svg"', '"' + image('mentor') + '"')
if (/(src|href)="\/(assets|logo)/.test(html) || !html.includes('<script type="module">')) {
  throw new Error('Unexpected build layout. Check Vite output before distributing the portable page.')
}
writeFileSync('dist/ModelTrainer.html', html)
writeFileSync('docs/index.html', html)
const guide = read('src/app/handbook.html')
writeFileSync('docs/guide.html', guide)
ok(read('docs/index.html') === read('dist/ModelTrainer.html'), 'Portable pages differ')
ok(read('docs/guide.html') === guide, 'Guide copy differs')

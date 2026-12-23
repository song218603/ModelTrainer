import { readFileSync, writeFileSync } from 'node:fs'

const read = (path) => readFileSync(path, 'utf8')
const logo = 'data:image/svg+xml;base64,' + readFileSync('dist/logo.svg').toString('base64')
const notices = ['lucide'].map((pkg) => read('node_modules/' + pkg + '/LICENSE')).join('\n')
const html = read('dist/index.html')
  .replace(
    /<link rel="stylesheet" crossorigin href="(\/assets\/[^"]+)">/g,
    (_, path) => '<style>' + read('dist' + path) + '</style>',
  )
  .replace(/<script type="module" crossorigin src="(\/assets\/[^"]+)"><\/script>/g, (_, path) => {
    const js = read('dist' + path).replace(/<\/script/gi, '<\\/script')
    return '<script type="module">/*\n' + notices + '\n*/\n' + js + '</script>'
  })
  .replaceAll('"/logo.svg"', '"' + logo + '"')
if (/(src|href)="\/(assets|logo)/.test(html) || !html.includes('<script type="module">')) {
  throw new Error('Unexpected build layout. Check Vite output before distributing the portable page.')
}
writeFileSync('dist/ModelTrainer.html', html)
writeFileSync('docs/index.html', html)

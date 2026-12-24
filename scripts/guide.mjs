import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const chrome =
  process.env.CHROME_PATH ||
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(existsSync)
if (!chrome) throw Error('Set CHROME_PATH to a Chrome executable')
const source = resolve('src/app/handbook.html')
const html = readFileSync(source, 'utf8')
if (!/@page\s*{\s*size:\s*A4/i.test(html) || !/print-color-adjust:\s*exact/.test(html))
  throw Error('Expected A4 and exact print colors')
const temp = mkdtempSync(join(tmpdir(), 'modeltrainer-pdf-'))
try {
  const file = join(temp, 'guide.pdf')
  execFileSync(
    chrome,
    [
      '--headless',
      '--user-data-dir=' + join(temp, 'profile'),
      '--no-pdf-header-footer',
      '--print-to-pdf=' + file,
      pathToFileURL(source).href,
    ],
    { windowsHide: true, timeout: 60000 },
  )
  copyFileSync(file, 'docs/guide.pdf')
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
}

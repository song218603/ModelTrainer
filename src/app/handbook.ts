import { $ } from '../shared/dom.ts'
import bookHtml from './handbook.html?raw'

export function mountHandbook() {
  const book = $('book') as HTMLDialogElement
  function open() {
    const reader = $('reader') as HTMLIFrameElement
    if (!reader.srcdoc) {
      reader.onload = () => {
        const doc = reader.contentDocument
        doc?.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach(
          (a) =>
            (a.onclick = (event) => {
              event.preventDefault()
              doc.getElementById(a.getAttribute('href')!.slice(1))?.scrollIntoView()
            }),
        )
      }
      reader.srcdoc = bookHtml
    }
    book.showModal()
  }
  $('shutBook').onclick = () => book.close()

  $('readBook').onclick = open
  return open
}

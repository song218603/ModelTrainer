export const $ = (id: string) => document.getElementById(id)!
export const setText = (id: string, value: string) => {
  $(id).textContent = value
}
export const within = (root: HTMLElement) => (id: string) => root.querySelector<HTMLElement>('#' + id)!

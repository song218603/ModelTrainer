export const pad = (n: number) => String(n).padStart(2, '0')
export const num = (n: number) => n.toLocaleString('en-US')
export const percent = (ratio: number) => (ratio * 100).toFixed(1) + '%'

export const short = (rate: number) =>
  rate >= 1e6 ? (rate / 1e6).toFixed(2) + 'M' : (rate / 1000).toFixed(1) + 'K'
export const sec = (ms: number) => (ms / 1000).toFixed(2) + ' s'

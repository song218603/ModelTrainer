// One logical page spans the MLA cache of all 61 layers, as in the single-request view.
export class Pages {
  size: number
  owner: number[]
  free: number[]
  tables = new Map<number, number[]>()
  valid = new Map<number, number>()
  guard: number
  allocated = 0
  returned = 0
  peak = 0
  waste = 0
  data: Float32Array
  added: number[] = []
  freed: number[] = []
  begin() {
    this.added = []
    this.freed = []
  }
  // Ordinary pressure tests have no prefix reuse. Chat pools override both hooks.
  match(_id: number) {
    return 0
  }
  publish() {}
  constructor(tokens: number, size: number, maxLength: number) {
    this.size = size
    this.data = new Float32Array(tokens)
    this.owner = Array(tokens / size).fill(-1)
    this.free = this.owner.map((_, i) => this.owner.length - 1 - i)
    this.guard = Math.ceil(maxLength / size)
    if (this.guard > this.owner.length) throw Error('KV quota too small for one request')
  }
  grow(id: number, tokens: number, source?: Pages) {
    const table = this.tables.get(id) ?? []
    const old = this.valid.get(id) ?? 0
    if (tokens < old || tokens > this.guard * this.size) throw Error('Invalid KV length')
    const need = Math.ceil(tokens / this.size) - table.length
    // Maintain enough slack for the oldest holder to finish even if all others stall.
    const first = this.tables.keys().next().value
    const keep = first === undefined || first === id ? 0 : this.guard - this.tables.get(first)!.length
    if (this.free.length - need < keep) return false
    for (let j = 0; j < need; j++) {
      const block = this.free.pop()!
      table.push(block)
      this.owner[block] = id
      this.added.push(block)
    }
    // One synthetic latent per position. Handoffs copy values through the source page table.
    for (let pos = old; pos < tokens; pos++) {
      const block = table[Math.floor(pos / this.size)]
      this.data[block * this.size + (pos % this.size)] = source
        ? source.read(id, pos)
        : Math.sin((id + 1) * 37 + pos * 0.79)
    }
    this.tables.set(id, table)
    this.valid.set(id, tokens)
    this.waste += need * this.size - (tokens - old)
    this.allocated += need
    this.peak = Math.max(this.peak, this.owner.length - this.free.length)
    return true
  }
  // Truncate an uncommitted, private verification tail. A retained partial page
  // remains owned by this request and only its valid prefix can be addressed.
  truncate(id: number, length: number) {
    const table = this.tables.get(id),
      old = this.valid.get(id)
    if (!table || old === undefined || !Number.isInteger(length) || length < 0 || length > old)
      throw Error('Invalid KV rollback')
    const removed = table.splice(Math.ceil(length / this.size))
    for (const block of removed.reverse()) {
      this.owner[block] = -1
      this.free.push(block)
      this.freed.push(block)
    }
    this.returned += removed.length
    this.waste += old - length - removed.length * this.size
    this.valid.set(id, length)
    return removed
  }
  address(id: number, pos: number) {
    const length = this.valid.get(id) ?? 0
    if (pos < 0 || pos >= length) throw Error('Position outside KV cache')
    return { block: this.tables.get(id)![Math.floor(pos / this.size)], offset: pos % this.size }
  }
  read(id: number, pos: number) {
    const { block, offset } = this.address(id, pos)
    return this.data[block * this.size + offset]
  }
  attention(id: number) {
    const length = this.valid.get(id)!
    const query = this.read(id, length - 1)
    const mass = this.tables.get(id)!.map(() => 0)
    let total = 0,
      out = 0
    for (let pos = 0; pos < length; pos++) {
      const kv = this.read(id, pos)
      const weight = Math.exp(query * kv)
      mass[Math.floor(pos / this.size)] += weight
      total += weight
      out += weight * kv
    }
    return { mass: mass.map((x) => x / total), value: out / total }
  }
  release(id: number) {
    const table = this.tables.get(id)!
    for (const block of table) {
      this.owner[block] = -1
      this.free.push(block)
      this.freed.push(block)
    }
    this.returned += table.length
    this.waste -= table.length * this.size - this.valid.get(id)!
    this.tables.delete(id)
    this.valid.delete(id)
  }
}

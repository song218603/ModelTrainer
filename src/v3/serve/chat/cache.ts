import { Pages } from '../batch/pages.ts'
import type { Turn, Settings } from './conversation.ts'

type Block = { key: string; creator: number; page: number; refs: Set<number> }
type Event = {
  type: '命中' | '共享' | '淘汰' | '保留' | '回收' | '解除'
  id: number
  block: number
  creator: number
  page: number
  refs: number
}
export class PrefixPool extends Pages {
  blocks = new Map<number, Block>()
  index = new Map<string, number>()
  idle = new Set<number>()
  events: Event[] = []
  hits = new Map<number, number[]>()
  evictions = 0
  peakRefs = 0
  turns: Turn[]
  config: Settings
  preOnly: boolean
  constructor(turns: Turn[], config: Settings, preOnly: boolean) {
    super(config.quota, config.size, config.quota)
    this.turns = turns
    this.config = config
    this.preOnly = preOnly
  }
  override begin() {
    super.begin()
    this.events = []
  }
  clearIdle() {
    if (this.tables.size) throw Error('Cannot flush active requests')
    for (const b of this.idle) {
      this.blocks.delete(b)
      this.free.push(b)
      this.returned++
    }
    this.idle.clear()
    this.index.clear()
  }
  private event(type: Event['type'], id: number, block: number) {
    const { creator, page, refs } = this.blocks.get(block)!
    this.events.push({ type, id, block, creator, page, refs: refs.size })
  }
  // Compare exact token sequences including role boundaries. Private pages are namespaced.
  private key(id: number, page: number) {
    const t = this.turns[id],
      end = (page + 1) * this.size
    const scope = this.config.cache === 2 && end <= t.publicLength ? 'system' : t.user
    return JSON.stringify([scope, ...t.tokens.slice(0, end)])
  }
  private lookup(id: number) {
    const result: number[] = []
    if (!this.config.cache || this.tables.has(id)) return result
    const limit = this.turns[id].input - (this.preOnly || !this.turns[id].split ? 1 : 0)
    for (let i = 0; (i + 1) * this.size <= limit; i++) {
      const block = this.index.get(this.key(id, i))
      if (block === undefined) break
      result.push(block)
    }
    return result
  }
  override match(id: number) {
    return this.lookup(id).length * this.size
  }
  private capacity(id: number) {
    const t = this.turns[id]
    return Math.ceil((this.preOnly ? t.input : t.tokens.length - 1) / this.size)
  }
  // Reserve growth for admitted sequences without allocating physical pages in advance.
  private admits(id: number, matched: number[]) {
    let need = this.capacity(id) - matched.length
    for (const b of matched) if (this.idle.has(b)) need++
    for (const [active, table] of this.tables) need += this.capacity(active) - table.length
    return need <= this.free.length + this.idle.size
  }
  private allocate(id: number, page: number) {
    let b = this.free.pop()
    if (b === undefined) {
      b = this.idle.values().next().value!
      const old = this.blocks.get(b)!
      if (old.refs.size) throw Error('Cannot evict an active page')
      this.event('淘汰', id, b)
      this.evictions++
      this.index.delete(old.key)
      this.idle.delete(b)
    }
    this.blocks.set(b, { key: '', creator: id, page, refs: new Set([id]) })
    this.owner[b] = id
    this.added.push(b)
    this.allocated++
    return b
  }
  override grow(id: number, tokens: number, source?: Pages) {
    let table = this.tables.get(id)
    if (!table) {
      table = this.lookup(id)
      if (!this.admits(id, table)) return false
      this.hits.set(id, table.slice())
      for (const b of table) {
        const entry = this.blocks.get(b)!
        entry.refs.add(id)
        this.peakRefs = Math.max(this.peakRefs, entry.refs.size)
        this.idle.delete(b)
        this.owner[b] = entry.refs.values().next().value!
        this.event(entry.refs.size > 1 ? '共享' : '命中', id, b)
      }
      this.tables.set(id, table)
      this.valid.set(id, table.length * this.size)
    }
    const old = this.valid.get(id)!
    if (tokens < old || tokens > this.capacity(id) * this.size)
      throw Error('Invalid conversation KV length')
    const before = table.length
    while (table.length * this.size < tokens) table.push(this.allocate(id, table.length))
    for (let pos = old; pos < tokens; pos++) {
      const b = table[Math.floor(pos / this.size)]
      const token = this.turns[id].tokens[pos]
      const previous = pos
        ? this.data[table[Math.floor((pos - 1) / this.size)] * this.size + ((pos - 1) % this.size)]
        : 0
      this.data[b * this.size + (pos % this.size)] = source
        ? source.read(id, pos)
        : Math.sin(token.codePointAt(0)! + previous * 0.65 + pos * 0.11)
    }
    this.valid.set(id, tokens)
    this.waste += (table.length - before) * this.size - (tokens - old)
    this.peak = Math.max(this.peak, this.blocks.size)
    return true
  }
  // Never hit a page still being produced in the same scheduler iteration.
  override publish() {
    if (!this.config.cache) return
    for (const [id, table] of this.tables) {
      const full = Math.floor(this.valid.get(id)! / this.size)
      for (let page = 0; page < full; page++) {
        const b = table[page],
          entry = this.blocks.get(b)!
        if (entry.key) continue
        const key = this.key(id, page)
        if (this.index.has(key)) continue
        entry.key = key
        this.index.set(key, b)
      }
    }
  }
  override release(id: number) {
    const table = this.tables.get(id)!
    this.waste -= table.length * this.size - this.valid.get(id)!
    // Descendants go first so equally recent short prefixes survive longer.
    for (const b of table.slice().reverse()) {
      const entry = this.blocks.get(b)!
      entry.refs.delete(id)
      this.owner[b] = entry.refs.values().next().value ?? -1
      if (entry.refs.size) this.event('解除', id, b)
      else if (entry.key) {
        this.idle.add(b)
        this.event('保留', id, b)
      } else {
        this.event('回收', id, b)
        this.free.push(b)
        this.blocks.delete(b)
        this.freed.push(b)
        this.returned++
      }
    }
    this.valid.delete(id)
    this.tables.delete(id)
  }
}

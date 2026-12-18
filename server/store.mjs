export class MemoryStore {
  #items = new Map();
  key(pk, sk) { return JSON.stringify([pk, sk]); }
  async get(pk, sk) { return structuredClone(this.#items.get(this.key(pk, sk))); }
  async query(pk, prefix, limit = Infinity, after) {
    return structuredClone([...this.#items.values()].filter(item => item.pk === pk && item.sk.startsWith(prefix) && (!after || item.sk < after))
      .sort((a, b) => b.sk.localeCompare(a.sk)).slice(0, limit));
  }
  async due(queue, cutoff, limit) {
    return structuredClone([...this.#items.values()].filter(item => item.queue === queue && item.due <= cutoff)
      .sort((a, b) => a.due - b.due).slice(0, limit));
  }
  async write(operations) {
    for (const { item, expected } of operations) {
      const current = this.#items.get(this.key(item.pk, item.sk));
      if (expected === null && current) return false;
      if (typeof expected === 'number' && current?.rev !== expected) return false;
    }
    for (const { item, remove } of operations) {
      const key = this.key(item.pk, item.sk);
      if (remove) this.#items.delete(key);
      else this.#items.set(key, structuredClone(item));
    }
    return true;
  }
}

export const put = (item, expected) => ({ item, expected });
export const del = (item, expected) => ({ item, expected, remove: true });

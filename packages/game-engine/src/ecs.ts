/**
 * Minimal data-oriented ECS. Entities are integers; each component type has its own store.
 * Queries iterate in ascending entity id, which keeps simulation order deterministic.
 */
export type Entity = number;

export type ComponentType<T> = { readonly id: number; readonly name: string; readonly __type?: T };

let nextComponentId = 0;
export function defineComponent<T>(name: string): ComponentType<T> {
  return { id: nextComponentId++, name };
}

export class World {
  private nextEntity = 1;
  private alive = new Set<Entity>();
  private stores = new Map<number, Map<Entity, unknown>>();

  create(): Entity {
    const e = this.nextEntity++;
    this.alive.add(e);
    return e;
  }

  destroy(e: Entity): void {
    if (!this.alive.delete(e)) return;
    for (const store of this.stores.values()) store.delete(e);
  }

  isAlive(e: Entity): boolean {
    return this.alive.has(e);
  }

  get entityCount(): number {
    return this.alive.size;
  }

  add<T>(e: Entity, c: ComponentType<T>, data: T): this {
    if (!this.alive.has(e)) throw new Error(`entity ${e} is not alive`);
    this.store(c).set(e, data);
    return this;
  }

  remove<T>(e: Entity, c: ComponentType<T>): void {
    this.store(c).delete(e);
  }

  get<T>(e: Entity, c: ComponentType<T>): T | undefined {
    return this.store(c).get(e) as T | undefined;
  }

  has<T>(e: Entity, c: ComponentType<T>): boolean {
    return this.store(c).has(e);
  }

  /** Entities having every listed component, ascending by id. */
  query(...cs: ComponentType<unknown>[]): Entity[] {
    if (cs.length === 0) return [...this.alive].sort((a, b) => a - b);
    const stores = cs.map((c) => this.store(c)).sort((a, b) => a.size - b.size);
    const [smallest, ...rest] = stores;
    const out: Entity[] = [];
    for (const e of smallest!.keys()) if (rest.every((s) => s.has(e))) out.push(e);
    return out.sort((a, b) => a - b);
  }

  private store<T>(c: ComponentType<T>): Map<Entity, T> {
    let s = this.stores.get(c.id);
    if (!s) this.stores.set(c.id, (s = new Map()));
    return s as Map<Entity, T>;
  }
}

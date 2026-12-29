/**
 * Minimal, typed EventEmitter — zero dependencies, no Node.js built-in required.
 * Works in browser, Deno, Bun, edge runtimes, and Node.
 */
export type ListenerMap = Record<string, unknown[]>;

type Listener<Args extends unknown[]> = (...args: Args) => void;

export class TypedEmitter<Events extends ListenerMap> {
  private readonly _listeners = new Map<keyof Events, Set<Listener<any>>>();
  // once() registers a wrapper; this maps it back so off() can be given the listener itself
  private readonly _onceOf = new WeakMap<Listener<any>, Listener<any>>();

  on<K extends keyof Events>(event: K, listener: Listener<Events[K]>): this {
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event)!.add(listener);
    return this;
  }

  once<K extends keyof Events>(event: K, listener: Listener<Events[K]>): this {
    const wrapper: Listener<Events[K]> = (...args) => {
      this.off(event, wrapper);
      listener(...args);
    };
    this._onceOf.set(wrapper, listener);
    return this.on(event, wrapper);
  }

  off<K extends keyof Events>(event: K, listener: Listener<Events[K]>): this {
    const set = this._listeners.get(event);
    if (!set) return this;
    // As in Node's EventEmitter, the most recently added registration goes, by on() or once()
    let last: Listener<any> | undefined;
    for (const fn of set) if (fn === listener || this._onceOf.get(fn) === listener) last = fn;
    if (last) set.delete(last);
    return this;
  }

  emit<K extends keyof Events>(event: K, ...args: Events[K]): boolean {
    const set = this._listeners.get(event);
    if (!set || set.size === 0) return false;
    // Only the listeners there when emit() began, as in Node: one added or removed by a listener
    // takes effect from the next emit, so a listener that adds itself again doesn't loop forever
    for (const fn of [...set]) fn(...args);
    return true;
  }

  removeAllListeners<K extends keyof Events>(event?: K): this {
    if (event === undefined) this._listeners.clear();
    else this._listeners.delete(event);
    return this;
  }

  listenerCount<K extends keyof Events>(event: K): number {
    return this._listeners.get(event)?.size ?? 0;
  }
}

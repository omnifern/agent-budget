"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TypedEmitter = void 0;
class TypedEmitter {
    constructor() {
        this._listeners = new Map();
        // once() registers a wrapper; this maps it back so off() can be given the listener itself
        this._onceOf = new WeakMap();
    }
    on(event, listener) {
        if (!this._listeners.has(event))
            this._listeners.set(event, new Set());
        this._listeners.get(event).add(listener);
        return this;
    }
    once(event, listener) {
        const wrapper = (...args) => {
            this.off(event, wrapper);
            listener(...args);
        };
        this._onceOf.set(wrapper, listener);
        return this.on(event, wrapper);
    }
    off(event, listener) {
        const set = this._listeners.get(event);
        if (!set)
            return this;
        // As in Node's EventEmitter, the most recently added registration goes, by on() or once()
        let last;
        for (const fn of set)
            if (fn === listener || this._onceOf.get(fn) === listener)
                last = fn;
        if (last)
            set.delete(last);
        return this;
    }
    emit(event, ...args) {
        const set = this._listeners.get(event);
        if (!set || set.size === 0)
            return false;
        // Only the listeners there when emit() began, as in Node: one added or removed by a listener
        // takes effect from the next emit, so a listener that adds itself again doesn't loop forever
        for (const fn of [...set])
            fn(...args);
        return true;
    }
    removeAllListeners(event) {
        if (event === undefined)
            this._listeners.clear();
        else
            this._listeners.delete(event);
        return this;
    }
    listenerCount(event) {
        return this._listeners.get(event)?.size ?? 0;
    }
}
exports.TypedEmitter = TypedEmitter;
//# sourceMappingURL=emitter.js.map
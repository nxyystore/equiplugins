export interface RecordBase {
    id: number;
    at: number;
}

export type Subscriber<T> = (item: T) => void;

/**
 * Ring buffer with monotonic ids. Ids stay stable while everything else can be
 * evicted, so an agent can page through entries and still address them later.
 */
export class Recorder<T extends RecordBase> {
    private items: T[] = [];
    private nextId = 1;
    private capValue: number;
    private readonly listeners = new Set<Subscriber<T>>();

    constructor(cap = 1000) {
        this.capValue = Math.max(1, Math.floor(cap));
    }

    get size(): number {
        return this.items.length;
    }

    get cap(): number {
        return this.capValue;
    }

    get lastId(): number {
        return this.nextId - 1;
    }

    get firstId(): number {
        return this.items.length ? this.items[0].id : this.nextId;
    }

    setCap(cap: number): void {
        this.capValue = Math.max(1, Math.floor(cap));
        this.trim();
    }

    add(item: Omit<T, "id" | "at"> & { at?: number }): T {
        const record = { ...item, id: this.nextId++, at: item.at ?? Date.now() } as T;
        this.items.push(record);
        this.trim();
        for (const listener of [...this.listeners]) {
            try {
                listener(record);
            } catch {
                // A broken subscriber must never take the client down.
            }
        }
        return record;
    }

    all(): readonly T[] {
        return this.items;
    }

    get(id: number): T | undefined {
        return this.items.find(item => item.id === id);
    }

    recent(limit: number): T[] {
        return this.items.slice(Math.max(0, this.items.length - Math.max(0, limit)));
    }

    clear(): void {
        this.items = [];
    }

    subscribe(listener: Subscriber<T>): () => void {
        this.listeners.add(listener);
        return () => void this.listeners.delete(listener);
    }

    private trim(): void {
        if (this.items.length > this.capValue) {
            this.items.splice(0, this.items.length - this.capValue);
        }
    }
}

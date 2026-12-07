export interface ExperimentEntry {
    id: string;
    bucket: number | string;
    type?: number | string;
    revision?: number | string;
    description?: string;
    source: string;
}

const EXPERIMENT_KEY = /experiment/i;

function asId(value: unknown): string | undefined {
    if (typeof value === "string" && value) return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return undefined;
}

function asBucket(value: unknown): number | string | undefined {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value) return value;
    return undefined;
}

function readEntry(raw: unknown, source: string): ExperimentEntry | undefined {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    const item = raw as Record<string, unknown>;
    const id = asId(item.id ?? item.hash ?? item.experiment ?? item.name ?? item.key);
    const bucket = asBucket(item.bucket ?? item.bucketId ?? item.bucket_id ?? item.variant);
    if (!id || bucket === undefined) return undefined;

    return {
        id,
        bucket,
        type: (item.type as number | string) ?? undefined,
        revision: (item.revision as number | string) ?? undefined,
        description: typeof item.description === "string" ? item.description.slice(0, 300) : undefined,
        source
    };
}

/**
 * Discord sends experiment assignments inside gateway payloads under a few
 * different key shapes (`experiments`, `user_experiments`, ...). This walks the
 * parsed payload, collects every array under an `*experiment*` key and turns it
 * into flat entries. Unknown shapes are ignored rather than guessed at.
 */
export function experimentsFromPayload(text: string, source = "gateway"): ExperimentEntry[] {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return [];
    }

    const found: ExperimentEntry[] = [];
    const seen = new WeakSet<object>();

    const walk = (value: unknown, keyHint: string) => {
        if (!value || typeof value !== "object") return;
        if (seen.has(value as object)) return;
        seen.add(value as object);

        if (Array.isArray(value)) {
            if (EXPERIMENT_KEY.test(keyHint)) {
                for (const raw of value.slice(0, 500)) {
                    const entry = readEntry(raw, source);
                    if (entry) found.push(entry);
                }
                return;
            }
            for (const item of value.slice(0, 100)) walk(item, keyHint);
            return;
        }

        let count = 0;
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
            if (count++ > 200) break;
            walk(child, key);
        }
    };

    walk(parsed, "");
    return dedupe(found);
}

/** Merges entries from many sources, keeping the first bucket seen per experiment id. */
export function dedupe(entries: ExperimentEntry[]): ExperimentEntry[] {
    const map = new Map<string, ExperimentEntry>();
    for (const entry of entries) {
        if (!map.has(entry.id)) map.set(entry.id, entry);
    }
    return [...map.values()];
}

export function formatBuckets(entries: ExperimentEntry[], limit = 200) {
    return entries
        .slice(0, limit)
        .map(({ id, bucket, type, revision, source }) => ({ id, bucket, type, revision, source }));
}

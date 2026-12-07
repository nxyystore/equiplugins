import { findByPropsLazy } from "@webpack";

import { dedupe, experimentsFromPayload, type ExperimentEntry } from "../recorder/experiments";
import { frameRecorder, fluxRecorder } from "../recorder/state";

const experimentStoreLazy = findByPropsLazy("getRegisteredExperiments");

export interface ExperimentSnapshot {
    available: boolean;
    count: number;
    entries: ExperimentEntry[];
    error?: string;
}

/**
 * Best effort read of Discord's own experiment store. Shapes differ between
 * builds, so every accessor is optional and failures degrade to "not available"
 * rather than throwing at the agent.
 */
export function experimentStoreSnapshot(): ExperimentSnapshot {
    try {
        const store: any = experimentStoreLazy;
        if (!store) {
            return { available: false, count: 0, entries: [], error: "Discord's experiment store is not loaded yet." };
        }

        const registered = typeof store.getRegisteredExperiments === "function" ? store.getRegisteredExperiments() : undefined;
        const entries: ExperimentEntry[] = [];

        if (registered && typeof registered === "object") {
            for (const [id, raw] of Object.entries(registered as Record<string, any>).slice(0, 400)) {
                let bucket: number | string | undefined;
                try {
                    bucket = store.getUserExperimentBucket?.(id);
                } catch {
                    bucket = undefined;
                }
                entries.push({
                    id,
                    bucket: bucket ?? raw?.bucket ?? raw?.bucketId ?? "unknown",
                    type: raw?.type,
                    revision: raw?.revision,
                    description: typeof raw?.description === "string" ? raw.description.slice(0, 300) : undefined,
                    source: "store"
                });
            }
        }

        if (!entries.length && typeof store.getUserExperimentBucket === "function") {
            const experiments = typeof store.getAllExperimentAssignments === "function" ? store.getAllExperimentAssignments() : undefined;
            if (experiments && typeof experiments === "object") {
                for (const [id, bucket] of Object.entries(experiments as Record<string, any>).slice(0, 400)) {
                    entries.push({ id, bucket: bucket ?? "unknown", source: "store" });
                }
            }
        }

        return { available: true, count: entries.length, entries };
    } catch (err) {
        return { available: false, count: 0, entries: [], error: (err as Error).message };
    }
}

/** Experiments seen in captured gateway payloads, regardless of store internals. */
export function experimentsFromGateway(): { count: number; entries: ExperimentEntry[]; frames: number[] } {
    const entries: ExperimentEntry[] = [];
    const frames: number[] = [];

    for (const frame of frameRecorder.all()) {
        const found = experimentsFromPayload(frame.payload, `gateway:${frame.id}`);
        if (found.length) {
            entries.push(...found);
            frames.push(frame.id);
        }
    }

    const merged = dedupe(entries);
    return { count: merged.length, entries: merged, frames: frames.slice(-20) };
}

/** Flux actions that mention experiments, plus any action whose payload carries assignments. */
export function experimentHistory(limit: number) {
    const matches = fluxRecorder.all().filter(record => /experiment/i.test(record.type) || record.payload.includes('"experiments"'));
    return matches.slice(-limit).map(record => ({
        id: record.id,
        at: record.at,
        type: record.type,
        payload: record.payload
    }));
}

export function mergedExperiments(): ExperimentSnapshot & { gateway: { count: number; frames: number[] } } {
    const store = experimentStoreSnapshot();
    const gateway = experimentsFromGateway();
    const entries = dedupe([...store.entries, ...gateway.entries]);
    return {
        available: store.available,
        count: entries.length,
        entries,
        gateway: { count: gateway.count, frames: gateway.frames },
        ...(store.error && { error: store.error })
    };
}

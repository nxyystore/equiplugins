import { describe, expect, it } from "vitest";

import { dedupe, experimentsFromPayload } from "../plugins/devBridge/src/recorder/experiments";

describe("experimentsFromPayload", () => {
    it("reads top level experiment arrays", () => {
        const payload = JSON.stringify({
            op: 0,
            t: "READY",
            d: { experiments: [{ id: "exp_a", bucket: 2, type: 1, revision: 4, description: "A test" }] }
        });
        const entries = experimentsFromPayload(payload);
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({ id: "exp_a", bucket: 2, type: 1, revision: 4, source: "gateway" });
    });

    it("finds nested experiment keys", () => {
        const payload = JSON.stringify({
            d: { nested: { user_experiments: [{ hash: "hash_b", bucket: "control" }] } }
        });
        expect(experimentsFromPayload(payload)[0]).toMatchObject({ id: "hash_b", bucket: "control" });
    });

    it("ignores arrays without an id or bucket", () => {
        const payload = JSON.stringify({ experiments: [{ bucket: 1 }, { id: "only_id" }, "nope"] });
        expect(experimentsFromPayload(payload)).toEqual([]);
    });

    it("survives invalid JSON", () => {
        expect(experimentsFromPayload("{ not json")).toEqual([]);
    });

    it("caps how much it walks", () => {
        const many = Array.from({ length: 1000 }, (_, i) => ({ id: `e${i}`, bucket: i }));
        const payload = JSON.stringify({ experiments: many });
        expect(experimentsFromPayload(payload).length).toBeLessThanOrEqual(500);
    });

    it("dedupes by id, keeping the first source", () => {
        const entries = dedupe([
            { id: "a", bucket: 1, source: "store" },
            { id: "a", bucket: 2, source: "gateway" },
            { id: "b", bucket: 3, source: "gateway" }
        ]);
        expect(entries).toHaveLength(2);
        expect(entries[0]).toMatchObject({ id: "a", bucket: 1, source: "store" });
    });
});

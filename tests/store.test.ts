import { describe, expect, it } from "vitest";

import { Recorder } from "../plugins/devBridge/src/recorder/store";

interface Item {
    id: number;
    at: number;
    value: string;
}

describe("Recorder", () => {
    it("assigns increasing ids and timestamps", () => {
        const recorder = new Recorder<Item>(10);
        const first = recorder.add({ value: "a" });
        const second = recorder.add({ value: "b" });
        expect(second.id).toBe(first.id + 1);
        expect(first.at).toBeGreaterThan(0);
        expect(recorder.lastId).toBe(second.id);
    });

    it("keeps only the newest entries when full", () => {
        const recorder = new Recorder<Item>(3);
        for (const value of ["a", "b", "c", "d"]) recorder.add({ value });
        expect(recorder.size).toBe(3);
        expect(recorder.all().map(item => item.value)).toEqual(["b", "c", "d"]);
        expect(recorder.firstId).toBe(2);
    });

    it("shrinks when the cap is lowered", () => {
        const recorder = new Recorder<Item>(10);
        for (let i = 0; i < 6; i++) recorder.add({ value: String(i) });
        recorder.setCap(2);
        expect(recorder.size).toBe(2);
        expect(recorder.all().map(item => item.value)).toEqual(["4", "5"]);
    });

    it("looks entries up by id", () => {
        const recorder = new Recorder<Item>(10);
        const item = recorder.add({ value: "x" });
        expect(recorder.get(item.id)).toBe(item);
        expect(recorder.get(9999)).toBeUndefined();
    });

    it("notifies subscribers and stops after unsubscribe", () => {
        const recorder = new Recorder<Item>(10);
        const seen: string[] = [];
        const off = recorder.subscribe(item => seen.push(item.value));
        recorder.add({ value: "one" });
        off();
        recorder.add({ value: "two" });
        expect(seen).toEqual(["one"]);
    });

    it("survives a throwing subscriber", () => {
        const recorder = new Recorder<Item>(10);
        recorder.subscribe(() => {
            throw new Error("boom");
        });
        expect(() => recorder.add({ value: "ok" })).not.toThrow();
        expect(recorder.size).toBe(1);
    });

    it("clears entries but keeps ids increasing", () => {
        const recorder = new Recorder<Item>(10);
        const first = recorder.add({ value: "a" });
        recorder.clear();
        const second = recorder.add({ value: "b" });
        expect(recorder.size).toBe(1);
        expect(second.id).toBe(first.id + 1);
    });
});

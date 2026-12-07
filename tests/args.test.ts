import { describe, expect, it } from "vitest";

import { bool, int, oneOf, optionalSnowflake, snowflake, text, textArray, ToolError } from "../plugins/devBridge/src/args";

describe("args", () => {
    it("accepts snowflakes only", () => {
        expect(snowflake({ id: "123456789012345678" }, "id")).toBe("123456789012345678");
        expect(() => snowflake({ id: "123" }, "id")).toThrow(ToolError);
        expect(() => snowflake({ id: 123 }, "id")).toThrow(ToolError);
        expect(optionalSnowflake({}, "id")).toBeUndefined();
    });

    it("validates text", () => {
        expect(text({ s: "hello" }, "s", 10)).toBe("hello");
        expect(() => text({ s: "   " }, "s", 10)).toThrow(ToolError);
        expect(() => text({ s: "toolong" }, "s", 3)).toThrow(/at most 3/);
    });

    it("clamps integers", () => {
        expect(int({ n: 5 }, "n", 1, 10, 3)).toBe(5);
        expect(int({}, "n", 1, 10, 3)).toBe(3);
        expect(() => int({ n: 11 }, "n", 1, 10, 3)).toThrow(ToolError);
        expect(() => int({ n: 1.5 }, "n", 1, 10, 3)).toThrow(ToolError);
    });

    it("validates enums and arrays", () => {
        expect(oneOf({ mode: "all" }, "mode", ["all", "http"] as const, "http")).toBe("all");
        expect(() => oneOf({ mode: "x" }, "mode", ["all", "http"] as const, "http")).toThrow(ToolError);
        expect(textArray({ types: ["A", "B"] }, "types", 4)).toEqual(["A", "B"]);
        expect(() => textArray({ types: [1] }, "types", 4)).toThrow(ToolError);
    });

    it("validates booleans", () => {
        expect(bool({}, "flag", true)).toBe(true);
        expect(bool({ flag: false }, "flag", true)).toBe(false);
        expect(() => bool({ flag: "yes" }, "flag")).toThrow(ToolError);
    });
});

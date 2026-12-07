import { describe, expect, it } from "vitest";

import {
    bodyToText,
    bodyToTextSync,
    clip,
    redactHeaders,
    redactSecrets,
    redactUrl,
    shouldReadResponseBody,
    stringifySafe
} from "../plugins/devBridge/src/recorder/serialize";

describe("redaction", () => {
    it("masks credential headers and keeps the rest", () => {
        const headers = redactHeaders({
            Authorization: "Bearer abc123",
            Cookie: "session=1",
            "X-Super-Properties": "eyJ...",
            "Content-Type": "application/json"
        });
        expect(headers.authorization).toBe("<redacted>");
        expect(headers.cookie).toBe("<redacted>");
        expect(headers["x-super-properties"]).toBe("<redacted>");
        expect(headers["content-type"]).toBe("application/json");
    });

    it("masks tokens in JSON bodies and query strings", () => {
        expect(redactSecrets('{"token":"secret","password":"hunter2"}')).toBe(
            '{"token":"<redacted>","password":"<redacted>"}'
        );
        expect(redactUrl("https://discord.com/api/v9/x?token=abc&other=1")).toBe(
            "https://discord.com/api/v9/x?token=<redacted>&other=1"
        );
    });

    it("does not touch ordinary text", () => {
        expect(redactSecrets("hello tokenizer")).toBe("hello tokenizer");
    });
});

describe("stringifySafe", () => {
    it("handles circular references", () => {
        const value: Record<string, unknown> = { name: "a" };
        value.self = value;
        const text = stringifySafe(value);
        expect(text).toContain("[circular]");
        expect(text).toContain('"name": "a"');
    });

    it("truncates long output", () => {
        const text = stringifySafe("x".repeat(500), { maxLength: 100 });
        expect(text.length).toBeLessThan(200);
        expect(text).toContain("chars]");
    });

    it("stops at the depth limit", () => {
        const text = stringifySafe({ a: { b: { c: { d: 1 } } } }, { maxDepth: 2 });
        expect(text).toContain("[object]");
    });

    it("serializes BigInt and Errors", () => {
        expect(stringifySafe({ n: 1n })).toContain("1n");
        expect(stringifySafe(new Error("nope"))).toContain("nope");
    });
});

describe("bodies", () => {
    it("reads string bodies and redacts them", async () => {
        const text = await bodyToText('{"token":"abc"}', 1000);
        expect(text).toBe('{"token":"<redacted>"}');
    });

    it("describes FormData without reading files", async () => {
        const form = new FormData();
        form.set("content", "hi");
        form.set("file", new Blob(["data"], { type: "text/plain" }), "a.txt");
        const text = await bodyToText(form, 1000);
        expect(text).toContain("content=hi");
        expect(text).toContain("file=[file a.txt 4B]");
    });

    it("handles sync bodies", () => {
        expect(bodyToTextSync("abc", 10)).toBe("abc");
        expect(bodyToTextSync(undefined, 10)).toBeUndefined();
    });

    it("skips non-textual responses", () => {
        expect(shouldReadResponseBody("image/png", 10, 1000)).toContain("body skipped");
        expect(shouldReadResponseBody("application/json", 10, 1000)).toBeUndefined();
        expect(shouldReadResponseBody("application/json", 5000, 1000)).toContain("bytes");
    });
});

describe("clip", () => {
    it("marks truncated text", () => {
        expect(clip("abcdef", 3)).toBe("abc… [+3 chars]");
        expect(clip("ab", 3)).toBe("ab");
    });
});

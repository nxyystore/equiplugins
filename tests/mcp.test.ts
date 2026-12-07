import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { McpServer, type McpToolDescriptor } from "../plugins/devBridge/src/mcp";

const TOKEN = "t".repeat(64);
const MODERN = "2026-07-28";

const tools: McpToolDescriptor[] = [
    {
        name: "echo",
        title: "Echo",
        description: "Echoes the who argument.",
        inputSchema: { type: "object", properties: { who: { type: "string" } } }
    }
];

let server: McpServer;
let url: string;

beforeAll(async () => {
    server = new McpServer({
        port: 0,
        token: TOKEN,
        tools,
        async callTool(name, args) {
            if (args.fail) return { isError: true, text: "tool refused" };
            return { isError: false, text: `hi ${String(args.who ?? "?")}`, data: { who: args.who ?? null, name } };
        }
    });
    const started = await server.start();
    if (!started.ok) throw new Error(started.error);
    url = `http://127.0.0.1:${started.port}/mcp`;
});

afterAll(() => server.stop());

function rpc(body: unknown, headers: Record<string, string> = {}) {
    return fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}`, ...headers },
        body: JSON.stringify(body)
    });
}

describe("McpServer", () => {
    it("rejects requests without the bearer token", async () => {
        const res = await fetch(url, { method: "POST", body: "{}" });
        expect(res.status).toBe(401);
        const body = await res.json();
        expect(body.error.code).toBe(-32600);
    });

    it("rejects a foreign Origin", async () => {
        const res = await rpc({ jsonrpc: "2.0", id: 1, method: "ping" }, { Origin: "https://evil.example" });
        expect(res.status).toBe(403);
    });

    it("answers the legacy initialize handshake", async () => {
        const res = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.result.protocolVersion).toBe("2025-06-18");
        expect(body.result.capabilities.tools).toEqual({});
        expect(body.result.serverInfo.name).toBe("equicord-devbridge");
    });

    it("lists tools with schemas", async () => {
        const res = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
        const body = await res.json();
        expect(body.result.tools).toHaveLength(1);
        expect(body.result.tools[0].name).toBe("echo");
        expect(body.result.tools[0].inputSchema.type).toBe("object");
    });

    it("runs a tool and returns text plus structured content", async () => {
        const res = await rpc({
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: "echo", arguments: { who: "he" } }
        });
        const body = await res.json();
        expect(body.result.isError).toBe(false);
        expect(body.result.content[0]).toEqual({ type: "text", text: "hi he" });
        expect(body.result.structuredContent).toEqual({ who: "he", name: "echo" });
    });

    it("passes tool level errors through as isError", async () => {
        const res = await rpc({
            jsonrpc: "2.0",
            id: 4,
            method: "tools/call",
            params: { name: "echo", arguments: { fail: true } }
        });
        const body = await res.json();
        expect(body.result.isError).toBe(true);
        expect(body.result.content[0].text).toBe("tool refused");
    });

    it("rejects unknown tools with -32602", async () => {
        const res = await rpc({
            jsonrpc: "2.0",
            id: 5,
            method: "tools/call",
            params: { name: "nope", arguments: {} }
        });
        const body = await res.json();
        expect(body.error.code).toBe(-32602);
    });

    it("answers notifications with 202 and no body", async () => {
        const res = await rpc({ jsonrpc: "2.0", method: "notifications/initialized" });
        expect(res.status).toBe(202);
    });

    it("supports the stateless modern protocol", async () => {
        const res = await rpc(
            { jsonrpc: "2.0", id: 6, method: "server/discover" },
            { "MCP-Protocol-Version": MODERN }
        );
        const body = await res.json();
        expect(body.result.supportedVersions).toContain(MODERN);
        expect(body.result.resultType).toBe("complete");
    });

    it("returns -32601 for unknown methods", async () => {
        const res = await rpc({ jsonrpc: "2.0", id: 7, method: "prompts/list" });
        const body = await res.json();
        expect(body.error.code).toBe(-32601);
    });

    it("rejects unsupported protocol versions", async () => {
        const res = await rpc({ jsonrpc: "2.0", id: 8, method: "ping" }, { "MCP-Protocol-Version": "1999-01-01" });
        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe(-32022);
    });
});

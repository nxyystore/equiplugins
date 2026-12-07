import { RestAPI } from "@webpack/common";

import { type Args, int, oneOf, optionalText, textArray, ToolError } from "../args";
import { clip, redactSecrets } from "../recorder/serialize";
import { frameRecorder, fluxRecorder, httpRecorder } from "../recorder/state";
import type { FluxRecord, FrameRecord, HttpRecord } from "../recorder/types";
import { settings } from "../settings";
import { experimentHistory, mergedExperiments } from "./experiments";
import type { Tool } from "./types";

function optionalInt(args: Args, key: string, min: number, max: number): number | undefined {
    return args[key] == null ? undefined : int(args, key, min, max, min);
}

function since(args: Args): number | undefined {
    const value = args.since_ms;
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        throw new ToolError("since_ms must be a unix timestamp in milliseconds.");
    }
    return value;
}

function newestFirst<T>(items: readonly T[], limit: number): T[] {
    return items.slice(Math.max(0, items.length - limit)).reverse();
}

function summarizeHttp(record: HttpRecord) {
    return {
        id: record.id,
        at: record.at,
        source: record.source,
        method: record.method,
        url: record.url,
        status: record.status ?? null,
        duration_ms: record.durationMs ?? null,
        request_chars: record.requestBody?.length ?? 0,
        response_chars: record.responseBody?.length ?? 0,
        error: record.error ?? null
    };
}

function summarizeFrame(record: FrameRecord) {
    return {
        id: record.id,
        at: record.at,
        direction: record.direction,
        op: record.op ?? null,
        event: record.event ?? null,
        seq: record.seq ?? null,
        bytes: record.bytes,
        payload: clip(record.payload, 600)
    };
}

function summarizeFlux(record: FluxRecord) {
    return {
        id: record.id,
        at: record.at,
        type: record.type,
        bytes: record.bytes,
        payload: clip(record.payload, 600)
    };
}

function waitFor<T extends { id: number; at: number }>(
    recorder: { lastId: number; subscribe(listener: (item: T) => void): () => void },
    match: (item: T) => boolean,
    timeoutMs: number
): Promise<T | undefined> {
    const sinceId = recorder.lastId;
    return new Promise(resolve => {
        const timer = setTimeout(() => {
            off();
            resolve(undefined);
        }, timeoutMs);

        const off = recorder.subscribe(item => {
            if (item.id <= sinceId || !match(item)) return;
            clearTimeout(timer);
            off();
            resolve(item);
        });
    });
}

function tryParseReplayBody(body: string | undefined): unknown {
    if (!body) return undefined;
    if (body.includes("chars]") || body.includes("<redacted>")) return undefined;
    const trimmed = body.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
    try {
        return JSON.parse(trimmed);
    } catch {
        return undefined;
    }
}

export const devtoolsTools: Tool[] = [
    {
        name: "devtools_state",
        title: "Devtools state",
        description: "Recorder sizes, buffer caps, capture flags, MCP port and the registered tool count.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        run() {
            return {
                http: { size: httpRecorder.size, cap: httpRecorder.cap, first_id: httpRecorder.firstId, last_id: httpRecorder.lastId },
                frames: { size: frameRecorder.size, cap: frameRecorder.cap, last_id: frameRecorder.lastId },
                flux: { size: fluxRecorder.size, cap: fluxRecorder.cap, last_id: fluxRecorder.lastId },
                capture_http: settings.store.captureHttp,
                capture_gateway: settings.store.captureGateway,
                actions: {
                    allowed: settings.store.allowActions,
                    require_confirmation: settings.store.confirmActions,
                    paused: settings.store.pauseActions
                },
                mcp: { enabled: settings.store.mcpServer, port: settings.store.port },
                payload_limit_kb: settings.store.payloadLimitKb
            };
        }
    },
    {
        name: "net_requests",
        title: "List HTTP requests",
        description:
            "Recorded requests from the client's RestAPI, fetch and XHR, newest first. Headers and bodies are redacted and size capped. Use net_request for one entry in full.",
        inputSchema: {
            type: "object",
            properties: {
                method: { type: "string", description: "Filter by HTTP method." },
                url_contains: { type: "string", description: "Filter by substring of the URL." },
                status: { type: "number", description: "Filter by exact status code." },
                source: { type: "string", enum: ["rest", "fetch", "xhr", "replay", "all"], description: "Default all." },
                since_ms: { type: "number", description: "Only requests at or after this unix ms timestamp." },
                limit: { type: "number", description: "1 to 200, default 25." }
            },
            additionalProperties: false
        },
        run(args: Args) {
            const method = optionalText(args, "method", 10)?.toUpperCase();
            const contains = optionalText(args, "url_contains", 200);
            const status = optionalInt(args, "status", 100, 599);
            const source = oneOf(args, "source", ["rest", "fetch", "xhr", "replay", "all"] as const, "all");
            const after = since(args);
            const limit = int(args, "limit", 1, 200, 25);

            const items = httpRecorder.all().filter(record => {
                if (method && record.method !== method) return false;
                if (contains && !record.url.toLowerCase().includes(contains.toLowerCase())) return false;
                if (status !== undefined && record.status !== status) return false;
                if (source !== "all" && record.source !== source) return false;
                if (after !== undefined && record.at < after) return false;
                return true;
            });

            return { matched: items.length, requests: newestFirst(items, limit).map(summarizeHttp) };
        }
    },
    {
        name: "net_request",
        title: "Read one request",
        description: "Full captured request: redacted headers, capped request and response bodies, timing and error.",
        inputSchema: {
            type: "object",
            properties: { id: { type: "number", description: "Request id from net_requests." } },
            required: ["id"]
        },
        run(args: Args) {
            const id = int(args, "id", 1, Number.MAX_SAFE_INTEGER, 0);
            const record = httpRecorder.get(id);
            if (!record) throw new ToolError(`No captured request with id ${id}.`);
            return record;
        }
    },
    {
        name: "net_wait",
        title: "Wait for a request",
        description:
            "Waits for the next request matching a method or URL substring, then returns it. Useful to see what a click triggers.",
        inputSchema: {
            type: "object",
            properties: {
                method: { type: "string" },
                url_contains: { type: "string" },
                timeout_ms: { type: "number", description: "100 to 60000, default 10000." }
            },
            additionalProperties: false
        },
        async run(args: Args) {
            const method = optionalText(args, "method", 10)?.toUpperCase();
            const contains = optionalText(args, "url_contains", 200);
            const timeout = int(args, "timeout_ms", 100, 60_000, 10_000);

            const record = await waitFor(
                httpRecorder,
                item => (!method || item.method === method) && (!contains || item.url.toLowerCase().includes(contains.toLowerCase())),
                timeout
            );
            return record ? summarizeHttp(record) : { matched: false, timeout_ms: timeout };
        }
    },
    {
        name: "net_replay",
        title: "Replay a request",
        description:
            "Re-sends a captured request. Discord API calls go back through the client's own RestAPI so they are authenticated; other URLs are fetched with cookies. Actions.",
        action: true,
        inputSchema: {
            type: "object",
            properties: { id: { type: "number" } },
            required: ["id"]
        },
        confirm(args: Args) {
            const record = typeof args.id === "number" ? httpRecorder.get(args.id) : undefined;
            return record ? `Replay ${record.method} ${record.url}` : `Replay request ${String(args.id)}`;
        },
        async run(args: Args) {
            const id = int(args, "id", 1, Number.MAX_SAFE_INTEGER, 0);
            const record = httpRecorder.get(id);
            if (!record) throw new ToolError(`No captured request with id ${id}.`);

            const body = tryParseReplayBody(record.requestBody);
            let url: URL;
            try {
                url = new URL(record.url, "https://discord.com");
            } catch {
                throw new ToolError("That request URL cannot be parsed.");
            }

            const isDiscordApi = /(^|\.)discord\.com$/.test(url.hostname) && url.pathname.startsWith("/api/");
            if (isDiscordApi) {
                const path = url.pathname.replace(/^\/api\/v\d+/, "");
                const query = Object.fromEntries(url.searchParams.entries());
                const verb = record.method.toLowerCase();
                const method = verb === "delete" ? "del" : verb;
                const call = (RestAPI as any)[method];
                if (typeof call !== "function") throw new ToolError(`Cannot replay ${record.method} requests.`);

                const response = await call({
                    url: path,
                    ...(Object.keys(query).length && { query }),
                    ...(body !== undefined && { body })
                });
                return { replayed: true, via: "rest", status: 200, response };
            }

            const response = await fetch(url.href, {
                method: record.method,
                credentials: "include",
                ...(body !== undefined && record.method !== "GET" && {
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body)
                })
            });
            const text = redactSecrets(await response.text());
            return { replayed: true, via: "fetch", status: response.status, body: clip(text, 4000) };
        }
    },
    {
        name: "ws_frames",
        title: "List gateway frames",
        description: "Raw WebSocket frames in both directions, newest first. Payloads are capped snapshots.",
        inputSchema: {
            type: "object",
            properties: {
                direction: { type: "string", enum: ["in", "out", "all"] },
                op: { type: "number" },
                event: { type: "string", description: "Gateway event name, such as MESSAGE_CREATE." },
                since_ms: { type: "number" },
                limit: { type: "number", description: "1 to 200, default 25." }
            },
            additionalProperties: false
        },
        run(args: Args) {
            const direction = oneOf(args, "direction", ["in", "out", "all"] as const, "all");
            const op = optionalInt(args, "op", 0, 11);
            const event = optionalText(args, "event", 80)?.toUpperCase();
            const after = since(args);
            const limit = int(args, "limit", 1, 200, 25);

            const items = frameRecorder.all().filter(record => {
                if (direction !== "all" && record.direction !== direction) return false;
                if (op !== undefined && record.op !== op) return false;
                if (event && (record.event ?? "").toUpperCase() !== event) return false;
                if (after !== undefined && record.at < after) return false;
                return true;
            });

            return { matched: items.length, frames: newestFirst(items, limit).map(summarizeFrame) };
        }
    },
    {
        name: "ws_frame",
        title: "Read one gateway frame",
        description: "Full capped payload of a captured WebSocket frame.",
        inputSchema: {
            type: "object",
            properties: { id: { type: "number" } },
            required: ["id"]
        },
        run(args: Args) {
            const id = int(args, "id", 1, Number.MAX_SAFE_INTEGER, 0);
            const record = frameRecorder.get(id);
            if (!record) throw new ToolError(`No captured frame with id ${id}.`);
            return record;
        }
    },
    {
        name: "ws_wait",
        title: "Wait for a gateway frame",
        description: "Waits for the next inbound or outbound frame matching an event name or opcode.",
        inputSchema: {
            type: "object",
            properties: {
                event: { type: "string" },
                op: { type: "number" },
                direction: { type: "string", enum: ["in", "out", "all"] },
                timeout_ms: { type: "number", description: "100 to 60000, default 10000." }
            },
            additionalProperties: false
        },
        async run(args: Args) {
            const event = optionalText(args, "event", 80)?.toUpperCase();
            const op = optionalInt(args, "op", 0, 11);
            const direction = oneOf(args, "direction", ["in", "out", "all"] as const, "all");
            const timeout = int(args, "timeout_ms", 100, 60_000, 10_000);

            const record = await waitFor(
                frameRecorder,
                item =>
                    (direction === "all" || item.direction === direction) &&
                    (op === undefined || item.op === op) &&
                    (!event || (item.event ?? "").toUpperCase() === event),
                timeout
            );
            return record ? { matched: true, frame: record } : { matched: false, timeout_ms: timeout };
        }
    },
    {
        name: "flux_events",
        title: "List Flux events",
        description:
            "Every action dispatched through Discord's Flux dispatcher, newest first. This is where gateway frames and UI updates land.",
        inputSchema: {
            type: "object",
            properties: {
                type: { type: "string", description: "Exact action type." },
                prefix: { type: "string", description: "Action type prefix, such as MESSAGE_." },
                since_ms: { type: "number" },
                limit: { type: "number", description: "1 to 200, default 25." }
            },
            additionalProperties: false
        },
        run(args: Args) {
            const type = optionalText(args, "type", 120);
            const prefix = optionalText(args, "prefix", 120)?.toUpperCase();
            const after = since(args);
            const limit = int(args, "limit", 1, 200, 25);

            const items = fluxRecorder.all().filter(record => {
                if (type && record.type !== type) return false;
                if (prefix && !record.type.toUpperCase().startsWith(prefix)) return false;
                if (after !== undefined && record.at < after) return false;
                return true;
            });

            return { matched: items.length, events: newestFirst(items, limit).map(summarizeFlux) };
        }
    },
    {
        name: "flux_event",
        title: "Read one Flux event",
        description: "Full capped payload of a dispatched Flux action.",
        inputSchema: {
            type: "object",
            properties: { id: { type: "number" } },
            required: ["id"]
        },
        run(args: Args) {
            const id = int(args, "id", 1, Number.MAX_SAFE_INTEGER, 0);
            const record = fluxRecorder.get(id);
            if (!record) throw new ToolError(`No captured Flux event with id ${id}.`);
            return record;
        }
    },
    {
        name: "flux_wait",
        title: "Wait for Flux events",
        description: "Waits for the next dispatched action whose type is in a list or starts with a prefix.",
        inputSchema: {
            type: "object",
            properties: {
                types: { type: "array", items: { type: "string" }, description: "Exact action types." },
                prefix: { type: "string", description: "Action type prefix." },
                timeout_ms: { type: "number", description: "100 to 60000, default 10000." }
            },
            additionalProperties: false
        },
        async run(args: Args) {
            const types = textArray(args, "types", 20)?.map(type => type.toUpperCase());
            const prefix = optionalText(args, "prefix", 120)?.toUpperCase();
            const timeout = int(args, "timeout_ms", 100, 60_000, 10_000);
            if (!types?.length && !prefix) throw new ToolError("Provide types or prefix.");

            const record = await waitFor(
                fluxRecorder,
                item => {
                    const type = item.type.toUpperCase();
                    return (types?.includes(type) ?? false) || (prefix ? type.startsWith(prefix) : false);
                },
                timeout
            );
            return record ? { matched: true, event: record } : { matched: false, timeout_ms: timeout };
        }
    },
    {
        name: "experiments_list",
        title: "List experiments",
        description:
            "Merged experiment assignments from Discord's experiment store and from captured gateway payloads. Read only: enabling the Experiments plugin does not matter.",
        inputSchema: {
            type: "object",
            properties: { limit: { type: "number", description: "1 to 500, default 200." } },
            additionalProperties: false
        },
        run(args: Args) {
            const limit = int(args, "limit", 1, 500, 200);
            const snapshot = mergedExperiments();
            return {
                available: snapshot.available,
                count: snapshot.count,
                gateway_frames: snapshot.gateway.frames,
                ...(snapshot.error && { error: snapshot.error }),
                experiments: snapshot.entries.slice(0, limit)
            };
        }
    },
    {
        name: "experiment_history",
        title: "Experiment event history",
        description: "Flux actions that mention experiments, with their capped payloads.",
        inputSchema: {
            type: "object",
            properties: { limit: { type: "number", description: "1 to 100, default 25." } },
            additionalProperties: false
        },
        run(args: Args) {
            const limit = int(args, "limit", 1, 100, 25);
            return { events: experimentHistory(limit) };
        }
    },
    {
        name: "devtools_clear",
        title: "Clear devtools buffers",
        description: "Clears captured requests, frames, Flux events or all three. Action.",
        action: true,
        inputSchema: {
            type: "object",
            properties: {
                what: { type: "string", enum: ["http", "frames", "flux", "all"] }
            },
            required: ["what"]
        },
        confirm: (args: Args) => `Clear captured ${String(args.what)} data.`,
        run(args: Args) {
            const what = oneOf(args, "what", ["http", "frames", "flux", "all"] as const, "all");
            if (what === "http" || what === "all") httpRecorder.clear();
            if (what === "frames" || what === "all") frameRecorder.clear();
            if (what === "flux" || what === "all") fluxRecorder.clear();
            return { cleared: what };
        }
    }
];

import { RestAPI } from "@webpack/common";

import type { Recorder } from "./store";
import type { HttpRecord, HttpSource } from "./types";
import {
    bodyToText,
    bodyToTextSync,
    clip,
    redactHeaders,
    redactSecrets,
    redactUrl,
    shouldReadResponseBody,
    stringifySafe
} from "./serialize";

export interface HttpCaptureOptions {
    recorder: Recorder<HttpRecord>;
    enabled(): boolean;
    bodyLimit(): number;
    onLog?: (level: "info" | "warn" | "error", message: string) => void;
}

const REST_VERBS = ["get", "post", "put", "patch", "del"] as const;

/**
 * Captures HTTP traffic from three layers:
 *  - the client's own RestAPI object (covers every Discord API call the UI makes)
 *  - `fetch` (covers everything else, plus Discord's internal fetches)
 *  - `XMLHttpRequest` (older code paths, CDN and asset requests)
 * RestAPI calls usually show up twice (rest + fetch); a short dedupe window keeps
 * the log readable without hiding genuine retries.
 */
export function installHttpCapture({ recorder, enabled, bodyLimit, onLog }: HttpCaptureOptions): () => void {
    const disposers: (() => void)[] = [];
    let lastKey: string | undefined;
    let lastAt = 0;

    const deduped = (method: string, url: string): boolean => {
        const key = `${method} ${url}`;
        const now = performance.now();
        if (lastKey === key && now - lastAt < 10) return true;
        lastKey = key;
        lastAt = now;
        return false;
    };

    const add = (
        source: HttpSource,
        method: string,
        url: string,
        requestHeaders: Record<string, string>,
        requestBody?: string
    ): HttpRecord | undefined => {
        if (deduped(method, url)) return undefined;
        return recorder.add({ source, method, url: redactUrl(url), requestHeaders, requestBody });
    };

    // ---- RestAPI ---------------------------------------------------------
    // Auth, retries and rate limiting stay inside the client: we call the
    // original method and only observe what comes back.
    const api = RestAPI as unknown as Record<string, unknown>;
    const restored = new Map<string, unknown>();

    for (const verb of REST_VERBS) {
        const original = api[verb];
        if (typeof original !== "function") continue;

        const wrapper = function devBridgeRest(this: unknown, options: any) {
            if (!enabled()) return (original as Function).apply(this, arguments as any);

            const method = verb === "del" ? "DELETE" : verb.toUpperCase();
            const url = buildRestUrl(options);
            const body = options?.body === undefined ? undefined : bodyToTextSync(options.body, bodyLimit());
            const record = url ? add("rest", method, url, {}, body) : undefined;
            const started = performance.now();

            const finish = (result: unknown) => {
                if (!record) return;
                record.status = 200;
                record.responseBody = stringifySafe(result, { maxLength: bodyLimit() });
                record.durationMs = Math.round(performance.now() - started);
            };
            const fail = (err: any) => {
                if (!record) return;
                record.status = typeof err?.status === "number" ? err.status : undefined;
                record.error = clip(String(err?.message ?? err), 500);
                record.responseBody = stringifySafe(err?.body ?? {}, { maxLength: bodyLimit() });
                record.durationMs = Math.round(performance.now() - started);
            };

            try {
                const result = (original as Function).apply(this, arguments as any);
                if (result && typeof result.then === "function") {
                    return result.then(
                        (value: unknown) => {
                            finish(value);
                            return value;
                        },
                        (err: unknown) => {
                            fail(err);
                            throw err;
                        }
                    );
                }
                finish(result);
                return result;
            } catch (err) {
                fail(err);
                throw err;
            }
        };

        try {
            api[verb] = wrapper;
            restored.set(verb, original);
        } catch {
            onLog?.("warn", `Could not wrap RestAPI.${verb}; that verb is not captured.`);
        }
    }

    if (restored.size) {
        disposers.push(() => {
            for (const [verb, original] of restored) {
                try {
                    (RestAPI as unknown as Record<string, unknown>)[verb] = original;
                } catch {
                    // the client replaced its API object while the plugin was running
                }
            }
        });
    }

    // ---- fetch -----------------------------------------------------------
    const originalFetch = globalThis.fetch;
    if (typeof originalFetch === "function") {
        const wrapped: typeof fetch = function devBridgeFetch(this: unknown, input: RequestInfo | URL, init?: RequestInit) {
            if (!enabled()) return originalFetch.apply(this as any, [input, init] as any);

            const request = typeof Request !== "undefined" && input instanceof Request ? input : undefined;
            const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
            const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : request?.url ?? String(input);

            const record = add("fetch", method, rawUrl, redactHeaders(init?.headers ?? request?.headers));
            const started = performance.now();
            const limit = bodyLimit();

            if (record) {
                void bodyToText(init?.body, limit)
                    .then(text => {
                        record.requestBody = text;
                    })
                    .catch(() => undefined);
            }

            const promise = originalFetch.apply(this as any, [input, init] as any);
            if (!record) return promise;

            promise.then(
                response => {
                    record.status = response.status;
                    record.responseHeaders = redactHeaders(response.headers);
                    const clone = response.clone();
                    const type = clone.headers.get("content-type");
                    const length = Number(clone.headers.get("content-length") ?? 0);
                    const skip = shouldReadResponseBody(type, Number.isFinite(length) ? length : 0, limit);

                    if (skip !== undefined) {
                        record.responseBody = skip;
                        record.durationMs = Math.round(performance.now() - started);
                        return;
                    }
                    clone
                        .text()
                        .then(text => {
                            record.responseBody = redactSecrets(clip(text, limit));
                            record.durationMs = Math.round(performance.now() - started);
                        })
                        .catch(() => {
                            record.responseBody = "<unreadable body>";
                            record.durationMs = Math.round(performance.now() - started);
                        });
                },
                err => {
                    record.error = clip(String(err?.message ?? err), 500);
                    record.durationMs = Math.round(performance.now() - started);
                }
            );
            return promise;
        } as typeof fetch;

        try {
            globalThis.fetch = wrapped;
            disposers.push(() => {
                globalThis.fetch = originalFetch;
            });
        } catch {
            onLog?.("warn", "Could not wrap fetch; fetch requests are not captured.");
        }
    }

    // ---- XMLHttpRequest --------------------------------------------------
    const XHR = typeof XMLHttpRequest !== "undefined" ? XMLHttpRequest : undefined;
    if (XHR) {
        const originalOpen = XHR.prototype.open as (...args: any[]) => void;
        const originalSend = XHR.prototype.send as (...args: any[]) => void;
        const info = new WeakMap<XMLHttpRequest, { method: string; url: string; record?: HttpRecord; started: number }>();

        XHR.prototype.open = function devBridgeOpen(this: XMLHttpRequest, method: string, url: string | URL, ...rest: any[]) {
            info.set(this, { method: String(method).toUpperCase(), url: String(url), started: 0 });
            return originalOpen.call(this, method, url, ...rest);
        };

        XHR.prototype.send = function devBridgeSend(this: XMLHttpRequest, body?: any) {
            const entry = info.get(this);
            if (entry && enabled()) {
                entry.record = add("xhr", entry.method, entry.url, {}, bodyToTextSync(body, bodyLimit()));
                entry.started = performance.now();
                const record = entry.record;
                if (record) {
                    this.addEventListener("loadend", () => {
                        record.status = this.status;
                        record.durationMs = Math.round(performance.now() - entry.started);
                        const type = this.getResponseHeader("content-type") ?? "";
                        const limit = bodyLimit();
                        const skip = shouldReadResponseBody(type, 0, limit);
                        if (skip !== undefined) {
                            record.responseBody = skip;
                            return;
                        }
                        try {
                            if (this.responseType === "" || this.responseType === "text" || this.responseType === "json") {
                                const text =
                                    this.responseType === "json"
                                        ? stringifySafe(this.response, { maxLength: limit })
                                        : String(this.responseText ?? "");
                                record.responseBody = redactSecrets(clip(text, limit));
                            } else {
                                record.responseBody = `<${this.responseType} response>`;
                            }
                        } catch {
                            record.responseBody = "<unreadable body>";
                        }
                    });
                }
            }
            return originalSend.call(this, body);
        };

        disposers.push(() => {
            XHR.prototype.open = originalOpen;
            XHR.prototype.send = originalSend;
        });
    }

    return () => {
        for (const dispose of disposers.reverse()) {
            try {
                dispose();
            } catch {
                // best effort, the client may have replaced things itself
            }
        }
    };
}

function buildRestUrl(options: any): string | undefined {
    if (!options || typeof options !== "object") return undefined;
    const raw = options.url ?? options.path;
    if (typeof raw !== "string") return undefined;
    const query = options.query;
    if (!query || typeof query !== "object") return raw;
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null) continue;
        params.set(key, String(value));
    }
    const suffix = params.toString();
    return suffix ? `${raw}${raw.includes("?") ? "&" : "?"}${suffix}` : raw;
}

import { FluxDispatcher } from "@webpack/common";

import type { Recorder } from "./store";
import type { FluxRecord, FrameRecord } from "./types";
import { clip, redactSecrets, stringifySafe } from "./serialize";

export interface GatewayCaptureOptions {
    frames: Recorder<FrameRecord>;
    flux: Recorder<FluxRecord>;
    enabled(): boolean;
    payloadLimit(): number;
    onLog?: (level: "info" | "warn" | "error", message: string) => void;
}

interface GatewayPayload {
    op?: number;
    t?: string;
    s?: number;
    d?: unknown;
}

/**
 * Captures raw gateway frames by wrapping the WebSocket constructor (Discord
 * opens its socket with `new WebSocket(...)`, so the wrapper sees it), and
 * captures every Flux dispatch, which is where the client turns frames into
 * store updates. Everything is observation only: the original constructors and
 * dispatch are always called with the original arguments and return values, so
 * other plugins patching the same objects keep working.
 */
export function installGatewayCapture({ frames, flux, enabled, payloadLimit, onLog }: GatewayCaptureOptions): () => void {
    const disposers: (() => void)[] = [];

    // ---- Flux dispatcher -------------------------------------------------
    const dispatcher = FluxDispatcher as unknown as Record<string, unknown>;
    const originalDispatch = dispatcher.dispatch;

    if (typeof originalDispatch === "function") {
        const wrapper = function devBridgeDispatch(this: unknown, action: any) {
            if (enabled()) {
                try {
                    const type = typeof action?.type === "string" ? action.type : "<no type>";
                    flux.add({ type, ...fluxSnapshot(action, payloadLimit()) });
                } catch {
                    // capture must never break dispatch
                }
            }
            return (originalDispatch as Function).apply(this, arguments as any);
        };
        try {
            dispatcher.dispatch = wrapper;
            disposers.push(() => {
                dispatcher.dispatch = originalDispatch;
            });
        } catch {
            onLog?.("warn", "Could not wrap FluxDispatcher.dispatch; Flux event capture is off.");
        }
    } else {
        onLog?.("warn", "Flux dispatcher not found; Flux event capture is off.");
    }

    // ---- WebSocket frames ------------------------------------------------
    if (typeof WebSocket === "undefined") {
        return () => disposers.reverse().forEach(dispose => dispose());
    }
    const NativeWebSocket: typeof WebSocket = WebSocket;

    const captureFrame = (direction: "in" | "out", data: unknown) => {
        if (!enabled()) return;
        const limit = payloadLimit();

        if (typeof data === "string") {
            const record = addFrame(frames, direction, data, limit);
            if (record) return;
            return;
        }

        const byteLength =
            data instanceof ArrayBuffer
                ? data.byteLength
                : ArrayBuffer.isView(data)
                  ? data.byteLength
                  : typeof Blob !== "undefined" && data instanceof Blob
                    ? data.size
                    : 0;

        const record = frames.add({
            direction,
            payload: `<binary frame ${byteLength}B>`,
            bytes: byteLength
        });

        if (typeof Blob !== "undefined" && data instanceof Blob) {
            data.text()
                .then(text => {
                    record.payload = stringifySafe(parseFrame(text) ?? text, { maxLength: limit });
                    record.bytes = text.length;
                    const parsed = parseFrame(text);
                    if (parsed) {
                        record.op = parsed.op;
                        record.event = parsed.t;
                        record.seq = parsed.s;
                    }
                })
                .catch(() => undefined);
        }
    };

    function PatchedWebSocket(this: unknown, url: string | URL, protocols?: string | string[]) {
        const socket =
            protocols === undefined
                ? new NativeWebSocket(url as any)
                : new NativeWebSocket(url as any, protocols);

        try {
            socket.addEventListener("message", event => captureFrame("in", (event as MessageEvent).data));
            const originalSend = socket.send;
            socket.send = function devBridgeSend(this: WebSocket, data: string | ArrayBufferLike | Blob | ArrayBufferView) {
                captureFrame("out", data);
                return originalSend.call(this, data as any);
            } as typeof socket.send;
        } catch (err) {
            onLog?.("warn", `Could not attach to a WebSocket: ${(err as Error).message}`);
        }

        return socket;
    }

    PatchedWebSocket.prototype = NativeWebSocket.prototype;
    Object.setPrototypeOf(PatchedWebSocket, NativeWebSocket);

    try {
        (globalThis as any).WebSocket = PatchedWebSocket;
        disposers.push(() => {
            (globalThis as any).WebSocket = NativeWebSocket;
        });
    } catch (err) {
        onLog?.("warn", `Could not wrap WebSocket: ${(err as Error).message}`);
    }

    return () => {
        for (const dispose of disposers.reverse()) {
            try {
                dispose();
            } catch {
                // best effort
            }
        }
    };
}

function fluxSnapshot(action: unknown, limit: number): { payload: string; bytes: number } {
    const payload = stringifySafe(action, { maxLength: limit });
    return { payload, bytes: payload.length };
}

function parseFrame(text: string): GatewayPayload | undefined {
    try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object") return undefined;
        return parsed as GatewayPayload;
    } catch {
        return undefined;
    }
}

function addFrame(frames: Recorder<FrameRecord>, direction: "in" | "out", text: string, limit: number) {
    const parsed = parseFrame(text);
    const payload = stringifySafe(parsed ?? text, { maxLength: limit });
    return frames.add({
        direction,
        op: parsed?.op,
        event: typeof parsed?.t === "string" ? parsed.t : undefined,
        seq: typeof parsed?.s === "number" ? parsed.s : undefined,
        payload: redactSecrets(clip(payload, limit)),
        bytes: text.length
    });
}

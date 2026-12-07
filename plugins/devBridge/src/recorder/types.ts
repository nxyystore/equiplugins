export type HttpSource = "rest" | "fetch" | "xhr" | "replay";

export interface HttpRecord {
    id: number;
    at: number;
    source: HttpSource;
    method: string;
    /** Redacted display URL: sensitive query parameters are masked. */
    url: string;
    requestHeaders: Record<string, string>;
    requestBody?: string;
    status?: number;
    responseHeaders?: Record<string, string>;
    responseBody?: string;
    durationMs?: number;
    error?: string;
}

export interface FrameRecord {
    id: number;
    at: number;
    direction: "in" | "out";
    op?: number;
    event?: string;
    seq?: number;
    /** Snapshot of the frame payload, already size-capped by the capture layer. */
    payload: string;
    bytes: number;
}

export interface FluxRecord {
    id: number;
    at: number;
    type: string;
    payload: string;
    bytes: number;
}

const REDACTED = "<redacted>";

/** Header names whose values never leave the client, not even into a request log an agent can read. */
const SENSITIVE_HEADER = /authorization|cookie|token|secret|password|mfa|x-super-properties|set-cookie/i;

/** JSON fields that carry credentials (login, gateway identify, OAuth). */
const JSON_SECRET = /("(?:token|password|secret|client_secret|mfa_code|access_token|refresh_token)"\s*:\s*")([^"]*)(")/gi;

/** Query parameters that carry credentials or signed secrets. */
const QUERY_SECRET = /([?&](?:token|secret|key|sig|signature)=)([^&\s"]+)/gi;

export function clip(text: string, max: number): string {
    if (max <= 0) return "";
    if (text.length <= max) return text;
    return `${text.slice(0, max)}… [+${text.length - max} chars]`;
}

export function redactSecrets(text: string): string {
    return text.replace(JSON_SECRET, "$1<redacted>$3").replace(QUERY_SECRET, "$1<redacted>");
}

export function redactUrl(url: string): string {
    return redactSecrets(clip(url, 2000));
}

type HeaderInput =
    | Headers
    | Record<string, unknown>
    | readonly (readonly [string, unknown])[]
    | undefined;

export function redactHeaders(input: HeaderInput): Record<string, string> {
    const out: Record<string, string> = {};
    if (!input) return out;

    let entries: Iterable<readonly [string, unknown]>;
    if (typeof Headers !== "undefined" && input instanceof Headers) {
        entries = input.entries();
    } else if (Array.isArray(input)) {
        entries = input as Iterable<readonly [string, unknown]>;
    } else {
        entries = Object.entries(input as Record<string, unknown>);
    }

    let count = 0;
    for (const [key, value] of entries) {
        if (count++ > 100) break;
        const name = String(key).toLowerCase();
        out[name] = SENSITIVE_HEADER.test(name) ? REDACTED : clip(String(value), 300);
    }
    return out;
}

export interface StringifyOptions {
    maxLength?: number;
    maxDepth?: number;
    maxNodes?: number;
    maxArray?: number;
}

/**
 * JSON snapshot that survives circular references, getters that throw, BigInt and
 * DOM objects, then gets truncated. Everything captured by the plugin ends up as
 * one of these strings, so the buffers never retain live Discord objects.
 */
export function stringifySafe(value: unknown, options: StringifyOptions = {}): string {
    const { maxLength = 8192, maxDepth = 6, maxNodes = 4000, maxArray = 100 } = options;
    let nodes = 0;
    const seen = new WeakSet<object>();

    const walk = (v: unknown, depth: number): unknown => {
        if (++nodes > maxNodes) return "<truncated: node limit>";

        switch (typeof v) {
            case "number":
            case "boolean":
                return v;
            case "string":
                return clip(v, 4000);
            case "bigint":
                return `${v}n`;
            case "function":
                return `[function ${(v as Function).name || "anonymous"}]`;
            case "symbol":
            case "undefined":
                return String(v);
        }

        if (v === null) return null;
        if (depth <= 0) return Array.isArray(v) ? "[array]" : "[object]";
        if (v instanceof Date) return v.toISOString();
        if (v instanceof Error) return { name: v.name, message: v.message, stack: clip(v.stack ?? "", 1200) };
        if (typeof FormData !== "undefined" && v instanceof FormData) return "[FormData]";
        if (typeof Blob !== "undefined" && v instanceof Blob) return `[Blob ${v.type || "binary"} ${v.size}B]`;
        if (typeof URLSearchParams !== "undefined" && v instanceof URLSearchParams) return Object.fromEntries(v);
        if (v instanceof ArrayBuffer) return `[ArrayBuffer ${v.byteLength}B]`;
        if (ArrayBuffer.isView(v)) return `[${v.constructor.name} ${v.byteLength}B]`;
        if (typeof ReadableStream !== "undefined" && v instanceof ReadableStream) return "[ReadableStream]";

        const object = v as Record<string, unknown>;
        if (seen.has(object)) return "[circular]";
        seen.add(object);

        if (Array.isArray(object)) {
            const out = object.slice(0, maxArray).map(item => walk(item, depth - 1));
            if (object.length > maxArray) out.push(`…${object.length - maxArray} more`);
            return out;
        }

        const out: Record<string, unknown> = {};
        let keys: string[];
        try {
            keys = Object.keys(object);
        } catch {
            return "[unreadable]";
        }
        for (const key of keys.slice(0, maxArray)) {
            try {
                out[key] = walk(object[key], depth - 1);
            } catch {
                out[key] = "[unreadable]";
            }
        }
        if (keys.length > maxArray) out["…"] = `${keys.length - maxArray} more keys`;
        return out;
    };

    let text: string;
    try {
        text = JSON.stringify(walk(value, maxDepth), null, 2) ?? String(value);
    } catch {
        text = `[unserializable ${Object.prototype.toString.call(value)}]`;
    }
    return redactSecrets(clip(text, maxLength));
}

const TEXTUAL_BODY = /json|text|javascript|xml|graphql|x-www-form-urlencoded|html/i;

export function shouldReadResponseBody(contentType: string | null, contentLength: number, limit: number): string | undefined {
    if (contentType && !TEXTUAL_BODY.test(contentType)) return `<body skipped: ${contentType}>`;
    if (contentLength > limit) return `<body skipped: ${contentLength} bytes>`;
    return undefined;
}

export async function bodyToText(body: unknown, limit: number): Promise<string | undefined> {
    if (body == null) return undefined;
    try {
        if (typeof body === "string") return redactSecrets(clip(body, limit));
        if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
            return redactSecrets(clip(body.toString(), limit));
        }
        if (typeof Blob !== "undefined" && body instanceof Blob) {
            if (body.size > limit) return `<Blob ${body.type || "binary"} ${body.size}B>`;
            return redactSecrets(clip(await body.text(), limit));
        }
        if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
            return `<${(body as ArrayBuffer).byteLength ?? 0}B buffer>`;
        }
        if (typeof FormData !== "undefined" && body instanceof FormData) {
            const parts: string[] = [];
            for (const [key, value] of body.entries()) {
                parts.push(
                    typeof value === "string"
                        ? `${key}=${clip(value, 200)}`
                        : `${key}=[file ${"name" in value ? value.name : "blob"} ${"size" in value ? value.size : "?"}B]`
                );
            }
            return redactSecrets(clip(parts.join("&"), limit));
        }
        if (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) return "[stream]";
        return stringifySafe(body, { maxLength: limit });
    } catch (err) {
        return `<unreadable body: ${(err as Error).message}>`;
    }
}

export function bodyToTextSync(body: unknown, limit: number): string | undefined {
    if (body == null) return undefined;
    if (typeof body === "string") return redactSecrets(clip(body, limit));
    if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
        return redactSecrets(clip(body.toString(), limit));
    }
    if (typeof FormData !== "undefined" && body instanceof FormData) return "[FormData]";
    if (typeof Blob !== "undefined" && body instanceof Blob) return `<Blob ${body.type || "binary"} ${body.size}B>`;
    return stringifySafe(body, { maxLength: limit });
}

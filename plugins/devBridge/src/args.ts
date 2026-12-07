export type Args = Record<string, unknown>;

/** Errors whose message is safe to show to the agent and to log. Never put argument values in one. */
export class ToolError extends Error {}

export const SNOWFLAKE = /^\d{17,20}$/;

export function snowflake(args: Args, key: string): string {
    const value = args[key];
    if (typeof value !== "string" || !SNOWFLAKE.test(value)) throw new ToolError(`${key} must be a Discord ID string.`);
    return value;
}

export function optionalSnowflake(args: Args, key: string): string | undefined {
    return args[key] == null ? undefined : snowflake(args, key);
}

export function text(args: Args, key: string, max: number): string {
    const value = args[key];
    if (typeof value !== "string" || !value.trim()) throw new ToolError(`${key} must be a non empty string.`);
    if (value.length > max) throw new ToolError(`${key} must be at most ${max} characters.`);
    return value;
}

export function optionalText(args: Args, key: string, max: number): string | undefined {
    return args[key] == null ? undefined : text(args, key, max);
}

export function int(args: Args, key: string, min: number, max: number, fallback: number): number {
    const value = args[key] ?? fallback;
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
        throw new ToolError(`${key} must be an integer from ${min} to ${max}.`);
    }
    return value;
}

export function bool(args: Args, key: string, fallback = false): boolean {
    const value = args[key];
    if (value === undefined) return fallback;
    if (typeof value !== "boolean") throw new ToolError(`${key} must be a boolean.`);
    return value;
}

export function oneOf<T extends readonly string[]>(args: Args, key: string, allowed: T, fallback: T[number]): T[number] {
    const value = args[key];
    if (value === undefined) return fallback;
    if (typeof value !== "string" || !allowed.includes(value)) {
        throw new ToolError(`${key} must be one of: ${allowed.join(", ")}.`);
    }
    return value as T[number];
}

export function textArray(args: Args, key: string, max: number): string[] | undefined {
    const value = args[key];
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.some(item => typeof item !== "string")) {
        throw new ToolError(`${key} must be an array of strings.`);
    }
    if (value.length > max) throw new ToolError(`${key} must have at most ${max} items.`);
    return value as string[];
}

export function record(args: Args, key: string): Args {
    const value = args[key] ?? {};
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ToolError(`${key} must be an object.`);
    return value as Args;
}

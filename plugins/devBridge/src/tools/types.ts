import type { Args } from "../args";

export interface Tool {
    name: string;
    title: string;
    description: string;
    inputSchema: Record<string, unknown>;
    /** Actions go through the approval prompt and the rate limit. */
    action?: boolean;
    destructive?: boolean;
    /** Human readable summary shown in the approval dialog. */
    confirm?(args: Args): string | Promise<string>;
    run(args: Args): Promise<unknown> | unknown;
}

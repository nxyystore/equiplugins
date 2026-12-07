import { ToolError } from "./args";

const timestamps: number[] = [];
let lastAction = 0;
let intervalWaiter = false;

/**
 * Sliding-window rate limit plus a fixed gap between actions. Fixed numbers only:
 * no jitter, no simulated typing. A blocked action is rejected with how long to
 * wait; nothing is queued except the single interval wait.
 */
export async function admitAction(
    name: string,
    limits: { maxPerMinute: number; minInterval: number }
): Promise<void> {
    const now = Date.now();
    while (timestamps.length && now - timestamps[0] >= 60_000) timestamps.shift();

    if (limits.maxPerMinute > 0 && timestamps.length >= limits.maxPerMinute) {
        const retryIn = Math.ceil((60_000 - (now - timestamps[0])) / 1000);
        throw new ToolError(
            `The action limit is reached (${limits.maxPerMinute} per minute, from the DevBridge settings). Wait ${retryIn}s, then retry ${name}.`
        );
    }

    if (limits.minInterval > 0) {
        const wait = lastAction + limits.minInterval * 1000 - Date.now();
        if (wait > 0) {
            if (intervalWaiter) throw new ToolError(`Another action is already waiting for the ${limits.minInterval}s interval.`);
            intervalWaiter = true;
            try {
                await new Promise(resolve => setTimeout(resolve, wait));
            } finally {
                intervalWaiter = false;
            }
        }
    }

    lastAction = Date.now();
    timestamps.push(lastAction);
}

export function resetSafeguard(): void {
    timestamps.length = 0;
    lastAction = 0;
    intervalWaiter = false;
}

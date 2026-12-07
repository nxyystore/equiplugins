export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
    time: number;
    level: LogLevel;
    message: string;
}

export const LOG_CAP = 200;

const entries: LogEntry[] = [];
const listeners = new Set<() => void>();

function push(level: LogLevel, message: string): void {
    entries.push({ time: Date.now(), level, message });
    if (entries.length > LOG_CAP) entries.splice(0, entries.length - LOG_CAP);
    for (const listener of [...listeners]) {
        try {
            listener();
        } catch {
            // ignore
        }
    }
}

export const pluginLog = {
    info: (message: string) => push("info", message),
    warn: (message: string) => push("warn", message),
    error: (message: string) => push("error", message),
    list: (): LogEntry[] => [...entries],
    clear: () => {
        entries.length = 0;
        for (const listener of [...listeners]) listener();
    },
    subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
    }
};

export const formatTime = (time: number) => new Date(time).toLocaleTimeString([], { hour12: false });

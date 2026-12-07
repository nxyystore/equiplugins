import { McpServer, type McpToolDescriptor, type ToolCallResult } from "./src/mcp";

interface Sender {
    isDestroyed(): boolean;
    executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
}

let server: McpServer | undefined;

/**
 * Runs in Electron's main process. `tools` is the descriptor list the renderer
 * built; every call is forwarded back into the Discord window, where the plugin
 * applies approvals and the action safeguard before touching anything.
 */
export async function startServer(
    e: { sender: Sender },
    port: unknown,
    token: unknown,
    tools: unknown
): Promise<{ ok: true; port: number } | { ok: false; error: string }> {
    server?.stop();
    server = undefined;

    if (typeof port !== "number" || !Number.isInteger(port) || port < 1024 || port > 65535) {
        return { ok: false, error: "Port must be between 1024 and 65535." };
    }
    if (typeof token !== "string" || token.length < 32) {
        return { ok: false, error: "The bearer token is too short." };
    }
    if (!Array.isArray(tools) || !tools.every(tool => typeof (tool as McpToolDescriptor)?.name === "string")) {
        return { ok: false, error: "Invalid tool list." };
    }

    const instance = new McpServer({
        port,
        token,
        tools: tools as McpToolDescriptor[],
        async callTool(name, args): Promise<ToolCallResult> {
            if (e.sender.isDestroyed()) throw new Error("The Discord window is gone.");
            return (await e.sender.executeJavaScript(
                `Vencord.Plugins.plugins.DevBridge.runTool(${JSON.stringify(name)}, ${JSON.stringify(args)})`,
                true
            )) as ToolCallResult;
        },
        onLog(level, message) {
            const line = `[DevBridge] ${message}`;
            if (level === "error") console.error(line);
            else if (level === "warn") console.warn(line);
            else console.log(line);
        }
    });

    const result = await instance.start();
    if (!result.ok) return result;
    server = instance;
    return { ok: true, port: result.port };
}

export function stopServer(): void {
    server?.stop();
    server = undefined;
}

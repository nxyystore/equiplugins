import type { PluginNative } from "@utils/types";
import { showToast } from "@webpack/common";

import { pluginLog } from "./log";
import type { McpToolDescriptor } from "./mcp";
import type * as NativeModule from "../native";
import { runtime } from "./runtime";
import { settings } from "./settings";
import { tools } from "./tools";

type NativeApi = PluginNative<typeof NativeModule>;

const helpers =
    typeof VencordNative !== "undefined" && VencordNative
        ? (VencordNative.pluginHelpers as Record<string, NativeApi | undefined> | undefined)
        : undefined;

// The folder is devBridge but the plugin name is DevBridge; try both keys so a
// build that keys native modules by directory still finds us.
const Native: NativeApi | undefined = IS_WEB ? undefined : helpers?.DevBridge ?? helpers?.devBridge;

let running = false;
let error: string | undefined;

export const getServerError = (): string | undefined => error;
export const hasNativeModule = (): boolean => !!Native;
export const isRunning = (): boolean => running;

export function setRunning(value: boolean): void {
    running = value;
}

export function newToken(): string {
    return crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
}

function descriptors(): McpToolDescriptor[] {
    return tools.map(tool => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: {
            title: tool.title,
            readOnlyHint: !tool.action,
            destructiveHint: !!tool.destructive,
            openWorldHint: true
        }
    }));
}

export async function restartServer(): Promise<void> {
    if (IS_WEB || !running) return;
    if (!Native) {
        error = "The native module did not load. Rebuild Equicord so src/userplugins/devBridge/native.ts is bundled.";
        pluginLog.error(error);
        return;
    }

    try {
        await Native.stopServer();
    } catch {
        // server was not running
    }
    error = undefined;

    if (!settings.store.mcpServer) {
        pluginLog.info("MCP server is off.");
        return;
    }

    try {
        const result = await Native.startServer(settings.store.port, settings.store.token, descriptors());
        if (result.ok) {
            pluginLog.info(`MCP server listening on http://127.0.0.1:${result.port}/mcp with ${tools.length} tools.`);
            return;
        }
        error = result.error;
        pluginLog.error(`The MCP server did not start: ${result.error}`);
        showToast({ text: `DevBridge: ${result.error}`, variant: "critical" });
    } catch (err) {
        error = "The MCP server crashed while starting.";
        pluginLog.error(`${error} ${(err as Error).message}`);
        showToast({ text: `DevBridge: ${error}`, variant: "critical" });
    }
}

export async function stopServer(): Promise<void> {
    if (!Native) return;
    try {
        await Native.stopServer();
    } catch {
        // nothing to stop
    }
}

runtime.restart = () => void restartServer();

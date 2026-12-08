import { Paragraph } from "@components/Paragraph";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { Alerts } from "@webpack/common";

import { type Args, ToolError } from "./src/args";
import { pluginLog } from "./src/log";
import { installGatewayCapture } from "./src/recorder/gateway";
import { installHttpCapture } from "./src/recorder/rest";
import { applyBufferSize, fluxRecorder, frameRecorder, httpRecorder } from "./src/recorder/state";
import { resetSafeguard, admitAction } from "./src/safeguard";
import { newToken, restartServer, setRunning, stopServer } from "./src/server";
import { settings } from "./src/settings";
import { findTool, tools, type Tool } from "./src/tools";
import { SettingsPanel } from "./src/ui/SettingsPanel";

const logger = new Logger("DevBridge");

let sessionApproved = false;
let disposers: (() => void)[] = [];

function payloadLimit(): number {
    return settings.store.payloadLimitKb * 1024;
}

function installCaptures(): void {
    disposeCaptures();
    disposers = [
        installHttpCapture({
            recorder: httpRecorder,
            enabled: () => settings.store.captureHttp,
            bodyLimit: payloadLimit,
            onLog: (level, message) => pluginLog[level](message)
        }),
        installGatewayCapture({
            frames: frameRecorder,
            flux: fluxRecorder,
            enabled: () => settings.store.captureGateway,
            payloadLimit,
            onLog: (level, message) => pluginLog[level](message)
        })
    ];
}

function disposeCaptures(): void {
    for (const dispose of disposers.reverse()) {
        try {
            dispose();
        } catch {
            // the client may have replaced the patched objects
        }
    }
    disposers = [];
}

async function confirmAction(tool: Tool, summary: string): Promise<boolean> {
    if (sessionApproved || !settings.store.confirmActions) return true;

    const allowed = await new Promise<boolean>(resolve => {
        Alerts.show({
            title: `An agent wants to: ${tool.title}`,
            body: <Paragraph style={{ whiteSpace: "pre-wrap" }}>{summary}</Paragraph>,
            confirmText: "Allow",
            cancelText: "Deny",
            secondaryConfirmText: "Allow until restart",
            onConfirm: () => resolve(true),
            onConfirmSecondary: () => resolve((sessionApproved = true)),
            onCancel: () => resolve(false),
            onCloseCallback: () => resolve(false)
        });
    });

    pluginLog.info(`${allowed ? "Allowed" : "Denied"} ${tool.name}${allowed && sessionApproved ? " until restart" : ""}.`);
    return allowed;
}

function errorMessage(err: unknown): string {
    if (err instanceof ToolError) return err.message;
    const body = (err as { body?: { message?: string } })?.body;
    if (body?.message) return `Discord rejected the request: ${body.message}`;
    logger.error("Tool failed", err);
    return "The tool failed inside Discord.";
}

async function runAction(tool: Tool, args: Args): Promise<unknown> {
    if (!settings.store.allowActions) {
        throw new ToolError("The user has turned off agent actions. Only read tools are available.");
    }
    if (settings.store.pauseActions) {
        throw new ToolError("The user paused agent actions. Read tools keep working.");
    }

    await admitAction(tool.name, {
        maxPerMinute: settings.store.maxActionsPerMinute,
        minInterval: settings.store.minActionInterval
    });

    const summary = (await tool.confirm?.(args)) ?? `${tool.title} with ${JSON.stringify(args)}`;
    if (!(await confirmAction(tool, summary))) throw new ToolError("The user denied this action.");

    return tool.run(args);
}

/** Called from Electron main through VencordNative, and directly by WebMCP-free UI code. */
export async function runTool(name: string, args: Args) {
    const tool = findTool(name);
    try {
        if (!tool) throw new ToolError(`Unknown tool ${name}.`);
        const data = tool.action ? await runAction(tool, args) : await tool.run(args);

        let text: string;
        try {
            text = JSON.stringify(data, null, 2) ?? String(data);
        } catch {
            text = String(data);
        }
        pluginLog.info(`${name} ok`);
        return { isError: false, text, data };
    } catch (err) {
        const text = errorMessage(err);
        pluginLog.warn(`${name} failed: ${text}`);
        return { isError: true, text };
    }
}

export default definePlugin({
    name: "DevBridge",
    description:
        "Exposes the running Discord client to AI agents over a local MCP server: messages as you, a request inspector, raw gateway frames, Flux events and experiment assignments.",
    authors: [{ name: "nxyy", id: 1294504099965829205n }],
    settings,
    runTool,
    settingsAboutComponent: () => <SettingsPanel />,

    start() {
        setRunning(true);
        settings.store.token ||= newToken();
        applyBufferSize(settings.store.bufferSize);
        installCaptures();
        pluginLog.info(`DevBridge started with ${tools.length} tools.`);
        void restartServer();
    },

    stop() {
        setRunning(false);
        disposeCaptures();
        void stopServer();
        resetSafeguard();
        sessionApproved = false;
        httpRecorder.clear();
        frameRecorder.clear();
        fluxRecorder.clear();
    }
});

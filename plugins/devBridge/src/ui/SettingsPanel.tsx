import { Button } from "@components/Button";
import { CodeBlock } from "@components/CodeBlock";
import { Paragraph } from "@components/Paragraph";
import { copyWithToast } from "@utils/discord";
import { useEffect, useReducer } from "@webpack/common";

import { formatTime, pluginLog } from "../log";
import { clearAll, fluxRecorder, frameRecorder, httpRecorder } from "../recorder/state";
import { getServerError, hasNativeModule, newToken, restartServer } from "../server";
import { settings } from "../settings";

function useTick(ms: number): void {
    const [, force] = useReducer((tick: number) => tick + 1, 0);
    useEffect(() => {
        const timer = setInterval(force, ms);
        return () => clearInterval(timer);
    }, [ms]);
}

function LogList() {
    const entries = pluginLog.list().slice(-12).reverse();
    if (!entries.length) return <Paragraph>Nothing logged yet.</Paragraph>;

    return (
        <div
            style={{
                fontFamily: "var(--font-code)",
                fontSize: 12,
                lineHeight: 1.5,
                maxHeight: 200,
                overflowY: "auto",
                padding: 8,
                borderRadius: 4,
                background: "var(--background-secondary)"
            }}
        >
            {entries.map((entry, index) => (
                <div
                    key={`${entry.time}-${index}`}
                    style={{
                        color:
                            entry.level === "error"
                                ? "var(--text-feedback-critical)"
                                : entry.level === "warn"
                                  ? "var(--text-feedback-warning)"
                                  : undefined,
                        whiteSpace: "pre-wrap"
                    }}
                >
                    {formatTime(entry.time)} {entry.level.toUpperCase()} {entry.message}
                </div>
            ))}
        </div>
    );
}

export function SettingsPanel() {
    useTick(1000);

    const { port, token, mcpServer } = settings.use(["port", "token", "mcpServer"]);
    const url = `http://127.0.0.1:${port}/mcp`;
    const claudeCommand = `claude mcp add --transport http discord ${url} --header "Authorization: Bearer ${token}"`;
    const jsonConfig = JSON.stringify(
        { mcpServers: { discord: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } },
        null,
        2
    );

    if (IS_WEB) {
        return (
            <Paragraph>
                The MCP server needs the desktop app. The devtools recorders still work in the browser build, tools are
                just not exposed over HTTP.
            </Paragraph>
        );
    }

    if (!hasNativeModule()) {
        return (
            <Paragraph style={{ color: "var(--text-feedback-critical)" }}>
                The native module is missing, so the MCP server cannot start. Rebuild Equicord from source with the
                plugin in <code>src/userplugins/devBridge</code>.
            </Paragraph>
        );
    }

    if (!mcpServer) return <Paragraph>The MCP server is off.</Paragraph>;

    const serverError = getServerError();

    return (
        <>
            {serverError ? (
                <Paragraph style={{ color: "var(--text-feedback-critical)" }}>{serverError}</Paragraph>
            ) : (
                <Paragraph>
                    Agents connect to {url} with the bearer token below. Treat the token like a password: anyone holding
                    it can read the captured traffic and act as you when actions are allowed.
                </Paragraph>
            )}

            <CodeBlock lang="sh" content={claudeCommand} />

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                <Button size="small" onClick={() => copyWithToast(claudeCommand)}>
                    Copy Claude Code command
                </Button>
                <Button size="small" variant="secondary" onClick={() => copyWithToast(jsonConfig)}>
                    Copy MCP JSON
                </Button>
                <Button
                    size="small"
                    variant="secondary"
                    onClick={() => {
                        settings.store.token = newToken();
                        void restartServer();
                    }}
                >
                    Regenerate token
                </Button>
                <Button
                    size="small"
                    variant="secondary"
                    onClick={() => {
                        clearAll();
                        pluginLog.info("Cleared captured requests, frames and Flux events.");
                    }}
                >
                    Clear buffers
                </Button>
                <Button
                    size="small"
                    variant="secondary"
                    onClick={() =>
                        copyWithToast(
                            pluginLog
                                .list()
                                .map(entry => `${formatTime(entry.time)} ${entry.level.toUpperCase()} ${entry.message}`)
                                .join("\n")
                        )
                    }
                >
                    Copy logs
                </Button>
            </div>

            <Paragraph>
                {httpRecorder.size} requests · {frameRecorder.size} frames · {fluxRecorder.size} Flux events ·{" "}
                {settings.store.payloadLimitKb} KiB payload cap
            </Paragraph>

            <LogList />
        </>
    );
}

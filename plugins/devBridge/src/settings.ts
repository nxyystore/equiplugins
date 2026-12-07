import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { applyBufferSize } from "./recorder/state";
import { runtime } from "./runtime";

export const settings = definePluginSettings({
    mcpServer: {
        type: OptionType.BOOLEAN,
        description: "Run a local MCP server on 127.0.0.1 so agents can inspect the client and act as you.",
        default: true,
        target: "DESKTOP",
        onChange: () => runtime.restart()
    },
    port: {
        type: OptionType.NUMBER,
        description: "Port of the local MCP server on 127.0.0.1.",
        default: 5003,
        target: "DESKTOP",
        isValid: (value: number) => (Number.isInteger(value) && value >= 1024 && value <= 65535) || "Use a port between 1024 and 65535.",
        onChange: () => runtime.restart()
    },
    token: {
        type: OptionType.STRING,
        description: "Bearer token agents must send. Generated automatically.",
        default: "",
        hidden: true
    },
    captureHttp: {
        type: OptionType.BOOLEAN,
        description: "Record Discord API, fetch and XHR requests with redacted headers and capped bodies.",
        default: true
    },
    captureGateway: {
        type: OptionType.BOOLEAN,
        description: "Record raw gateway WebSocket frames and every Flux dispatch.",
        default: true
    },
    bufferSize: {
        type: OptionType.NUMBER,
        description: "How many HTTP requests to keep in memory. Gateway frames and Flux events keep twice that.",
        default: 1000,
        isValid: (value: number) => (Number.isInteger(value) && value >= 50 && value <= 10000) || "Use a whole number from 50 to 10000.",
        onChange: (value: number) => applyBufferSize(value)
    },
    payloadLimitKb: {
        type: OptionType.NUMBER,
        description: "Largest request, response or event payload kept per entry, in KiB.",
        default: 32,
        isValid: (value: number) => (Number.isInteger(value) && value >= 4 && value <= 256) || "Use a whole number from 4 to 256."
    },
    allowActions: {
        type: OptionType.BOOLEAN,
        description: "Allow agents to send messages, navigate, replay requests and clear buffers. When off, only read tools work.",
        default: true
    },
    confirmActions: {
        type: OptionType.BOOLEAN,
        description: "Ask before every action an agent takes.",
        default: true
    },
    pauseActions: {
        type: OptionType.BOOLEAN,
        description: "Reject every action while read tools keep working.",
        default: false
    },
    maxActionsPerMinute: {
        type: OptionType.NUMBER,
        description: "Most actions agents may take in any one minute. 0 means no limit.",
        default: 10,
        isValid: (value: number) => (Number.isInteger(value) && value >= 0) || "Use a whole number, 0 or more."
    },
    minActionInterval: {
        type: OptionType.NUMBER,
        description: "Fixed minimum gap in seconds between two actions. 0 turns it off.",
        default: 2,
        isValid: (value: number) => (Number.isFinite(value) && value >= 0 && value <= 60) || "Use a number of seconds from 0 to 60."
    }
});

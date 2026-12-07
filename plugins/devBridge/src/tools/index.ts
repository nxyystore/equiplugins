import { discordTools } from "./discord";
import { devtoolsTools } from "./devtools";
import type { Tool } from "./types";

export const tools: Tool[] = [...discordTools, ...devtoolsTools];

export function findTool(name: string): Tool | undefined {
    return tools.find(tool => tool.name === name);
}

export type { Tool };

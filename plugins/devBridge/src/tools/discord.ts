import { ChannelStore, GuildStore, MessageStore, PermissionStore, RestAPI, SelectedChannelStore, UserStore } from "@webpack/common";
import { findByPropsLazy } from "@webpack";

import { type Args, int, optionalSnowflake, snowflake, text, ToolError } from "../args";
import { redactUrl } from "../recorder/serialize";
import type { Tool } from "./types";

const SEND_MESSAGES = 1n << 11n;
const TEXT_CHANNEL_TYPES = new Set([0, 5, 15]);
const THREAD_TYPES = new Set([10, 11, 12]);

const clipper = (value: string, max: number) => (value.length > max ? `${value.slice(0, max)}…` : value);

function userSummary(user: any) {
    if (!user) return undefined;
    return {
        id: user.id,
        username: user.username,
        global_name: user.globalName ?? user.global_name ?? null,
        bot: !!user.bot
    };
}

function channelName(channel: any) {
    if (!channel) return undefined;
    if (channel.name) return channel.name;
    const recipients = channel.recipients ?? [];
    if (recipients.length) return recipients.map((id: string) => UserStore.getUser(id)?.username ?? id).join(", ");
    return channel.id;
}

function canSend(channel: any): boolean | undefined {
    try {
        return !!PermissionStore.can(SEND_MESSAGES, channel);
    } catch {
        return undefined;
    }
}

function guildChannels(guildId: string): any[] {
    const store: any = ChannelStore;
    const direct = store.getMutableGuildChannelsForGuild?.(guildId);
    if (direct) return Object.values(direct);
    const all = store.getMutableGuildChannels?.();
    if (all) return Object.values(all).filter((channel: any) => channel?.guild_id === guildId);
    return Object.values(store.getChannels?.() ?? {}).filter((channel: any) => channel?.guild_id === guildId);
}

function cachedMessages(channelId: string): any[] {
    try {
        const messages: any = MessageStore.getMessages(channelId);
        if (!messages) return [];
        if (typeof messages.toArray === "function") return messages.toArray();
        if (Array.isArray(messages._array)) return messages._array;
        if (messages._map) return Object.values(messages._map);
        if (Array.isArray(messages)) return messages;
    } catch {
        // channel not cached
    }
    return [];
}

function summarizeMessage(message: any) {
    return {
        id: message.id,
        channel_id: message.channel_id,
        type: message.type,
        timestamp: message.timestamp,
        edited_timestamp: message.edited_timestamp ?? null,
        author: userSummary(message.author),
        content: clipper(String(message.content ?? ""), 2000),
        attachments: (message.attachments ?? []).slice(0, 10).map((attachment: any) => ({
            id: attachment.id,
            filename: attachment.filename,
            size: attachment.size,
            content_type: attachment.content_type ?? null,
            url: redactUrl(String(attachment.url ?? ""))
        })),
        embed_count: (message.embeds ?? []).length,
        components: (message.components ?? []).length,
        referenced_message_id: message.message_reference?.message_id ?? null
    };
}

function navigateToChannel(channelId: string, messageId?: string) {
    const router: any =
        findByPropsLazy("transitionToChannel") ??
        findByPropsLazy("selectChannel") ??
        findByPropsLazy("transitionTo");

    if (typeof router?.transitionToChannel === "function") return router.transitionToChannel(channelId, messageId);
    if (typeof router?.selectChannel === "function") return router.selectChannel(channelId);
    if (typeof router?.transitionTo === "function") {
        const channel = ChannelStore.getChannel(channelId);
        const guildId = channel?.guild_id ? `/${channel.guild_id}` : "/@me";
        return router.transitionTo(`/channels${guildId}/${channelId}${messageId ? `/${messageId}` : ""}`);
    }
    throw new ToolError("Could not find the client's channel router. Open the channel manually.");
}

export const discordTools: Tool[] = [
    {
        name: "get_context",
        title: "Get current context",
        description: "Signed in user, selected guild and channel. Call this first.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        run() {
            const me = UserStore.getCurrentUser();
            const channelId = SelectedChannelStore.getChannelId();
            const channel = channelId ? ChannelStore.getChannel(channelId) : undefined;
            const guild = channel?.guild_id ? GuildStore.getGuild(channel.guild_id) : undefined;
            return {
                user: userSummary(me),
                channel: channel ? { id: channel.id, name: channelName(channel), type: channel.type, guild_id: channel.guild_id ?? null } : null,
                guild: guild ? { id: guild.id, name: guild.name } : null
            };
        }
    },
    {
        name: "list_guilds",
        title: "List servers",
        description: "The servers the signed in user is in, with ids, names and member counts.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        run() {
            const guilds = Object.values(GuildStore.getGuilds() ?? {}) as any[];
            return {
                count: guilds.length,
                guilds: guilds.map(guild => ({
                    id: guild.id,
                    name: guild.name,
                    member_count: guild.memberCount ?? null,
                    owner_id: guild.ownerId ?? null
                }))
            };
        }
    },
    {
        name: "list_channels",
        title: "List channels",
        description: "Visible text and forum channels of a server, with whether the user can send there.",
        inputSchema: {
            type: "object",
            properties: { guild_id: { type: "string", description: "Server id." } },
            required: ["guild_id"]
        },
        run(args: Args) {
            const guildId = snowflake(args, "guild_id");
            const channels = guildChannels(guildId)
                .filter(channel => TEXT_CHANNEL_TYPES.has(channel.type) || THREAD_TYPES.has(channel.type))
                .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

            return {
                guild_id: guildId,
                channels: channels.map(channel => ({
                    id: channel.id,
                    name: channelName(channel),
                    type: channel.type,
                    parent_id: channel.parent_id ?? null,
                    position: channel.position ?? null,
                    can_send: canSend(channel) ?? null
                }))
            };
        }
    },
    {
        name: "list_dms",
        title: "List DMs",
        description: "Direct messages and group DMs, most recent first.",
        inputSchema: {
            type: "object",
            properties: { limit: { type: "number", description: "1 to 100, default 50." } },
            additionalProperties: false
        },
        run(args: Args) {
            const limit = int(args, "limit", 1, 100, 50);
            const store: any = ChannelStore;
            const channels: any[] =
                store.getSortedPrivateChannels?.() ??
                Object.values(store.getPrivateChannels?.() ?? {}).sort(
                    (a: any, b: any) => Number(b.lastMessageId ?? 0) - Number(a.lastMessageId ?? 0)
                );

            return {
                count: channels.length,
                dms: channels.slice(0, limit).map(channel => ({
                    id: channel.id,
                    type: channel.type,
                    name: channelName(channel),
                    recipients: (channel.recipients ?? []).map((id: string) => userSummary(UserStore.getUser(id)) ?? { id }),
                    last_message_id: channel.lastMessageId ?? null
                }))
            };
        }
    },
    {
        name: "read_messages",
        title: "Read messages",
        description: "Recent messages of a channel from the client cache, or from the API when paging with before.",
        inputSchema: {
            type: "object",
            properties: {
                channel_id: { type: "string" },
                limit: { type: "number", description: "1 to 100, default 25." },
                before: { type: "string", description: "Message id to page before." }
            },
            required: ["channel_id"]
        },
        async run(args: Args) {
            const channelId = snowflake(args, "channel_id");
            const limit = int(args, "limit", 1, 100, 25);
            const before = optionalSnowflake(args, "before");

            let source: "cache" | "rest" = "cache";
            let messages = before ? [] : cachedMessages(channelId).slice().reverse();

            if (!messages.length || before) {
                source = "rest";
                const fetched = await RestAPI.get({
                    url: `/channels/${channelId}/messages`,
                    query: { limit, ...(before && { before }) }
                });
                messages = Array.isArray(fetched) ? fetched : [];
            }

            return { channel_id: channelId, source, messages: messages.slice(0, limit).map(summarizeMessage) };
        }
    },
    {
        name: "search_messages",
        title: "Search messages",
        description: "Discord message search inside a server or a channel.",
        inputSchema: {
            type: "object",
            properties: {
                query: { type: "string", description: "Search text." },
                guild_id: { type: "string" },
                channel_id: { type: "string" },
                limit: { type: "number", description: "1 to 25, default 10." }
            },
            required: ["query"]
        },
        async run(args: Args) {
            const query = text(args, "query", 200);
            const limit = int(args, "limit", 1, 25, 10);
            const guildId = optionalSnowflake(args, "guild_id");
            const channelId = optionalSnowflake(args, "channel_id");
            if (!guildId && !channelId) throw new ToolError("Provide guild_id or channel_id.");

            const result = await RestAPI.get({
                url: guildId ? `/guilds/${guildId}/messages/search` : `/channels/${channelId}/messages/search`,
                query: { content: query, limit }
            });

            const groups: any[][] = Array.isArray(result?.messages) ? result.messages : [];
            return {
                total_results: result?.total_results ?? groups.length,
                messages: groups
                    .slice(0, limit)
                    .filter(group => Array.isArray(group) && group.length > 0)
                    .map(group => summarizeMessage(group[0]))
                    .filter(message => !!message.id)
            };
        }
    },
    {
        name: "get_user",
        title: "Get user",
        description: "Basic profile of a user the client knows.",
        inputSchema: {
            type: "object",
            properties: { user_id: { type: "string" } },
            required: ["user_id"]
        },
        run(args: Args) {
            const userId = snowflake(args, "user_id");
            const user = UserStore.getUser(userId);
            if (!user) throw new ToolError("That user is not cached in this client.");
            return userSummary(user);
        }
    },
    {
        name: "open_channel",
        title: "Open channel",
        description: "Navigates the client to a channel, optionally to a specific message. Action.",
        action: true,
        inputSchema: {
            type: "object",
            properties: { channel_id: { type: "string" }, message_id: { type: "string" } },
            required: ["channel_id"]
        },
        confirm: (args: Args) => `Open channel ${String(args.channel_id)}${args.message_id ? ` at message ${String(args.message_id)}` : ""}.`,
        async run(args: Args) {
            navigateToChannel(snowflake(args, "channel_id"), optionalSnowflake(args, "message_id"));
            return { ok: true };
        }
    },
    {
        name: "send_message",
        title: "Send message",
        description: "Sends a message or a reply as the signed in user. Action.",
        action: true,
        inputSchema: {
            type: "object",
            properties: {
                channel_id: { type: "string" },
                content: { type: "string", description: "Message text, up to 2000 characters." },
                reply_to: { type: "string", description: "Message id to reply to." }
            },
            required: ["channel_id", "content"]
        },
        confirm(args: Args) {
            const content = String(args.content ?? "");
            return `Send to channel ${String(args.channel_id)}${args.reply_to ? ` as a reply to ${String(args.reply_to)}` : ""}:\n${clipper(content, 300)}`;
        },
        async run(args: Args) {
            const channelId = snowflake(args, "channel_id");
            const content = text(args, "content", 2000);
            const replyTo = optionalSnowflake(args, "reply_to");

            const response = await RestAPI.post({
                url: `/channels/${channelId}/messages`,
                body: {
                    content,
                    nonce: `${Date.now()}`,
                    ...(replyTo && {
                        message_reference: { message_id: replyTo, channel_id: channelId }
                    })
                }
            });

            return { id: response?.id ?? null, channel_id: channelId, timestamp: response?.timestamp ?? null };
        }
    }
];

# DevBridge

An Equicord userplugin that exposes your running Discord client to AI agents over a
local MCP server, and gives those agents a devtools view: every HTTP request the
client makes, every raw gateway frame, every Flux dispatch, and the experiment
assignments hiding in all of it.

It is built on the same shape as AgentBridge: an HTTP MCP server in Electron's
main process, tool calls forwarded into the Discord window with
`executeJavaScript`, approvals in Discord for anything that changes state.

## Install

Needs a source build of Equicord.

```shell
cp -r plugins/devBridge <Equicord>/src/userplugins/devBridge
cd <Equicord>
pnpm build
```

Then enable **DevBridge** in Settings → Equicord → Plugins. The settings panel
shows the endpoint, the bearer token, copy buttons for the Claude Code command
and the MCP JSON config.

The native module lives in `native.ts` at the plugin root, next to `index.tsx`.
Equicord's build globs `src/userplugins/<plugin>/native.ts` (or
`native/index.ts`) into `~pluginNatives`, so those two files must stay at the top
of the folder — everything else can live under `src/`. The plugin looks up both
`pluginHelpers.DevBridge` and `pluginHelpers.devBridge`; if neither exists the
settings panel says so instead of failing silently.

## Connect an agent

The server listens on `http://127.0.0.1:5003/mcp` and requires the bearer token
from the settings panel.

```shell
claude mcp add --transport http discord http://127.0.0.1:5003/mcp --header "Authorization: Bearer <token>"
```

Other clients:

```json
{
  "mcpServers": {
    "discord": {
      "type": "http",
      "url": "http://127.0.0.1:5003/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

The server speaks the stateless `2026-07-28` protocol (`server/discover`), and
the legacy `2025-11-25`, `2025-06-18` and `2025-03-26` revisions with the
`initialize` handshake. Notifications get `202`.

## Tools

Read tools never prompt. Actions go through **Allow actions**, the rate limit and
the approval dialog.

| Tool | Kind | What it does |
| --- | --- | --- |
| `get_context` | read | Signed in user, selected server and channel |
| `list_guilds` | read | Your servers |
| `list_channels` | read | Text, forum and thread channels of a server, with `can_send` |
| `list_dms` | read | DMs and group DMs, most recent first |
| `read_messages` | read | Cached messages, or the API when paging with `before` |
| `search_messages` | read | Discord search in a server or a channel |
| `get_user` | read | Basic user info from the client cache |
| `devtools_state` | read | Buffer sizes, caps, capture flags, MCP port |
| `net_requests` | read | Requests from RestAPI, fetch and XHR, filterable by method, URL, status, source, time |
| `net_request` | read | One request with redacted headers and capped bodies |
| `net_wait` | read | Waits for the next request matching a method or URL substring |
| `net_replay` | action | Re-sends a captured request |
| `ws_frames` | read | Raw gateway WebSocket frames, both directions, filterable by op, event, direction, time |
| `ws_frame` | read | One frame in full |
| `ws_wait` | read | Waits for the next frame matching an event or opcode |
| `flux_events` | read | Flux dispatches, filterable by exact type or prefix |
| `flux_event` | read | One dispatch in full |
| `flux_wait` | read | Waits for the next dispatch of a set of types or a prefix |
| `experiments_list` | read | Experiment assignments merged from the client store and captured payloads |
| `experiment_history` | read | Flux actions that mention experiments |
| `open_channel` | action | Navigates the client, optionally to a message |
| `send_message` | action | Sends a message or a reply as you |
| `devtools_clear` | action | Clears captured requests, frames or Flux events |

## How the capture works

Three recorders, each a bounded ring buffer; ids are monotonic so an agent can
page through entries while old ones are evicted.

**HTTP** — `src/recorder/rest.ts` wraps three layers:

1. the client's `RestAPI` object, so every Discord API call the UI makes is
   recorded even if it bypasses the global `fetch`;
2. `globalThis.fetch`, with `response.clone()` so the real response is never
   consumed;
3. `XMLHttpRequest.prototype.open/send` for older paths and asset requests.

A call that goes through RestAPI and then fetch is deduped inside a 10 ms
window. `source` tells you which layer saw it. RestAPI successes record
`status: 200` with the parsed body because the wrapper never sees the real status
line; failures carry the HTTP status from the thrown error.

**Gateway** — `src/recorder/gateway.ts` replaces the `WebSocket` constructor
(prototype and statics preserved, so `instanceof` still works) and attaches a
message listener plus a `send` wrapper per socket. Inbound and outbound frames
are parsed for `op`, `t` and `s`, then snapshotted.

**Flux** — the same module wraps `FluxDispatcher.dispatch`. The wrapper always
calls the original with the original arguments and returns its result, so
patches from other plugins (including Experiments) keep working; nothing is
swallowed, reordered or replaced.

## Experiments

`experiments_list` merges two independent sources:

- `ExperimentStore.getRegisteredExperiments()` and `getUserExperimentBucket()`
  when the store exposes them (all accessors are optional and failures degrade
  to `available: false`);
- every captured gateway payload, where arrays under any `*experiment*` key are
  flattened into `{ id, bucket, type, revision }` entries.

The second source is why the tool still works when Discord changes the store or
when the **Experiments** plugin is enabled: DevBridge never patches the store,
never toggles a bucket and never calls into the experiments plugin. It only reads
what the client already received and dispatched, so the two plugins do not fight
over a patch. Turning an experiment on still belongs to the Experiments plugin.

## Replay

`net_replay` refuses to guess. Discord API URLs (`/api/v9/...`) are re-issued
through the client's own `RestAPI`, so authentication comes from the live
session. Other URLs are fetched with cookies included.

Bodies are replayed only when the captured body was not truncated and contains
no redaction marker, because replaying half a JSON body would be worse than not
replaying it. Credential headers are never stored, so they are never replayed.

## Redaction and limits

- `Authorization`, `Cookie`, `Set-Cookie`, `X-Super-Properties`, token, secret
  and password headers are stored as `<redacted>`.
- `"token"`, `"password"`, `"secret"`, `"mfa_code"`, `"client_secret"`,
  `"access_token"` and `"refresh_token"` JSON fields are masked, as are
  `token=`, `secret=`, `key=`, `sig=` query parameters.
- Bodies, payloads and frames are capped at **Payload limit** KiB each
  (default 32, max 256).
- The **Buffer size** setting caps stored requests; frames and Flux events keep
  twice that.
- Binary frames and non-textual responses are recorded as a size and type, not
  as content.

Captured payloads still contain private message text and user data. The token
guards `127.0.0.1` only, foreign `Origin` headers are rejected, bodies are capped
at 1 MiB, and the server binds to loopback.

## Development

```shell
npm install
npm test          # unit tests for the recorders, redaction, argument validation and MCP server
npm run typecheck # standalone typecheck against the shims in dev-shims/
```

Tests live in `tests/` at the repository root, outside this folder, so copying
`plugins/devBridge` into `src/userplugins` never drags `vitest` into Equicord's
typecheck. Likewise `dev-shims/equicord.d.ts` only exists so the plugin
typechecks outside an Equicord checkout; Equicord's own tsconfig and real
modules replace it in the client.

## License

GPL-3.0-or-later, like Equicord and Vencord.

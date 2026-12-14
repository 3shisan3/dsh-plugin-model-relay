# Model Relay

[简体中文](README.md) · English

Model Relay tries your selected model first. If it fails before streaming starts, the plugin tries your backups in order. It is off by default and requires no extra gateway, API key copies, or changes to DeepSeek Harness (DSH).

> DSH `0.3.0-rc.1` (`>=0.3.0-rc.1 <0.4.0`, peer `@deepseek-ai/dsh-llm`).

## Install

> Before enabling: failover (including compaction) sends the turn's context—possibly attachments and tool details—to the backup provider and may cost money. Only add providers you trust and are authorized to use.

1. Clone this repository, then pick this folder under Plugins → Add Plugin.
2. In Settings → Model Relay, add 1–8 backups from your local model catalog and order them.
3. Start with "Scheduled tasks only", enable Model Relay and save; turn it off and save to stop.

## How it works

For example, if **A** runs out of credit and **B** hits a rate limit, **C** answers. Each request starts with **A** again. Model Relay skips duplicate provider/model pairs and leaves the default model and session label unchanged. Check Recent Events to see which model responded.

## Scope

- Scheduled tasks only: uses the latest user message's structured `schedule` source, never prompt guessing.
- All sessions: scheduled tasks, chats, subagents; Agent loop requests only, never background calls like titles.
- Compaction for all sessions: a global option that requires Model Relay to be enabled; it covers other sessions' compaction, so use a large enough window.

## Limits

- Switches before the first chunk only; after any chunk (reasoning, tool calls, usage), failures are not relayed.
- `llm/stream` only: request-preparation failures, adapters without timeouts, oversized context and external CLIs are out.
- No turn replay, task rebuild or tool execution; backups keep messages and tools but use that model's own reasoning/generation defaults.
- Triggers: 402/408/429/5xx and network/quota errors; 401/403/451, aborts, safety limits, context length and 400 do not switch. Settings apply to sessions in the same DSH profile.

## Privacy and security

- No stored keys: backups are prepared via DSH's model service.
- Latest 24 events stay in memory (time, provider, model, result); no bodies or raw errors.
- Settings live in `model-relay/settings` (checked by `revision`); the local endpoint requires same-origin, JSON, `x-model-relay: 1`, 16 KiB cap.

## Testing

Node.js `>=22.16`: `npm test` (local mocks, no online quota), `npm pack --dry-run`.

## Attribution

[Repository](https://github.com/3shisan3/dsh-plugin-model-relay) · [MIT License](LICENSE)

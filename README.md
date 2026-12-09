# oMLX Translate for Bob

Bob translation plugin for local [oMLX](https://github.com/jundot/omlx) models.

## What It Supports

- OpenAI-compatible oMLX endpoint: `POST /v1/chat/completions`
- Optional API key auth
- Bob streaming output
- `stream_options.include_usage`
- Reasoning display through `reasoning_content` or `<think>...</think>`
- Advanced oMLX/OpenAI-compatible request fields through `Extra JSON Body`
- Model validation through `GET /v1/models`
- Static model selector for this Mac's current oMLX-discovered models
- Visible speed report by translating `/omlx-test`

## Setup

1. Start oMLX and confirm the API works:

   ```bash
   curl -s -H 'Authorization: Bearer 1234' http://127.0.0.1:8000/v1/models
   ```

2. Install `omlx-translate.bobplugin` in Bob.
3. Fill plugin settings:

   - `oMLX Base URL`: `http://127.0.0.1:8000/v1`
   - `API Key`: your oMLX key, or leave empty if localhost auth is disabled
   - `Model`: choose one listed model, or choose `Custom Model ID`
   - `Custom Model ID`: one id from `/v1/models` when using the custom option

## Test Model Speed

Use either method:

- Click Bob's plugin validation button. The plugin sends a short test request and writes speed details to Bob logs.
- Translate this exact text to display a visible speed report in Bob:

  ```text
  /omlx-test
  ```

The report includes latency, prompt/completion/total tokens when oMLX returns usage data, output token/s, character/s, and a response preview.

## Advanced Body Example

```json
{
  "top_p": 0.9,
  "reasoning_effort": "low"
}
```

`messages` and `stream` are controlled by the plugin and are not overridden by `Extra JSON Body`.

## Package

Run from this directory:

```bash
zip -r omlx-translate.bobplugin info.json main.js README.md
```

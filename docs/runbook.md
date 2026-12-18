# Running VoiceFlow AI

## Choose an environment

| Mode | Services | Use |
|---|---|---|
| [Public demo](https://legendaryakshat.github.io/VoiceFlowAI/) | Next.js export, SQLite in WebAssembly, optional Python | Explore both roles without signing in |
| Local | Python API, SQLite, Next.js | Develop, run tests and present the demo without Docker |
| Compose | FastAPI, PostgreSQL 16 with pgvector, Next.js | Exercise the production web build with a persistent local database |
| Compose with voice | Compose services plus a LiveKit worker | Test calls with your own LiveKit, Deepgram and ElevenLabs accounts |

All modes use fictional data. Create a new session from the sidebar to start a fresh customer with three example orders. The original sessions stay available in the same browser. The operator queue and service calendar span customers within the current browser profile on Pages or within the same server on Docker.

## GitHub Pages demo

The [public workspace](https://legendaryakshat.github.io/VoiceFlowAI/) starts a TypeScript worker and SQLite alongside the interface. Open the [Python version](https://legendaryakshat.github.io/VoiceFlowAI/?engine=python) to run the Python modules directly through Pyodide. Only this link loads the Python runtime. Each browser profile has a separate SQLite database persisted in IndexedDB. Returning to the same browser profile restores prior conversations. For a fresh private walkthrough, open a private browsing window. Use synthetic messages only. Browser speech can send audio to the browser vendor.

The build uses Node 24, npm and Python 3.12. From the repository root run the following commands.

```sh
cd web
npm ci
npm run build:demo
python ../scripts/serve_demo.py
```

Open [the local export](http://127.0.0.1:4173/VoiceFlowAI/). In a second terminal set `TEST_ORIGIN` to `http://127.0.0.1:4173/VoiceFlowAI/` including the trailing slash. From `web/`, run `npx playwright install chromium` and `npm run test:e2e`.

To measure startup, run `npm run measure:demo` from `web/`. By default the script uses three fresh browser contexts and the local export. Set `TEST_ORIGIN` to the [public URL](https://legendaryakshat.github.io/VoiceFlowAI/) for a network measurement and `PW_CHANNEL=chrome` to use installed Chrome. Each timing starts at navigation and ends at first paint, the visible tracking button, the first answer or the completed lookup of #1042. Compare medians under the same browser and network conditions. The workflow measures the local export, so its numbers exclude CDN latency.

The build caps the default worker at 1.1 MB before HTTP compression. It generates the schema and catalog from an empty Python desk. When changing support behavior, update both the Python modules and [the browser implementation](../web/demo/) and extend [the shared scenarios](../voiceflow/scenarios.json). The Pages tests compare the two workers' replies, choices, sources, routes and case outcomes. They also check the default network requests, switching engines in a saved session and competing appointment reservations.

The build verifies Python wheels against Pyodide’s lockfile and packages only the listed application modules. GitHub Actions uploads only `web/out/` after browser tests pass. Push application changes to `main` to republish, or run [Publish recruiter demo](https://github.com/LegendaryAkshat/VoiceFlowAI/actions/workflows/pages.yml) manually. Documentation-only changes leave the current deployment in place.

## Local installation

Use Python 3.12, uv and Node.js 24 with npm. Run commands from the repository root unless noted. The local database is created at `voiceflow.db`. The API reads a root `.env` when present.

**Terminal 1**

```sh
uv sync --locked
uv run --no-sync uvicorn voiceflow.api:app --host 127.0.0.1 --port 8000
```

**Terminal 2**

```sh
cd web
npm ci
npm run dev -- -H 127.0.0.1 -p 3000
```

Open [the studio](http://127.0.0.1:3000). Next.js forwards `/api/*` to FastAPI. [Health](http://127.0.0.1:3000/api/health) should return `status=ok`. Interactive OpenAPI documentation is available on [the API port](http://127.0.0.1:8000/docs).

If the defaults are busy, use `--port 8067` for uvicorn. In the web terminal set `$env:API_ORIGIN="http://127.0.0.1:8067"` in PowerShell or `export API_ORIGIN=http://127.0.0.1:8067` in Bash, then run `npm run dev -- -H 127.0.0.1 -p 3067`. The web process reads its own environment. A root `.env` alone does not change the local Next.js rewrite. Rebuild the web image when changing its upstream address.

## Docker Compose

Use Compose v2.24+ for optional environment files. The Compose network uses `db:5432` and `api:8000` internally. Only the API and web ports bind to loopback. Set `API_PORT` and `WEB_PORT` in the root `.env` to change host ports. The Compose database URL takes precedence over the local SQLite setting.

```sh
docker compose up --build --wait
docker compose ps
docker compose logs --tail 100 api web
docker compose down
```

To connect a local API to a separate PostgreSQL installation, install pgvector in the server, create a dedicated database and set `DATABASE_URL=postgresql+psycopg://USER:PASSWORD@HOST:5432/DATABASE`. Startup creates the vector extension and schema and upserts eight catalog entries. A DBA can enable the extension in advance if the application role lacks that permission. Existing schemas need an explicit migration for incompatible changes. Back up persistent data before upgrades.

## Configure integrations

Copy [the example environment](../.env.example) to `.env` and edit it locally. Keep credentials out of the browser, Git history, screenshots and support messages. Restart the relevant services after changes.

| Variables | Effect |
|---|---|
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Enable LangChain structured classification and grounded sentence selection for free-form queries. The model receives redacted questions and candidate guide text. Rules handle explicit actions and confirmation. |
| `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL` | Send a `support.turn` observation with intent, route, channel, processing time and validation score. Set the base URL for your region or self-hosted instance. |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Issue five-minute join tokens for unique support rooms. Use a WebSocket URL accessible to both the worker and browser. |
| `DEEPGRAM_API_KEY`, `ELEVEN_API_KEY`, `ELEVEN_VOICE_ID` | Enable transcription and synthesis. Use a voice available to your ElevenLabs account. |
| `DEMO_MODE`, `OPERATOR_TOKEN` | Disable demo access by setting `DEMO_MODE=false` and supplying a unique token of at least 32 characters. Enter the token in Operator desk. |

### Voice calls

Without provider credentials, open the studio directly over HTTPS or localhost. Select **Start voice call**, allow microphone access, and wait for **Listening** after the greeting. Say “Track order one zero four two” and pause. The app pauses recognition during playback. **End call** releases the microphone. Outside a call, **Play reply** and **Stop playback** work without microphone access.

Browser speech services may process audio remotely. If recognition fails or stalls, the studio switches to an English Vosk model in a worker. Select **Use device** while listening to switch sooner. Wait for **Listening on device** and repeat the question. The model downloads on demand (about 42 MB) and is cached in IndexedDB when available. On-device calls and failed browser synthesis use SVOX Pico through Web Audio. The app stores the transcript and channel without saving raw audio.

If the browser blocks the microphone, allow access in both site and operating system settings and start a new call. For silent audio, check the tab mute setting and selected output device. Open embedded links in a full browser tab. On-device recognition requires microphone capture, Web Audio with AudioWorklet, WebAssembly and enough browser storage for the model.

The build [verifies the speech downloads](../web/scripts/voice-assets.mjs) against pinned SHA-256 digests and serves all [speech assets](../web/speech/NOTICE.txt) from the same origin. For repeat builds, set `VOICE_ASSET_CACHE` to a persistent directory. The default is `web/node_modules/.cache/voiceflow`.

With all five provider credentials present, the API selects LiveKit. The browser publishes microphone audio and subscribes to synthesized speech. Use the same database and provider settings for API and worker. The worker receives its customer binding from the signed dispatch metadata. If the worker is offline, end the call and continue in chat.

```sh
docker compose --profile voice up --build --wait
docker compose --profile voice logs -f voice
```

For a local worker, use a third terminal at the repository root.

```sh
uv sync --locked --extra voice
uv run --no-sync python -m voiceflow.worker dev
```

**Live smoke test** · Provider traffic can incur charges. With your own test accounts configured, check that health reports `voice=livekit`, start a call and wait for the greeting. Say “Track order one zero four two.” Confirm that the transcript shows a microphone icon and a reply with the correct tracking ID. Ask to book a visit, say “option two,” then “cancel.” No booking should appear. Request a human and reply from a second browser's operator desk. End the call and confirm the transcript is still available. Verify the trace in your own Langfuse project if enabled.

## API walkthrough

The following Python example uses a local synthetic account. Run it with the project interpreter.

```python
from uuid import uuid4
import httpx

with httpx.Client(base_url="http://127.0.0.1:8000/api/", timeout=20) as client:
    account = client.post("threads").raise_for_status().json()
    client.headers["Authorization"] = "Bearer " + account["secret"]
    path = f"threads/{account['id']}/messages"
    for message in ["Track my order", "1042"]:
        body = {"request_id": uuid4().hex, "text": message, "channel": "chat"}
        data = client.post(path, json=body).raise_for_status().json()
        print(data["messages"][-1]["text"])
```

Retry a failed transmission with the same request ID and body. A duplicate with different text returns HTTP 409. A missing or wrong session token returns 401. The response includes the most recent 200 messages and 100 audit entries, plus the customer's cases and orders.

| Endpoint | Authorization | Result |
|---|---|---|
| `GET /api/health`, `GET /api/catalog` | Public | Runtime capabilities and source guides |
| `POST /api/threads` | Public | Customer ID and a one-time display of its session secret |
| `GET /api/threads/{id}` | Customer | Conversation snapshot |
| `POST /api/threads/{id}/messages` | Customer | Process an idempotent turn and return the snapshot |
| `POST /api/threads/{id}/voice` | Customer | LiveKit URL and scoped token, or 503 if unconfigured |
| `GET /api/desk`, `GET /api/desk/{id}` | Operator | Queue with aggregate counts or conversation details |
| `POST /api/desk/{id}/{case_id}` | Operator | Apply an action and optional note |

Handoffs move from waiting to assigned on `accept`. Operators can `reply` until `resolve` returns control to Nova. For a pending warranty claim, `approve` or `reject` records a terminal decision. Rejections and replies require a note. An incompatible action returns HTTP 409.

## Tests and diagnostics

```sh
uv sync --locked --extra voice
uv run --no-sync ruff check voiceflow tests
uv run --no-sync ruff format --check voiceflow tests
uv run --no-sync pytest -q
uv run --no-sync python -m voiceflow.evaluate
```

Set `TEST_DATABASE_URL` only to a disposable PostgreSQL database to repeat the suite with pgvector. The suite creates records. Without that variable, database tests use temporary SQLite files. The optional voice worker contract test needs the voice extra.

With the demo running at port 3000, run the following in `web/` against a private test deployment with no provider keys.

```sh
npm ci
npm run lint
npm run check
npm run build
npx playwright install chromium
npm run test:e2e
```

Use `TEST_ORIGIN` for another URL and `PW_CHANNEL=chrome` for an installed Chrome. Set `PORTFOLIO_SHOTS=1` only when refreshing the synthetic screenshots in `docs/`. The [browser voice tests](../web/e2e/voice.spec.ts) feed synthetic speech through a Web Audio stream, check recognition and non-silent playback, and verify microphone release and permission denial. Worker tests verify signed room grants, turn forwarding and speech rendering. Real accounts are needed to measure provider availability and audio quality.

## Operating boundaries

- The default operator credential is public by design for localhost demonstrations. Anyone who can reach that demo can read synthetic conversations. The UI keeps customer session secrets in browser local storage. Clear site data to remove them from that browser.
- The API masks common email addresses and long digit strings. This is partial redaction. Never enter real customer or payment data. Authorized operators can read transcripts. Provider retention is governed separately.
- This repository models a single store. A new session creates a fresh synthetic customer. Shipments and warranty eligibility come from demo records. There is no external courier, payment, CRM or calendar account.
- Before an internet deployment, put both surfaces behind authenticated access with TLS, identity-based operator permissions, request quotas and spend limits. Replace demo database credentials, restrict database access, add a migration and backup process, and define consent, retention and deletion policies. Restrict or disable public session creation before attaching billable keys.

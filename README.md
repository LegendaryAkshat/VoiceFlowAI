# VoiceFlow AI

**[Open the live demo ↗](https://legendaryakshat.github.io/VoiceFlowAI/)** · [Two-minute walkthrough](#a-two-minute-walkthrough) · [Server architecture](#server-architecture)

[![Verify VoiceFlow](https://github.com/LegendaryAkshat/VoiceFlowAI/actions/workflows/ci.yml/badge.svg)](https://github.com/LegendaryAkshat/VoiceFlowAI/actions/workflows/ci.yml)
![Python 3.12](https://img.shields.io/badge/Python-3.12-4078ba)
![Next.js 16](https://img.shields.io/badge/Next.js-16-black)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16%20%2B%20pgvector-336791)

**An autonomous support desk where a customer can start with voice, continue in chat, and reach a human without repeating the issue.** Built by [LegendaryAkshat](https://github.com/LegendaryAkshat) for a fictional electronics retailer in Bengaluru.

Try **Track an order → #1042** or submit a **Warranty claim → #1038** and review it from **Operator desk**. No sign-in or API keys are needed.

For voice, select **Start voice call**, allow the microphone and wait for **Listening**. Say “Track order one zero four two.” Nova reads the answer and listens for your next question. To hear a chat reply without using a microphone, select the speaker beside it.

[![VoiceFlow AI support studio with a voice control, order history, and session inspector](docs/studio.png)](https://legendaryakshat.github.io/VoiceFlowAI/)

## How the live demo works

GitHub Pages serves the Next.js studio. The default demo starts a TypeScript worker with SQLite compiled to WebAssembly alongside the page. The build takes the schema, product guides, search vectors and order templates from the Python application. You can also [run the Python implementation in your browser](https://legendaryakshat.github.io/VoiceFlowAI/?engine=python). That link downloads Pyodide and takes longer to start.

Both modes share sessions within the same browser profile. You can play both roles, and the operator queue only shows your own demo sessions. Use fictional information. Browser speech services may process audio remotely. If recognition fails, the demo switches to [on-device English speech](docs/runbook.md#voice-calls). The 42 MB model loads only when needed.

The [server version](#server-architecture) adds FastAPI, LangGraph orchestration, MCP transport, PostgreSQL with pgvector and optional cloud providers. [Browser tests](web/e2e/runtime.spec.ts) compare the two public engines on the same [26 evaluation turns](voiceflow/scenarios.json) used by the server.

## Run the server version locally

With Docker and a recent Docker Compose v2, run the following from the repository root.

```sh
docker compose up --build --wait
```

Open [Support studio](http://127.0.0.1:3000) or [FastAPI docs](http://127.0.0.1:8000/docs). The default stack includes PostgreSQL with pgvector. No external API keys are required for chat, claims, bookings or the operator desk. Stop it with `docker compose down`. The database volume persists.

For a smaller SQLite setup, see [local installation and provider settings](docs/runbook.md). Browser speech requires a compatible browser, microphone permission and, in some browsers, an internet connection. LiveKit voice is available through the optional worker.

> **Local server access.** Docker's default demo operator can see every session on that server. Keep it on localhost and [configure access controls](docs/runbook.md#operating-boundaries) before sharing a server.

## A two-minute walkthrough

| Try this | What to look for |
|---|---|
| Ask “Compare Arc Pro with Dot Air” | Product specs and source names from the same catalog shown in Knowledge base |
| Ask “Where is my order?” and choose **#1042** | A shipment lookup, estimated delivery and tracking reference. Open **Activity** to see the tool and route |
| Start a **Warranty claim** for **#1038** | Enter the fault and confirm. Switch to **Operator desk** to approve or reject. **#1005** exercises expired coverage |
| **Book a visit** and pick a time | Confirm, reschedule or cancel from **My requests**. Competing customers cannot reserve the same slot |
| **Talk to a human** | Accept the handoff, reply and resolve from **Operator desk**. Automation pauses until resolution |

| Customer conversation | Specialist review |
|---|---|
| ![Product comparison and order lookup](docs/conversation.png) | ![Operator reviewing a claim](docs/operator.png) |

[Mobile view](docs/mobile.png) · [Demo script and interview guide](docs/showcase.md) · [Runbook and API examples](docs/runbook.md)

## Server architecture

```mermaid
flowchart TD
    UI["Next.js studio"] -->|Chat or browser speech| API["FastAPI"]
    UI <-->|Microphone and audio| LK["LiveKit room"]
    LK --> STT["Deepgram STT"]
    STT --> G["LangGraph router + SQL conversation state"]
    API --> G
    G --> K["Knowledge · LangChain retrieval"]
    G --> A["Actions · MCP tools"]
    G --> H["Escalation · human review"]
    K <--> DB[("PostgreSQL + pgvector")]
    A <--> DB
    H <--> Desk["Operator desk"]
    K --> V["Validate response and commit transaction"]
    A --> V
    H --> V
    V --> DB
    V -->|Transcript| UI
    V --> TTS["ElevenLabs TTS"]
    TTS --> LK
    V -.-> LF["Optional Langfuse metadata"]
```

### Engineering decisions

- **Control over writes.** A model may classify a question or choose supporting sentences. Only the application can recognize an explicit confirmation, submit an eligible claim or reserve a slot. An operator makes the warranty decision.
- **Evidence for answers.** LangChain supplies a local 384-dimensional feature-hashing encoder. PostgreSQL orders candidates by cosine distance. The agent checks keyword evidence, handles follow-ups and abstains on unknown subjects. With an OpenAI key, structured output selects sentences from retrieved articles. Invalid selections fall back to the source.
- **One transaction per turn.** The session, messages, tool effects and audit events commit together. A unique request ID handles retries. PostgreSQL row locks serialize each session and a unique slot constraint arbitrates competing bookings.
- **Scoped tools.** A real MCP client communicates with a FastMCP server over an in-process memory transport. Each tool closes over the authenticated customer and transaction. There is no public MCP endpoint that accepts arbitrary customer IDs.
- **Inspectable behavior.** The session inspector shows the route, tools, validation result and measured processing time. Optional Langfuse spans include route metadata and a validation score. Chat text and audio are excluded from those spans.

## Verification

```sh
uv sync --locked --extra voice
uv run --no-sync pytest -q
uv run --no-sync python -m voiceflow.evaluate
```

The evaluation runs **26 turns across seven scenarios** in an isolated temporary database. It checks routing, expected facts and validation, then reports median and p95 local processing time. The [CI workflow](.github/workflows/ci.yml) exercises SQLite, PostgreSQL with pgvector, the voice worker image, a production Next.js build and six Playwright journeys against Docker Compose. Speech tests simulate the browser or provider boundary. They do not measure real call quality.

The [Pages workflow](.github/workflows/pages.yml) tests the exported studio before publishing, including a separate two-profile isolation check. See [how to reproduce the hosted build](docs/runbook.md#github-pages-demo).

## Code map

| Path | Responsibility |
|---|---|
| [agent.py](voiceflow/agent.py) · [routing.py](voiceflow/routing.py) | Conversation graph, intent rules, state transitions and confirmations |
| [actions.py](voiceflow/actions.py) · [db.py](voiceflow/db.py) | MCP tools, synthetic orders, scheduling and persistence |
| [knowledge.py](voiceflow/knowledge.py) | Catalog, embedding, retrieval and evidence selection |
| [api.py](voiceflow/api.py) | FastAPI endpoints, customer capabilities and operator decisions |
| [voice.py](voiceflow/voice.py) · [worker.py](voiceflow/worker.py) | Room grants, dispatch, STT, speech rendering and specialist relay |
| [web/app](web/app) | Next.js workspace, browser speech and operator UI |
| [tests](tests) · [web/e2e](web/e2e) | Backend, concurrency, integration and browser tests |

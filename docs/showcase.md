# Presenting VoiceFlow AI

## Demo sequence

Start with an empty session and keep the details panel open. On smaller screens, use the panel button in the upper right.

1. **Ground an answer.** Ask “How long does the Arc Pro battery last?” Point out the playback time and source title. Ask “What colors?” to demonstrate context. Ask about an unrelated subject and show the fallback.
2. **Follow an order.** Say or type “Where is my package?” Select #1042. Open Activity to show the tool call, action route and measured duration. Explain that duration covers the server turn and excludes the browser and speech providers.
3. **Make a commitment.** Book a visit. Select a time, then cancel at confirmation. Show the empty requests list. Repeat and confirm. Reschedule from My requests.
4. **Separate review from submission.** Start a warranty claim on #1038. Enter “The left earbud stopped working.” Confirm, switch to the operator desk and review the transcript. Approve or reject with a reason. Return to the studio and show the specialist message.
5. **Demonstrate a handoff.** Ask to talk to a person. Send another message while waiting. Nova stays silent. Accept the handoff, send a reply and resolve it. Return to the studio and ask another product question.

## Engineering discussion

| Interview question | What to demonstrate |
|---|---|
| What if the browser retries a write? | Reuse a request ID. A database uniqueness constraint and per-session serialization prevent duplicate effects. See [the retry test](../tests/test_agent.py). |
| Can two people book one slot? | Show [the parallel booking test](../tests/test_safety.py). The database enforces uniqueness, with a savepoint around reservation updates. |
| How do you prevent hallucinated specifications? | The optional model returns sentence IDs. The renderer accepts only indexes from retrieved guides. Invalid IDs fall back to catalog text. Source quality still determines correctness. |
| What happens during a provider outage? | The chat workflow runs locally. Classification and evidence selection have timeouts and fallbacks. Calls need working audio providers or a supported browser. |
| How would you scale this? | Measure query and turn latency first. Move slow model calls outside write locks with a state-version check, replace polling with event delivery, and evaluate learned embeddings against a labeled question set before increasing the catalog. |

## Résumé wording

**VoiceFlow AI · Python, FastAPI, LangGraph, MCP, PostgreSQL, LiveKit, Next.js**

- Built a voice and chat support platform for a synthetic retailer with product retrieval, order tracking, appointment scheduling, case review and live operator handoff.
- Implemented transaction-scoped MCP tools, idempotent message processing and database-enforced booking exclusivity. Tested conflicting reservations with parallel clients.
- Automated a 26-turn regression evaluation and six browser journeys in GitHub Actions, covering customer and specialist workflows against a Docker Compose deployment.

Use the [latest Actions run](https://github.com/LegendaryAkshat/VoiceFlowAI/actions) to substantiate testing claims. Keep provider smoke tests, real-customer outcomes, latency and cost claims separate from local synthetic results.

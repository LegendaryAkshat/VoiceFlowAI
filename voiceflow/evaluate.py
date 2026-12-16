"""Reproducible, credential-free checks over full conversation turns."""

import json
import os
import statistics
import tempfile
from pathlib import Path
from uuid import uuid4

from sqlalchemy import select

from .actions import seed_orders
from .agent import Support
from .config import Settings
from .db import Message, Store, Thread

# Each turn verifies both the route and a user-observable fact or outcome.
SCENARIOS = json.loads(Path(__file__).with_name("scenarios.json").read_text(encoding="utf-8"))


def evaluate(store: Store):
    # Never inherit provider credentials or a persistent production URL.
    agent = Support(
        store, Settings.model_validate({"openai_api_key": "", "langfuse_public_key": ""})
    )
    samples = []
    failures = []
    for name, turns in SCENARIOS.items():
        with store.session.begin() as db:
            customer = Thread(secret_hash=uuid4().hex)
            db.add(customer)
            db.flush()
            seed_orders(db, customer)
        for query, intent, fact in turns:
            request = uuid4().hex
            text = agent.turn(customer.id, query, request)
            with store.session() as db:
                reply = db.scalar(
                    select(Message).where(
                        Message.thread_id == customer.id,
                        Message.role == "assistant",
                        Message.request_id == request,
                    )
                )
                meta = reply.details
            samples.append(meta["latency_ms"])
            if meta["intent"] != intent or fact not in text or not meta["valid"]:
                failures.append(
                    {"scenario": name, "query": query, "route": meta["intent"], "answer": text}
                )
    return {
        "turns": len(samples),
        "passed": len(samples) - len(failures),
        "failures": failures,
        "median_ms": statistics.median(samples),
        "p95_ms": statistics.quantiles(samples, n=100, method="inclusive")[94],
    }


def main():
    with tempfile.TemporaryDirectory() as directory:
        store = Store(f"sqlite:///{Path(directory) / 'evaluation.db'}")
        store.initialize()
        try:
            report = evaluate(store)
        finally:
            store.engine.dispose()
    print(json.dumps(report, indent=2))
    if summary := os.getenv("GITHUB_STEP_SUMMARY"):
        with open(summary, "a", encoding="utf-8") as file:
            file.write(
                f"### VoiceFlow regression evaluation\n{report['passed']}/{report['turns']} turns passed. Local median {report['median_ms']} ms, p95 {report['p95_ms']:.1f} ms.\n"
            )
    if report["failures"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()

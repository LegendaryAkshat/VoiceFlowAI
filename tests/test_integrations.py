from unittest.mock import Mock
from uuid import uuid4

from voiceflow.agent import Support, workflow
from voiceflow.config import Settings
from voiceflow.db import Thread
from voiceflow.knowledge import compose, retrieve
from voiceflow.outputs import Evidence, Prediction
from voiceflow.routing import chat_model


def test_evidence_selection_resists_fabricated_indexes(store):
    with store.session() as db:
        docs = retrieve(db, "Arc Pro")
        model = Mock()
        model.invoke.return_value = Evidence(sentence_ids=[1, 1])
        answer, sources = compose("Playback?", docs, model)
        assert "40 hours" in answer and "₹" not in answer
        assert sources == ["Arc Pro headphones"]
        model.invoke.return_value = Evidence(sentence_ids=[-1, 999])
        assert compose("cost?", docs, model) == compose("cost?", docs)
        model.invoke.side_effect = TimeoutError()
        assert compose("cost?", docs, model) == compose("cost?", docs)


def test_langchain_bindings_without_network():
    model = chat_model(Settings(_env_file=None, openai_api_key="offline-test"))
    assert workflow(model)


def test_model_fallback_and_metadata_only_trace(store):
    support = Support(store, Settings(_env_file=None))
    model = Mock()
    router = Mock()
    router.invoke.side_effect = TimeoutError()
    generator = Mock()
    generator.invoke.return_value = Evidence(sentence_ids=[0])
    model.with_structured_output.side_effect = lambda schema: (
        router if schema == Prediction else generator
    )
    support.graph = workflow(model)
    support.tracer = Mock()
    span = Mock()
    from contextlib import nullcontext

    support.tracer.start_as_current_observation.return_value = nullcontext(span)
    with store.session.begin() as db:
        row = Thread(secret_hash="test")
        db.add(row)
    answer = support.turn(row.id, "How much is Dot Air?", uuid4().hex)
    assert "3,499" in answer
    span.score.assert_called_once_with(name="validated", value=1)
    assert "Dot Air" not in str(span.update.call_args)

import base64
import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from livekit import api

from voiceflow.api import create_app
from voiceflow.config import Settings
from voiceflow.db import Thread
from voiceflow.voice import AGENT_NAME, spoken


def test_scoped_dispatch(tmp_path):
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite:///{tmp_path}/voice.db",
        livekit_url="wss://example.invalid",
        livekit_api_key="key",
        livekit_api_secret="x" * 40,
        deepgram_api_key="test",
        eleven_api_key="test",
    )
    with TestClient(create_app(settings)) as client:
        data = client.post("/api/threads").json()
        endpoint = f"/api/threads/{data['id']}/voice"
        assert client.post(endpoint).status_code == 401
        ticket = client.post(endpoint, headers={"Authorization": "Bearer " + data["secret"]}).json()
        claims = api.TokenVerifier("key", "x" * 40).verify(ticket["token"])
        assert claims.video.room.startswith("support-" + data["id"])
        assert claims.video.can_publish_sources == ["microphone"]
        payload = json.loads(base64.urlsafe_b64decode(ticket["token"].split(".")[1] + "==="))
        dispatch = payload["roomConfig"]["agents"][0]
        assert dispatch["agentName"] == AGENT_NAME and dispatch["metadata"] == data["id"]


async def test_voice_turn_delegates_once(store):
    pytest.importorskip("livekit.agents")
    from livekit.agents import StopResponse

    from voiceflow.worker import Nova

    with store.session.begin() as db:
        row = Thread(secret_hash="x", state={"step": "pick_slot", "options": ["Friday"]})
        db.add(row)
    assert "Option 1, Friday" in spoken(store, row.id, "Choose")
    support = Mock(store=store)
    support.turn.return_value = "Choose"
    fake = SimpleNamespace(support=support, session=Mock(), thread_id=row.id)
    with pytest.raises(StopResponse):
        await Nova.on_user_turn_completed(
            fake, None, SimpleNamespace(text_content="book", id="turn1")
        )
    support.turn.assert_called_once_with(row.id, "book", "turn1", "voice")
    fake.session.say.assert_called_once()


async def test_worker_loads_local_vad_and_real_provider_adapters():
    pytest.importorskip("livekit.agents")
    from livekit.plugins import deepgram, elevenlabs, silero

    from voiceflow.worker import voice_session

    session = voice_session(
        Settings(_env_file=None, deepgram_api_key="offline", eleven_api_key="offline")
    )
    assert isinstance(session.vad, silero.VAD)
    assert isinstance(session.stt, deepgram.STT)
    assert isinstance(session.tts, elevenlabs.TTS)
    await session.aclose()

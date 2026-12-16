"""Run with python -m voiceflow.worker dev after configuring all voice providers."""

import asyncio
import logging
import re
from contextlib import suppress

from dotenv import load_dotenv
from livekit.agents import Agent, AgentServer, AgentSession, JobContext, StopResponse, cli
from livekit.plugins import deepgram, elevenlabs, silero

from .agent import Support
from .config import Settings
from .db import Store
from .voice import AGENT_NAME, operator_messages, spoken

load_dotenv()
server = AgentServer()


class Nova(Agent):
    def __init__(self, support: Support, thread_id: str):
        super().__init__(instructions="Use the shared VoiceFlow support service.")
        self.support = support
        self.thread_id = thread_id

    async def on_user_turn_completed(self, turn_ctx, new_message):
        text = (new_message.text_content or "").strip()
        if text:
            try:
                answer = await asyncio.to_thread(
                    self.support.turn, self.thread_id, text, new_message.id, "voice"
                )
                if answer:
                    self.session.say(
                        await asyncio.to_thread(spoken, self.support.store, self.thread_id, answer)
                    )
            except Exception:
                logging.getLogger(__name__).exception("Support voice turn failed")
                self.session.say(
                    "I couldn't process that. Please check the transcript and try again."
                )
        # No second, generative response may follow a validated service reply.
        raise StopResponse()


def voice_session(settings: Settings) -> AgentSession:
    return AgentSession(
        vad=silero.VAD.load(),
        stt=deepgram.STT(
            api_key=settings.deepgram_api_key,
            model="nova-3",
            language="en-IN",
            numerals=True,
            smart_format=True,
        ),
        tts=elevenlabs.TTS(
            api_key=settings.eleven_api_key,
            voice_id=settings.eleven_voice_id,
            model="eleven_turbo_v2_5",
        ),
    )


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext):
    settings = Settings()
    settings.check()
    thread_id = ctx.job.metadata
    if not settings.live_voice or not re.fullmatch("[a-f0-9]{24}", thread_id):
        raise ValueError("Missing voice configuration or invalid dispatch")
    store = Store(settings.database_url)
    support = Support(store, settings)
    history = await asyncio.to_thread(operator_messages, store, thread_id, 0)
    cursor = history[-1][0] if history else 0
    await ctx.connect()
    session = voice_session(settings)
    await session.start(room=ctx.room, agent=Nova(support, thread_id))
    session.say("Hi, you're connected to VoiceFlow support. How can I help?")

    async def relay():
        nonlocal cursor
        while True:
            await asyncio.sleep(1)
            for message_id, body in await asyncio.to_thread(
                operator_messages, store, thread_id, cursor
            ):
                session.say(body)
                cursor = message_id

    task = asyncio.create_task(relay())

    async def cleanup():
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
        if support.tracer:
            support.tracer.flush()
        store.engine.dispose()

    ctx.add_shutdown_callback(cleanup)


if __name__ == "__main__":
    cli.run_app(server)

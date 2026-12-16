from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", env_ignore_empty=True)
    database_url: str = "sqlite:///./voiceflow.db"
    demo_mode: bool = True
    operator_token: str = ""
    openai_api_key: str = ""
    openai_model: str = "gpt-4.1-mini"
    langfuse_public_key: str = ""
    langfuse_secret_key: str = ""
    langfuse_base_url: str = "https://cloud.langfuse.com"
    livekit_url: str = ""
    livekit_api_key: str = ""
    livekit_api_secret: str = ""
    deepgram_api_key: str = ""
    eleven_api_key: str = ""
    eleven_voice_id: str = "EXAVITQu4vr4xnSDxMaL"

    @property
    def live_voice(self) -> bool:
        return all(
            (
                self.livekit_url,
                self.livekit_api_key,
                self.livekit_api_secret,
                self.deepgram_api_key,
                self.eleven_api_key,
            )
        )

    def check(self) -> None:
        if not self.demo_mode and len(self.operator_token) < 32:
            raise ValueError("Set OPERATOR_TOKEN to at least 32 characters outside demo mode.")

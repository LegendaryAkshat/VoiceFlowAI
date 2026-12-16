"""Structured output schemas used by optional server-side model providers."""

from typing import Literal

from pydantic import BaseModel

Intent = Literal["knowledge", "track", "warranty", "book", "human", "requests", "unknown"]


class Prediction(BaseModel):
    intent: Intent


class Evidence(BaseModel):
    """Select verbatim evidence for a concise answer, without inventing specifications."""

    sentence_ids: list[int]

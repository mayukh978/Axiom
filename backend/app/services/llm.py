"""Pluggable LLM provider interface.

No LLM is bundled. With LLM_PROVIDER=none the NullProvider answers honestly that
none is configured. To add a provider, subclass LLMProvider and call
register_provider("name", factory); then set LLM_PROVIDER=name.
The mathematical modelling engine does not depend on this module.
"""
from abc import ABC, abstractmethod
from collections.abc import Callable
from dataclasses import dataclass

from app.core.config import get_settings


@dataclass
class ChatTurn:
    role: str  # "user" | "assistant" | "system"
    content: str


class LLMProvider(ABC):
    name: str = "base"
    configured: bool = True

    @abstractmethod
    def generate(self, messages: list[ChatTurn]) -> str:
        """Return the assistant reply for the conversation so far."""


class NullProvider(LLMProvider):
    name = "none"
    configured = False

    def generate(self, messages: list[ChatTurn]) -> str:
        return ("No AI language model is configured on this server, so I can't generate "
                "conversational answers yet. The mathematical modelling tools are fully "
                "available on the Models page. An administrator can connect an LLM "
                "provider via the LLM_PROVIDER setting.")


_registry: dict[str, Callable[[], LLMProvider]] = {"none": NullProvider}


def register_provider(name: str, factory: Callable[[], LLMProvider]) -> None:
    _registry[name] = factory


def get_provider() -> LLMProvider:
    name = get_settings().llm_provider
    if name not in _registry:
        raise RuntimeError(f"Unknown LLM_PROVIDER '{name}'. Registered: {sorted(_registry)}")
    return _registry[name]()

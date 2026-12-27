"""Provider-independent AI adapters for OpenAI and Google Gemini."""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Any, Protocol

import httpx

from app.domains.ai_gateway.models import AIProvider

DeltaCallback = Callable[[str], Awaitable[None]]

_COST_SCALE = Decimal("0.000001")
_PER_MILLION = Decimal("1000000")


@dataclass(frozen=True, slots=True)
class ModelSpec:
    id: str
    display_name: str
    supports_tools: bool
    supports_structured_output: bool
    input_cost_per_1m_usd: Decimal
    output_cost_per_1m_usd: Decimal


PROVIDER_CATALOG: dict[AIProvider, list[ModelSpec]] = {
    AIProvider.OPENAI: [
        ModelSpec(
            id="gpt-4.1",
            display_name="GPT-4.1",
            supports_tools=True,
            supports_structured_output=True,
            input_cost_per_1m_usd=Decimal("2.00"),
            output_cost_per_1m_usd=Decimal("8.00"),
        ),
        ModelSpec(
            id="gpt-4.1-mini",
            display_name="GPT-4.1 Mini",
            supports_tools=True,
            supports_structured_output=True,
            input_cost_per_1m_usd=Decimal("0.40"),
            output_cost_per_1m_usd=Decimal("1.60"),
        ),
        ModelSpec(
            id="gpt-4o-mini",
            display_name="GPT-4o Mini",
            supports_tools=True,
            supports_structured_output=True,
            input_cost_per_1m_usd=Decimal("0.15"),
            output_cost_per_1m_usd=Decimal("0.60"),
        ),
        ModelSpec(
            id="o4-mini",
            display_name="o4-mini (Reasoning)",
            supports_tools=True,
            supports_structured_output=True,
            input_cost_per_1m_usd=Decimal("1.10"),
            output_cost_per_1m_usd=Decimal("4.40"),
        ),
    ],
    AIProvider.GEMINI: [
        ModelSpec(
            id="gemini-2.5-pro",
            display_name="Gemini 2.5 Pro",
            supports_tools=True,
            supports_structured_output=True,
            input_cost_per_1m_usd=Decimal("1.25"),
            output_cost_per_1m_usd=Decimal("10.00"),
        ),
        ModelSpec(
            id="gemini-2.5-flash",
            display_name="Gemini 2.5 Flash",
            supports_tools=True,
            supports_structured_output=True,
            input_cost_per_1m_usd=Decimal("0.30"),
            output_cost_per_1m_usd=Decimal("2.50"),
        ),
        ModelSpec(
            id="gemini-2.5-flash-lite",
            display_name="Gemini 2.5 Flash-Lite",
            supports_tools=True,
            supports_structured_output=True,
            input_cost_per_1m_usd=Decimal("0.10"),
            output_cost_per_1m_usd=Decimal("0.40"),
        ),
    ],
}


def find_model_spec(provider: AIProvider, model_id: str) -> ModelSpec | None:
    for spec in PROVIDER_CATALOG.get(provider, []):
        if spec.id == model_id:
            return spec
    return None


def estimate_cost_usd(
    provider: AIProvider,
    model_id: str,
    input_tokens: int,
    output_tokens: int,
) -> Decimal:
    spec = find_model_spec(provider, model_id)
    if spec is None:
        return Decimal("0.000000")
    in_cost = (Decimal(max(0, input_tokens)) / _PER_MILLION) * spec.input_cost_per_1m_usd
    out_cost = (Decimal(max(0, output_tokens)) / _PER_MILLION) * spec.output_cost_per_1m_usd
    return (in_cost + out_cost).quantize(_COST_SCALE, rounding=ROUND_HALF_EVEN)


class ProviderAdapterError(Exception):
    """Normalized error raised by OpenAI or Gemini provider adapters."""

    def __init__(self, code: str, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable


@dataclass(frozen=True, slots=True)
class ChatMessage:
    role: str
    content: str


@dataclass(frozen=True, slots=True)
class ToolDefinition:
    name: str
    description: str
    parameters: dict[str, Any]


@dataclass(frozen=True, slots=True)
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]


@dataclass(frozen=True, slots=True)
class CompletionRequest:
    model: str
    messages: list[ChatMessage]
    system_prompt: str | None = None
    tools: list[ToolDefinition] = field(default_factory=list)
    temperature: float = 0.2
    max_tokens: int = 1024


@dataclass(frozen=True, slots=True)
class CompletionResponse:
    provider: AIProvider
    model: str
    content: str
    tool_calls: list[ToolCall]
    input_tokens: int
    output_tokens: int
    latency_ms: int


class AIProviderAdapter(Protocol):
    provider: AIProvider

    async def verify_key(self, api_key: str) -> bool: ...

    async def complete(self, api_key: str, request: CompletionRequest) -> CompletionResponse: ...

    async def stream_complete(
        self,
        api_key: str,
        request: CompletionRequest,
        *,
        on_delta: DeltaCallback | None = None,
        cancel_event: asyncio.Event | None = None,
    ) -> CompletionResponse: ...


class OpenAIAdapter:
    """Adapter for OpenAI REST API using Authorization: Bearer header."""

    provider = AIProvider.OPENAI
    _base_url = "https://api.openai.com/v1"

    async def verify_key(self, api_key: str) -> bool:
        async with httpx.AsyncClient(timeout=10.0) as client:
            try:
                res = await client.get(
                    f"{self._base_url}/models",
                    headers={"Authorization": f"Bearer {api_key}"},
                )
                return res.status_code == 200
            except httpx.HTTPError:
                return False

    async def complete(self, api_key: str, request: CompletionRequest) -> CompletionResponse:
        messages: list[dict[str, Any]] = []
        if request.system_prompt:
            messages.append({"role": "system", "content": request.system_prompt})
        for msg in request.messages:
            messages.append({"role": msg.role, "content": msg.content})

        body: dict[str, Any] = {
            "model": request.model,
            "messages": messages,
            "max_completion_tokens": request.max_tokens,
        }
        if not request.model.startswith("o"):
            body["temperature"] = request.temperature
        if request.tools:
            body["tools"] = [
                {
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.parameters,
                    },
                }
                for t in request.tools
            ]

        start = time.perf_counter()
        async with httpx.AsyncClient(timeout=30.0) as client:
            try:
                res = await client.post(
                    f"{self._base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {api_key}"},
                    json=body,
                )
            except httpx.TimeoutException as exc:
                raise ProviderAdapterError(
                    "PROVIDER_TIMEOUT", "OpenAI request timed out.", retryable=True
                ) from exc
            except httpx.HTTPError as exc:
                raise ProviderAdapterError(
                    "PROVIDER_UNAVAILABLE", "OpenAI network error.", retryable=True
                ) from exc

        latency_ms = int((time.perf_counter() - start) * 1000)
        if res.status_code == 401:
            raise ProviderAdapterError("INVALID_API_KEY", "OpenAI API key was rejected.")
        if res.status_code == 429:
            raise ProviderAdapterError(
                "PROVIDER_RATE_LIMITED", "OpenAI rate limit exceeded.", retryable=True
            )
        if res.status_code >= 500:
            raise ProviderAdapterError(
                "PROVIDER_UNAVAILABLE", f"OpenAI server error ({res.status_code}).", retryable=True
            )
        if res.status_code >= 400:
            raise ProviderAdapterError(
                "PROVIDER_BAD_REQUEST", f"OpenAI rejected request ({res.status_code})."
            )

        data = res.json()
        choice = (data.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        content = message.get("content") or ""
        parsed_calls: list[ToolCall] = []
        for tc in message.get("tool_calls") or []:
            fn = tc.get("function") or {}
            raw_args = fn.get("arguments") or "{}"
            try:
                args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
            except Exception:
                args = {}
            parsed_calls.append(
                ToolCall(
                    id=str(tc.get("id", "")),
                    name=str(fn.get("name", "")),
                    arguments=args if isinstance(args, dict) else {},
                )
            )
        usage = data.get("usage") or {}
        return CompletionResponse(
            provider=self.provider,
            model=request.model,
            content=str(content),
            tool_calls=parsed_calls,
            input_tokens=int(usage.get("prompt_tokens", 0)),
            output_tokens=int(usage.get("completion_tokens", 0)),
            latency_ms=latency_ms,
        )

    async def stream_complete(
        self,
        api_key: str,
        request: CompletionRequest,
        *,
        on_delta: DeltaCallback | None = None,
        cancel_event: asyncio.Event | None = None,
    ) -> CompletionResponse:
        messages: list[dict[str, Any]] = []
        if request.system_prompt:
            messages.append({"role": "system", "content": request.system_prompt})
        for msg in request.messages:
            messages.append({"role": msg.role, "content": msg.content})

        body: dict[str, Any] = {
            "model": request.model,
            "messages": messages,
            "max_completion_tokens": request.max_tokens,
            "stream": True,
            "stream_options": {"include_usage": True},
        }
        if not request.model.startswith("o"):
            body["temperature"] = request.temperature
        if request.tools:
            body["tools"] = [
                {
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.parameters,
                    },
                }
                for t in request.tools
            ]

        start = time.perf_counter()
        content_parts: list[str] = []
        tool_accum: dict[int, dict[str, str]] = {}
        input_tokens = 0
        output_tokens = 0

        async with httpx.AsyncClient(timeout=45.0) as client:
            try:
                async with client.stream(
                    "POST",
                    f"{self._base_url}/chat/completions",
                    headers={
                        "Authorization": f"Bearer {api_key}",
                        "Accept": "text/event-stream",
                    },
                    json=body,
                ) as res:
                    if res.status_code == 401:
                        raise ProviderAdapterError(
                            "INVALID_API_KEY", "OpenAI API key was rejected."
                        )
                    if res.status_code == 429:
                        raise ProviderAdapterError(
                            "PROVIDER_RATE_LIMITED",
                            "OpenAI rate limit exceeded.",
                            retryable=True,
                        )
                    if res.status_code >= 500:
                        raise ProviderAdapterError(
                            "PROVIDER_UNAVAILABLE",
                            f"OpenAI server error ({res.status_code}).",
                            retryable=True,
                        )
                    if res.status_code >= 400:
                        raise ProviderAdapterError(
                            "PROVIDER_BAD_REQUEST",
                            f"OpenAI rejected request ({res.status_code}).",
                        )

                    async for line in res.aiter_lines():
                        if cancel_event is not None and cancel_event.is_set():
                            raise asyncio.CancelledError("Generation cancelled by user")
                        if not line.startswith("data:"):
                            continue
                        raw = line[5:].strip()
                        if raw == "[DONE]":
                            break
                        if not raw:
                            continue
                        chunk = json.loads(raw)
                        usage = chunk.get("usage")
                        if isinstance(usage, dict):
                            input_tokens = int(usage.get("prompt_tokens", input_tokens))
                            output_tokens = int(usage.get("completion_tokens", output_tokens))
                        choices = chunk.get("choices") or []
                        if not choices:
                            continue
                        delta = choices[0].get("delta") or {}
                        text = delta.get("content")
                        if isinstance(text, str) and text:
                            content_parts.append(text)
                            if on_delta is not None:
                                await on_delta(text)
                        for tc in delta.get("tool_calls") or []:
                            idx = int(tc.get("index", 0))
                            slot = tool_accum.setdefault(
                                idx, {"id": "", "name": "", "arguments": ""}
                            )
                            if tc.get("id"):
                                slot["id"] = str(tc["id"])
                            fn = tc.get("function") or {}
                            if fn.get("name"):
                                slot["name"] += str(fn["name"])
                            if fn.get("arguments"):
                                slot["arguments"] += str(fn["arguments"])
            except httpx.TimeoutException as exc:
                raise ProviderAdapterError(
                    "PROVIDER_TIMEOUT", "OpenAI stream timed out.", retryable=True
                ) from exc
            except httpx.HTTPError as exc:
                raise ProviderAdapterError(
                    "PROVIDER_UNAVAILABLE", "OpenAI stream network error.", retryable=True
                ) from exc

        parsed_calls: list[ToolCall] = []
        for idx in sorted(tool_accum):
            slot = tool_accum[idx]
            try:
                args = json.loads(slot["arguments"] or "{}")
            except Exception:
                args = {}
            parsed_calls.append(
                ToolCall(
                    id=slot["id"] or f"openai-call-{idx}",
                    name=slot["name"],
                    arguments=args if isinstance(args, dict) else {},
                )
            )
        return CompletionResponse(
            provider=self.provider,
            model=request.model,
            content="".join(content_parts),
            tool_calls=parsed_calls,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            latency_ms=int((time.perf_counter() - start) * 1000),
        )


class GeminiAdapter:
    """Adapter for Google Gemini REST API using x-goog-api-key header (never query param)."""

    provider = AIProvider.GEMINI
    _base_url = "https://generativelanguage.googleapis.com/v1beta"

    async def verify_key(self, api_key: str) -> bool:
        async with httpx.AsyncClient(timeout=10.0) as client:
            try:
                res = await client.get(
                    f"{self._base_url}/models",
                    headers={"x-goog-api-key": api_key},
                )
                return res.status_code == 200
            except httpx.HTTPError:
                return False

    async def complete(self, api_key: str, request: CompletionRequest) -> CompletionResponse:
        contents: list[dict[str, Any]] = []
        for msg in request.messages:
            role = "model" if msg.role == "assistant" else "user"
            contents.append({"role": role, "parts": [{"text": msg.content}]})

        body: dict[str, Any] = {
            "contents": contents,
            "generationConfig": {
                "temperature": request.temperature,
                "maxOutputTokens": request.max_tokens,
            },
        }
        if request.system_prompt:
            body["systemInstruction"] = {"parts": [{"text": request.system_prompt}]}
        if request.tools:
            body["tools"] = [
                {
                    "functionDeclarations": [
                        {
                            "name": t.name,
                            "description": t.description,
                            "parameters": t.parameters,
                        }
                        for t in request.tools
                    ]
                }
            ]

        start = time.perf_counter()
        async with httpx.AsyncClient(timeout=30.0) as client:
            try:
                res = await client.post(
                    f"{self._base_url}/models/{request.model}:generateContent",
                    headers={"x-goog-api-key": api_key},
                    json=body,
                )
            except httpx.TimeoutException as exc:
                raise ProviderAdapterError(
                    "PROVIDER_TIMEOUT", "Gemini request timed out.", retryable=True
                ) from exc
            except httpx.HTTPError as exc:
                raise ProviderAdapterError(
                    "PROVIDER_UNAVAILABLE", "Gemini network error.", retryable=True
                ) from exc

        latency_ms = int((time.perf_counter() - start) * 1000)
        if res.status_code in {401, 403}:
            raise ProviderAdapterError("INVALID_API_KEY", "Gemini API key was rejected.")
        if res.status_code == 429:
            raise ProviderAdapterError(
                "PROVIDER_RATE_LIMITED", "Gemini rate limit exceeded.", retryable=True
            )
        if res.status_code >= 500:
            raise ProviderAdapterError(
                "PROVIDER_UNAVAILABLE", f"Gemini server error ({res.status_code}).", retryable=True
            )
        if res.status_code >= 400:
            raise ProviderAdapterError(
                "PROVIDER_BAD_REQUEST", f"Gemini rejected request ({res.status_code})."
            )

        data = res.json()
        candidates = data.get("candidates") or [{}]
        parts = ((candidates[0].get("content") or {}).get("parts")) or []
        text_chunks: list[str] = []
        tool_calls: list[ToolCall] = []
        for idx, part in enumerate(parts):
            if "text" in part and isinstance(part["text"], str):
                text_chunks.append(part["text"])
            elif "functionCall" in part:
                fc = part["functionCall"]
                args = fc.get("args") or {}
                tool_calls.append(
                    ToolCall(
                        id=f"gemini-call-{idx}",
                        name=str(fc.get("name", "")),
                        arguments=args if isinstance(args, dict) else {},
                    )
                )

        usage = data.get("usageMetadata") or {}
        return CompletionResponse(
            provider=self.provider,
            model=request.model,
            content="\n".join(text_chunks).strip(),
            tool_calls=tool_calls,
            input_tokens=int(usage.get("promptTokenCount", 0)),
            output_tokens=int(usage.get("candidatesTokenCount", 0)),
            latency_ms=latency_ms,
        )

    async def stream_complete(
        self,
        api_key: str,
        request: CompletionRequest,
        *,
        on_delta: DeltaCallback | None = None,
        cancel_event: asyncio.Event | None = None,
    ) -> CompletionResponse:
        contents: list[dict[str, Any]] = []
        for msg in request.messages:
            role = "model" if msg.role == "assistant" else "user"
            contents.append({"role": role, "parts": [{"text": msg.content}]})

        body: dict[str, Any] = {
            "contents": contents,
            "generationConfig": {
                "temperature": request.temperature,
                "maxOutputTokens": request.max_tokens,
            },
        }
        if request.system_prompt:
            body["systemInstruction"] = {"parts": [{"text": request.system_prompt}]}
        if request.tools:
            body["tools"] = [
                {
                    "functionDeclarations": [
                        {
                            "name": t.name,
                            "description": t.description,
                            "parameters": t.parameters,
                        }
                        for t in request.tools
                    ]
                }
            ]

        start = time.perf_counter()
        text_chunks: list[str] = []
        tool_calls: list[ToolCall] = []
        input_tokens = 0
        output_tokens = 0

        async with httpx.AsyncClient(timeout=45.0) as client:
            try:
                async with client.stream(
                    "POST",
                    f"{self._base_url}/models/{request.model}:streamGenerateContent",
                    params={"alt": "sse"},
                    headers={
                        "x-goog-api-key": api_key,
                        "Accept": "text/event-stream",
                    },
                    json=body,
                ) as res:
                    if res.status_code in {401, 403}:
                        raise ProviderAdapterError(
                            "INVALID_API_KEY", "Gemini API key was rejected."
                        )
                    if res.status_code == 429:
                        raise ProviderAdapterError(
                            "PROVIDER_RATE_LIMITED",
                            "Gemini rate limit exceeded.",
                            retryable=True,
                        )
                    if res.status_code >= 500:
                        raise ProviderAdapterError(
                            "PROVIDER_UNAVAILABLE",
                            f"Gemini server error ({res.status_code}).",
                            retryable=True,
                        )
                    if res.status_code >= 400:
                        raise ProviderAdapterError(
                            "PROVIDER_BAD_REQUEST",
                            f"Gemini rejected request ({res.status_code}).",
                        )

                    async for line in res.aiter_lines():
                        if cancel_event is not None and cancel_event.is_set():
                            raise asyncio.CancelledError("Generation cancelled by user")
                        if not line.startswith("data:"):
                            continue
                        raw = line[5:].strip()
                        if not raw:
                            continue
                        data = json.loads(raw)
                        usage = data.get("usageMetadata")
                        if isinstance(usage, dict):
                            input_tokens = int(usage.get("promptTokenCount", input_tokens))
                            output_tokens = int(usage.get("candidatesTokenCount", output_tokens))
                        candidates = data.get("candidates") or []
                        if not candidates:
                            continue
                        parts = ((candidates[0].get("content") or {}).get("parts")) or []
                        for idx, part in enumerate(parts):
                            if "text" in part and isinstance(part["text"], str) and part["text"]:
                                text_chunks.append(part["text"])
                                if on_delta is not None:
                                    await on_delta(part["text"])
                            elif "functionCall" in part:
                                fc = part["functionCall"]
                                args = fc.get("args") or {}
                                tool_calls.append(
                                    ToolCall(
                                        id=f"gemini-call-{len(tool_calls)}-{idx}",
                                        name=str(fc.get("name", "")),
                                        arguments=args if isinstance(args, dict) else {},
                                    )
                                )
            except httpx.TimeoutException as exc:
                raise ProviderAdapterError(
                    "PROVIDER_TIMEOUT", "Gemini stream timed out.", retryable=True
                ) from exc
            except httpx.HTTPError as exc:
                raise ProviderAdapterError(
                    "PROVIDER_UNAVAILABLE", "Gemini stream network error.", retryable=True
                ) from exc

        return CompletionResponse(
            provider=self.provider,
            model=request.model,
            content="".join(text_chunks).strip(),
            tool_calls=tool_calls,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            latency_ms=int((time.perf_counter() - start) * 1000),
        )


_ADAPTERS: dict[AIProvider, AIProviderAdapter] = {
    AIProvider.OPENAI: OpenAIAdapter(),
    AIProvider.GEMINI: GeminiAdapter(),
}


def get_adapter(provider: AIProvider) -> AIProviderAdapter:
    return _ADAPTERS[provider]

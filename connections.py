from __future__ import annotations

import json
import secrets
from dataclasses import dataclass, replace, field
from threading import Lock
from time import monotonic
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


PROVIDERS = {
    "openai": ("https://api.openai.com/v1", "gpt-4.1-mini"),
    "anthropic": ("https://api.anthropic.com/v1", "claude-haiku-4-5"),
    "openrouter": ("https://openrouter.ai/api/v1", "openai/gpt-4.1-mini"),
    "xai": ("https://api.x.ai/v1", "grok-4-fast-non-reasoning"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-flash"),
}
COOKIE = "market_intel_connection"
SESSION_TTL = 8 * 60 * 60


@dataclass(frozen=True)
class AIConnection:
    provider: str
    model: str
    key: str = field(repr=False)


@dataclass(frozen=True)
class RedditConnection:
    client_id: str
    client_secret: str = field(repr=False)
    user_agent: str = ""


@dataclass(frozen=True)
class Connections:
    ai: AIConnection | None = None
    reddit: RedditConnection | None = None


_sessions: dict[str, tuple[float, Connections]] = {}
_session_lock = Lock()


def session_connections(token: str | None) -> Connections:
    with _session_lock:
        now = monotonic()
        for expired in [key for key, (expires, _) in _sessions.items() if expires <= now]:
            del _sessions[expired]
        return _sessions.get(token, (0, Connections()))[1]


def update_connections(token: str | None, **changes) -> tuple[str, Connections]:
    with _session_lock:
        now = monotonic()
        for expired in [key for key, (expires, _) in _sessions.items() if expires <= now]:
            del _sessions[expired]
        if token not in _sessions:
            token = secrets.token_urlsafe(32)
        current = _sessions.get(token, (0, Connections()))[1]
        updated = replace(current, **changes)
        if updated == Connections():
            _sessions.pop(token, None)
        else:
            if len(_sessions) >= 128 and token not in _sessions:
                oldest = min(_sessions, key=lambda item: _sessions[item][0])
                del _sessions[oldest]
            _sessions[token] = (now + SESSION_TTL, updated)
        return token, updated


class ConnectionError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _provider_request(provider, key, path, body=None, *, timeout=15):
    base = PROVIDERS[provider][0]
    headers = {"Content-Type": "application/json"}
    if provider == "anthropic":
        headers.update({"x-api-key": key, "anthropic-version": "2023-06-01"})
    else:
        headers["Authorization"] = "Bearer " + key
    request = Request(base + path, headers=headers, data=json.dumps(body).encode() if body is not None else None)
    try:
        with build_opener(ProxyHandler({}), NoRedirect()).open(request, timeout=timeout) as response:
            result = json.load(response)
            if not isinstance(result, dict) or result.get("error"):
                raise ConnectionError("The AI provider did not return a usable response.")
            return result
    except HTTPError as exc:
        if exc.code in (401, 403):
            detail = "The AI provider rejected the key or denied access."
        elif exc.code in (402, 429):
            detail = "The AI provider reported a rate limit or billing issue."
        elif exc.code in (400, 404):
            detail = "The AI provider rejected this request. Check that the selected model supports chat."
        else:
            detail = "The AI provider returned an error."
        raise ConnectionError(f"{detail} (HTTP {exc.code})") from None
    except (URLError, TimeoutError, ValueError):
        raise ConnectionError("Could not get a response from the AI provider.") from None


def list_models(provider: str, key: str) -> list[str]:
    response = _provider_request(provider, key, "/models")
    items = response.get("data", [])
    models = []
    for item in items:
        name = item.get("id", "")
        mode = item.get("architecture", {}).get("output_modalities", [])
        if not name or (mode and "text" not in mode):
            continue
        if provider == "openai" and not name.startswith(("gpt-", "chatgpt-", "o1", "o3", "o4")):
            continue
        if any(term in name.lower() for term in ("embedding", "transcrib", "whisper", "tts", "realtime", "audio", "image", "moderation")):
            continue
        models.append(name)
    return list(dict.fromkeys(models))


def cloud_completion(config: AIConnection, messages: list[dict], schema: dict | None, tokens: int):
    if schema:
        instruction = "Return a single JSON object matching this schema. Do not wrap it in Markdown: " + json.dumps(schema)
        messages = [dict(message) for message in messages]
        messages[-1]["content"] += "\n\n" + instruction
    if config.provider == "anthropic":
        body = {
            "model": config.model, "max_tokens": tokens,
            "system": "\n".join(m["content"] for m in messages if m["role"] == "system"),
            "messages": [m for m in messages if m["role"] != "system"],
        }
        result = _provider_request(config.provider, config.key, "/messages", body, timeout=75)
        content = "".join(block.get("text", "") for block in result.get("content", []) if block.get("type") == "text")
        return content.strip(), result.get("stop_reason") == "max_tokens"

    token_field = "max_completion_tokens" if config.provider == "openai" else "max_tokens"
    body = {"model": config.model, "messages": messages, token_field: tokens}
    if config.provider == "openai":
        body["store"] = False
    result = _provider_request(config.provider, config.key, "/chat/completions", body, timeout=75)
    choices = result.get("choices") or []
    if not choices:
        raise ConnectionError("The AI provider returned no answer.")
    choice = choices[0]
    content = choice.get("message", {}).get("content") or ""
    return content.strip(), choice.get("finish_reason") == "length"

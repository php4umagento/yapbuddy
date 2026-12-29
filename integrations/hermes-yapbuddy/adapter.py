"""YapBuddy platform adapter for Hermes Agent.

Opens an outbound WebSocket to YapBuddy Core, receives PTT turns, runs them
through Hermes via handle_message, and sends speak frames back to Core.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from typing import Any
from urllib.parse import urlparse, urlunparse

from gateway.config import Platform, PlatformConfig
from gateway.platforms._shared import extra_or_secret, get_scoped_secret, seed_extra_from_env
from gateway.platforms.base import BasePlatformAdapter, SendResult
from gateway.platforms.event import MessageEvent, MessageType

log = logging.getLogger("hermes.plugins.yapbuddy")

PROTOCOL_V = 1
BACKEND = "hermes"


def _ws_url(core_url: str, override: str | None) -> str:
    if override and override.strip():
        return override.strip().rstrip("/")
    raw = (core_url or "").strip().rstrip("/")
    if not raw:
        raise ValueError("YAPBUDDY_CORE_URL is required")
    parsed = urlparse(raw)
    scheme = "wss" if parsed.scheme == "https" else "ws"
    if parsed.scheme in ("ws", "wss"):
        scheme = parsed.scheme
        path = parsed.path or "/ws/agents/plugin"
    else:
        path = "/ws/agents/plugin"
    return urlunparse((scheme, parsed.netloc, path, "", "", ""))


class YapBuddyAdapter(BasePlatformAdapter):
    def __init__(self, config: PlatformConfig):
        super().__init__(config, Platform("yapbuddy"))
        self.core_url = extra_or_secret(config.extra, "core_url", "YAPBUDDY_CORE_URL") or ""
        self.account_id = extra_or_secret(config.extra, "account_id", "YAPBUDDY_ACCOUNT_ID") or ""
        self.pair_token = extra_or_secret(config.extra, "pair_token", "YAPBUDDY_PAIR_TOKEN") or ""
        self.ws_url_override = extra_or_secret(config.extra, "plugin_ws_url", "YAPBUDDY_PLUGIN_WS_URL") or ""
        self._ws: Any = None
        self._listen_task: asyncio.Task | None = None
        self._stop = asyncio.Event()
        # chat_id → pending Core turnId (so send() can complete the PTT turn)
        self._pending_turns: dict[str, str] = {}
        # turnId → in-flight handle_message task (cancelled on Core `cancel`)
        self._turn_tasks: dict[str, asyncio.Task[Any]] = {}

    async def connect(self, *, is_reconnect: bool = False) -> bool:
        try:
            import websockets  # type: ignore
        except ImportError as e:
            log.error("yapbuddy: install websockets (pip install websockets): %s", e)
            return False

        if not self.core_url or not self.account_id or not self.pair_token:
            log.error("yapbuddy: YAPBUDDY_CORE_URL, YAPBUDDY_ACCOUNT_ID, YAPBUDDY_PAIR_TOKEN required")
            return False

        url = _ws_url(self.core_url, self.ws_url_override or None)
        self._stop.clear()

        async def _run() -> None:
            backoff = 1.0
            while not self._stop.is_set():
                try:
                    log.info("yapbuddy: connecting %s", url)
                    async with websockets.connect(url, ping_interval=20, ping_timeout=20) as ws:
                        self._ws = ws
                        await ws.send(
                            json.dumps(
                                {
                                    "v": PROTOCOL_V,
                                    "type": "hello",
                                    "backend": BACKEND,
                                    "accountId": self.account_id,
                                    "token": self.pair_token,
                                }
                            )
                        )
                        raw = await asyncio.wait_for(ws.recv(), timeout=15)
                        hello = json.loads(raw)
                        if hello.get("type") != "hello_ok":
                            log.error("yapbuddy: hello rejected: %s", hello)
                            await asyncio.sleep(backoff)
                            backoff = min(backoff * 2, 60)
                            continue
                        self._mark_connected()
                        backoff = 1.0
                        log.info("yapbuddy: online account=%s", self.account_id)
                        async for message in ws:
                            if self._stop.is_set():
                                break
                            await self._on_frame(message if isinstance(message, str) else message.decode("utf-8"))
                except asyncio.CancelledError:
                    raise
                except Exception as e:
                    log.warning("yapbuddy: disconnected (%s); retry in %.0fs", e, backoff)
                    self._mark_disconnected()
                    self._ws = None
                    try:
                        await asyncio.wait_for(self._stop.wait(), timeout=backoff)
                    except asyncio.TimeoutError:
                        pass
                    backoff = min(backoff * 2, 60)

        self._listen_task = asyncio.create_task(_run(), name="yapbuddy-ws")
        return True

    async def disconnect(self) -> None:
        self._stop.set()
        if self._ws is not None:
            try:
                await self._ws.close()
            except Exception:
                pass
            self._ws = None
        if self._listen_task:
            self._listen_task.cancel()
            try:
                await self._listen_task
            except (asyncio.CancelledError, Exception):
                pass
            self._listen_task = None
        self._mark_disconnected()

    async def send(self, chat_id, content, reply_to=None, metadata=None):
        text = (content or "").strip()
        if not text:
            return SendResult(success=False, error="empty")
        turn_id = self._pending_turns.pop(str(chat_id), None)
        frame: dict[str, Any] = {"v": PROTOCOL_V, "type": "speak", "text": text}
        if turn_id:
            frame["turnId"] = turn_id
        ok = await self._send_frame(frame)
        return SendResult(success=ok, message_id=turn_id or "proactive")

    async def send_typing(self, chat_id, metadata=None):
        await self._send_frame({"v": PROTOCOL_V, "type": "face", "state": "thinking"})

    async def get_chat_info(self, chat_id):
        return {"name": "YapBuddy Stick", "type": "dm"}

    async def _on_frame(self, raw: str) -> None:
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            return
        if data.get("v") != PROTOCOL_V:
            return
        typ = data.get("type")
        if typ == "ping":
            await self._send_frame({"v": PROTOCOL_V, "type": "pong"})
            return
        if typ == "cancel":
            turn_id = str(data.get("turnId") or "")
            if turn_id:
                chat_id = f"turn:{turn_id}"
                self._pending_turns.pop(chat_id, None)
                task = self._turn_tasks.pop(turn_id, None)
                if task and not task.done():
                    task.cancel()
            else:
                for tid, task in list(self._turn_tasks.items()):
                    if not task.done():
                        task.cancel()
                    self._turn_tasks.pop(tid, None)
                self._pending_turns.clear()
            log.info("yapbuddy: cancel turn=%s", turn_id or "*")
            return
        if typ == "turn":
            turn_id = str(data.get("turnId") or "")
            transcript = str(data.get("transcript") or "").strip()
            if not turn_id or not transcript:
                return
            chat_id = f"turn:{turn_id}"
            self._pending_turns[chat_id] = turn_id
            persona = data.get("persona") or {}
            profile = data.get("profile")
            display = persona.get("displayName") if isinstance(persona, dict) else "Buddy"
            user_name = str(display or "buddy")
            if isinstance(profile, dict) and profile.get("name"):
                user_name = f"{user_name} ({profile['name']})"
            source = self.build_source(
                chat_id=chat_id,
                chat_name="YapBuddy Stick",
                chat_type="dm",
                user_id=self.account_id,
                user_name=user_name,
            )
            event = MessageEvent(
                text=transcript,
                message_type=MessageType.TEXT,
                source=source,
                message_id=turn_id,
                user_id=self.account_id,
                user_name=user_name,
                raw_message={"yapbuddy": data},
                internal=True,
                metadata={"yapbuddy_turn_id": turn_id},
            )

            async def _run_turn() -> None:
                try:
                    await self._send_frame({"v": PROTOCOL_V, "type": "face", "state": "thinking"})
                    await self.handle_message(event)
                except asyncio.CancelledError:
                    log.info("yapbuddy: turn cancelled %s", turn_id)
                    self._pending_turns.pop(chat_id, None)
                    raise
                finally:
                    self._turn_tasks.pop(turn_id, None)

            prev = self._turn_tasks.get(turn_id)
            if prev and not prev.done():
                prev.cancel()
            self._turn_tasks[turn_id] = asyncio.create_task(_run_turn(), name=f"yapbuddy-turn-{turn_id}")
            return
        if typ == "error":
            log.warning("yapbuddy: server error %s %s", data.get("code"), data.get("message"))

    async def _send_frame(self, frame: dict[str, Any]) -> bool:
        ws = self._ws
        if ws is None:
            return False
        try:
            await ws.send(json.dumps(frame))
            return True
        except Exception as e:
            log.warning("yapbuddy: send failed: %s", e)
            return False


def check_requirements() -> bool:
    return bool(
        get_scoped_secret("YAPBUDDY_CORE_URL", "").strip()
        and get_scoped_secret("YAPBUDDY_ACCOUNT_ID", "").strip()
        and get_scoped_secret("YAPBUDDY_PAIR_TOKEN", "").strip()
    )


def validate_config(config) -> bool:
    extra = getattr(config, "extra", None) or {}
    return bool(
        extra_or_secret(extra, "core_url", "YAPBUDDY_CORE_URL")
        and extra_or_secret(extra, "account_id", "YAPBUDDY_ACCOUNT_ID")
        and extra_or_secret(extra, "pair_token", "YAPBUDDY_PAIR_TOKEN")
    )


def _env_enablement() -> dict | None:
    if not get_scoped_secret("YAPBUDDY_PAIR_TOKEN", "").strip():
        return None
    return seed_extra_from_env(
        (
            ("YAPBUDDY_CORE_URL", "core_url", None),
            ("YAPBUDDY_ACCOUNT_ID", "account_id", None),
            ("YAPBUDDY_PAIR_TOKEN", "pair_token", None),
            ("YAPBUDDY_PLUGIN_WS_URL", "plugin_ws_url", None),
        ),
    )


def register(ctx):
    """Plugin entry point — called by the Hermes plugin system."""
    import dataclasses

    kwargs: dict[str, Any] = dict(
        name="yapbuddy",
        label="YapBuddy",
        adapter_factory=YapBuddyAdapter,
        check_fn=check_requirements,
        validate_config=validate_config,
        required_env=["YAPBUDDY_CORE_URL", "YAPBUDDY_ACCOUNT_ID", "YAPBUDDY_PAIR_TOKEN"],
        install_hint="Copy integrations/hermes-yapbuddy to ~/.hermes/plugins/yapbuddy and set YAPBUDDY_* env from Account → Brain",
        env_enablement_fn=_env_enablement,
        platform_hint=(
            "You are speaking through a YapBuddy Stick (voice buddy). "
            "Keep replies short (1–2 spoken sentences). No markdown."
        ),
        emoji="🎙️",
        max_message_length=500,
        allow_all_env="YAPBUDDY_ALLOW_ALL_USERS",
    )
    try:
        from gateway.platform_registry import PlatformEntry

        known = {f.name for f in dataclasses.fields(PlatformEntry)}
        for key, value in (
            ("trusted_inbound", True),
            ("display_tier", "minimal"),
            ("shared_env_prefixes", ("YAPBUDDY_",)),
        ):
            if key in known:
                kwargs[key] = value
    except Exception:
        pass
    ctx.register_platform(**kwargs)

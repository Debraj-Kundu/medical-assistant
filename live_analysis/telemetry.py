"""Low-priority, non-blocking telemetry fan-out for the Veda Signal dashboard."""

import asyncio
import json
import time
import uuid
from typing import Any

from livekit import rtc


TELEMETRY_TOPIC = "veda.agent.telemetry.v1"
SUBSCRIBE_TOPIC = "veda.dashboard.subscribe"


def jsonable(value: Any) -> Any:
    if hasattr(value, "model_dump"):
        return value.model_dump(mode="json")
    if isinstance(value, dict):
        return {str(k): jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [jsonable(v) for v in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def enum_value(value: Any) -> Any:
    return getattr(value, "value", value)


class TelemetryPublisher:
    """Serializes telemetry on a side task so event handlers never await the network."""

    def __init__(self, room: rtc.Room, room_name: str, state: Any, session: Any, started_at: float):
        self.room = room
        self.room_name = room_name
        self.state = state
        self.session = session
        self.started_at = started_at
        self.queue: asyncio.Queue[tuple[dict, bool, list[str]]] = asyncio.Queue(maxsize=256)
        self.destinations: set[str] = set()
        self.seq = 0
        self.task = asyncio.create_task(self._drain())

    @property
    def current_agent(self) -> str:
        return self.state.agents_visited[-1] if self.state.agents_visited else "IntakeAgent"

    def emit(self, event_type: str, payload: dict | None = None, *, reliable: bool = True, destinations: list[str] | None = None) -> None:
        self.seq += 1
        envelope = {
            "v": 1,
            "id": f"{self.room_name}-{self.seq}-{uuid.uuid4().hex[:8]}",
            "seq": self.seq,
            "room": self.room_name,
            "type": event_type,
            "ts": time.time(),
            "agent": self.current_agent,
            "payload": jsonable(payload or {}),
        }
        targets = destinations if destinations is not None else list(self.destinations)
        if not targets:
            return
        try:
            self.queue.put_nowait((envelope, reliable, targets))
        except asyncio.QueueFull:
            # Partial STT packets are disposable. Never let telemetry backpressure affect the call.
            if event_type != "transcript_partial":
                try:
                    self.queue.get_nowait()
                    self.queue.put_nowait((envelope, reliable, targets))
                except asyncio.QueueEmpty:
                    pass

    def subscribe(self, identity: str) -> None:
        self.destinations.add(identity)
        self.emit("snapshot", self.snapshot(), destinations=[identity])

    def unsubscribe(self, identity: str) -> None:
        self.destinations.discard(identity)

    def snapshot(self) -> dict:
        conversation = []
        for item in self.session.history.items[-80:]:
            if getattr(item, "type", None) != "message" or getattr(item, "role", None) not in ("user", "assistant"):
                continue
            conversation.append({
                "id": getattr(item, "id", f"history-{len(conversation)}"),
                "role": item.role,
                "text": item.text_content or "",
                "ts": getattr(item, "created_at", time.time()),
                "interrupted": getattr(item, "interrupted", False),
                "metrics": jsonable(getattr(item, "metrics", {})),
            })
        participants = []
        for participant in self.room.remote_participants.values():
            participants.append({
                "identity": participant.identity,
                "name": participant.name,
                "kind": str(participant.kind),
                "isAgent": participant.kind == rtc.ParticipantKind.AGENT,
                "speaking": participant.is_speaking,
            })
        return {
            "agent_state": enum_value(getattr(self.session, "agent_state", "initializing")),
            "user_state": enum_value(getattr(self.session, "user_state", "listening")),
            "current_agent": self.current_agent,
            "conversation": conversation,
            "participants": participants,
            "started_at": self.started_at * 1000,
            "last_metrics": {},
        }

    async def _drain(self) -> None:
        while True:
            envelope, reliable, destinations = await self.queue.get()
            if not destinations:
                continue
            try:
                await self.room.local_participant.publish_data(
                    json.dumps(envelope, ensure_ascii=False, separators=(",", ":")),
                    reliable=reliable,
                    destination_identities=destinations,
                    topic=TELEMETRY_TOPIC,
                )
            except Exception:
                # The voice call continues if an observer disconnects or the data channel closes.
                pass
            finally:
                self.queue.task_done()

    async def close(self) -> None:
        try:
            await asyncio.wait_for(self.queue.join(), timeout=2.0)
        except asyncio.TimeoutError:
            pass
        self.task.cancel()
        try:
            await self.task
        except asyncio.CancelledError:
            pass

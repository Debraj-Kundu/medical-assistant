"""Non-blocking, replayable telemetry export for the Veda Signal dashboard."""

import asyncio
import json
import logging
import time
import uuid
from typing import Any

import httpx
from livekit import rtc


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
    """Exports agent events in batches without putting network I/O on call handlers.

    The API is the source of truth for the dashboard. Events are accepted even when
    no browser is open, and periodic snapshots let a newly opened dashboard recover
    the current conversation and tool state without relying on missed room packets.
    """

    def __init__(
        self,
        room: rtc.Room,
        room_name: str,
        state: Any,
        session: Any,
        started_at: float,
        telemetry_url: str,
        shared_secret: str,
    ):
        self.room = room
        self.room_name = room_name
        self.state = state
        self.session = session
        self.started_at = started_at
        self.telemetry_url = telemetry_url.rstrip("/")
        self.shared_secret = shared_secret
        self.queue: asyncio.Queue[tuple[dict, bool]] = asyncio.Queue(maxsize=512)
        self.seq = 0
        self.closed = False
        self.stopping = False
        self.log = logging.getLogger("live_analysis.telemetry")
        self.tool_runs: dict[str, dict[str, Any]] = {}
        self.usage: list[dict[str, Any]] = []
        self.last_metrics: dict[str, Any] = {}
        self.task = asyncio.create_task(self._drain())
        self.snapshot_task = asyncio.create_task(self._snapshot_loop())

    @property
    def current_agent(self) -> str:
        return self.state.agents_visited[-1] if self.state.agents_visited else "IntakeAgent"

    def emit(self, event_type: str, payload: dict | None = None, *, reliable: bool = True) -> None:
        if self.closed:
            return
        self.seq += 1
        clean_payload = jsonable(payload or {})
        envelope = {
            "v": 1,
            "id": f"{self.room_name}-{self.seq}-{uuid.uuid4().hex[:8]}",
            "seq": self.seq,
            "room": self.room_name,
            "type": event_type,
            "ts": time.time(),
            "agent": self.current_agent,
            "payload": clean_payload,
        }
        self._remember(event_type, clean_payload)
        try:
            self.queue.put_nowait((envelope, reliable))
        except asyncio.QueueFull:
            # Partial STT updates are disposable. For all other events, discard one
            # oldest queued item so the event handler still never waits on I/O.
            if event_type == "transcript_partial":
                return
            try:
                self.queue.get_nowait()
                self.queue.task_done()
                self.queue.put_nowait((envelope, reliable))
            except asyncio.QueueEmpty:
                pass

    def _remember(self, event_type: str, payload: dict[str, Any]) -> None:
        if event_type == "conversation" and isinstance(payload.get("metrics"), dict):
            self.last_metrics = payload["metrics"]
        elif event_type == "metrics":
            metrics = payload.get("metrics", payload)
            if isinstance(metrics, dict):
                self.last_metrics = {**self.last_metrics, **metrics}
                metric_type = enum_value(metrics.get("type"))
                if metric_type == "eou_metrics":
                    self.last_metrics["end_of_utterance_delay"] = metrics.get("end_of_utterance_delay")
                    self.last_metrics["transcription_delay"] = metrics.get("transcription_delay")
                elif metric_type == "llm_metrics":
                    self.last_metrics["llm_node_ttft"] = metrics.get("ttft")
                elif metric_type == "tts_metrics":
                    self.last_metrics["tts_node_ttfb"] = metrics.get("ttfb")
        elif event_type == "usage":
            usage = payload.get("usage", payload)
            if isinstance(usage, dict):
                self.usage = [usage, *self.usage[:19]]
        elif event_type == "tool":
            self._remember_tool(payload)

    def _remember_tool(self, payload: dict[str, Any]) -> None:
        update = payload.get("update") if isinstance(payload.get("update"), dict) else payload
        function_call = update.get("function_call") if isinstance(update.get("function_call"), dict) else {}
        call_id = function_call.get("call_id") or update.get("call_id") or update.get("speech_id")
        if not call_id:
            return
        tool = self.tool_runs.setdefault(call_id, {
            "callId": call_id,
            "name": function_call.get("name") or payload.get("name") or "tool",
            "status": "running",
            "updates": [],
        })
        update_type = update.get("type")
        if update_type == "tool_call_started":
            tool["name"] = function_call.get("name") or tool["name"]
            arguments = function_call.get("arguments")
            if arguments is not None:
                tool["arguments"] = arguments if isinstance(arguments, str) else json.dumps(arguments, ensure_ascii=False)
            tool["status"] = "running"
            tool["startedAt"] = payload.get("created_at", time.time())
        elif update_type == "tool_call_updated":
            message = update.get("message")
            if message:
                tool.setdefault("updates", []).append(str(message))
        elif update_type == "tool_call_ended":
            status = enum_value(update.get("status"))
            tool["status"] = "error" if status == "error" else "cancelled" if status == "cancelled" else "done"
            if update.get("message"):
                tool["output"] = str(update["message"])
            tool["endedAt"] = payload.get("created_at", time.time())

    def snapshot(self) -> dict[str, Any]:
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
            "tools": list(self.tool_runs.values())[-40:],
            "participants": participants,
            "started_at": self.started_at * 1000,
            "last_metrics": self.last_metrics,
            "usage": self.usage,
        }

    async def _snapshot_loop(self) -> None:
        while not self.closed:
            await asyncio.sleep(5)
            self.emit("snapshot", self.snapshot())

    async def _drain(self) -> None:
        client = httpx.AsyncClient(timeout=httpx.Timeout(2.5, connect=1.0))
        try:
            while True:
                first = await self.queue.get()
                batch = [first]
                while len(batch) < 25:
                    try:
                        batch.append(await asyncio.wait_for(self.queue.get(), timeout=0.05))
                    except asyncio.TimeoutError:
                        break
                try:
                    response = await client.post(
                        f"{self.telemetry_url}/v1/telemetry/events",
                        json={"events": [event for event, _reliable in batch]},
                        headers={"x-telemetry-secret": self.shared_secret},
                    )
                    response.raise_for_status()
                except Exception as error:
                    self.log.warning("telemetry export failed for %s: %s", self.room_name, error)
                    for event, reliable in batch:
                        if reliable:
                            try:
                                self.queue.put_nowait((event, reliable))
                            except asyncio.QueueFull:
                                self.log.warning("telemetry queue full; dropped event %s", event["type"])
                    await asyncio.sleep(0.5)
                finally:
                    for _event in batch:
                        self.queue.task_done()
        finally:
            await client.aclose()

    async def close(self) -> None:
        if self.closed:
            return
        self.stopping = True
        self.snapshot_task.cancel()
        try:
            await self.snapshot_task
        except asyncio.CancelledError:
            pass
        try:
            await asyncio.wait_for(self.queue.join(), timeout=3.0)
        except asyncio.TimeoutError:
            self.log.warning("telemetry drain timed out for %s", self.room_name)
        self.closed = True
        self.task.cancel()
        try:
            await self.task
        except asyncio.CancelledError:
            pass

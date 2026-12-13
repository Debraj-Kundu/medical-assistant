'use client';

import { ConnectionState, Room, RoomEvent } from 'livekit-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { emptyTelemetry, RoomSummary, RoomTelemetry, TelemetryEnvelope, ToolRun } from '@/lib/types';

const TELEMETRY_TOPIC = 'veda.agent.telemetry.v1';
const SUBSCRIBE_TOPIC = 'veda.dashboard.subscribe';
const POLL_MS = 3000;
const MAX_EVENTS = 160;

type RoomMap = Record<string, RoomTelemetry>;

function cap<T>(items: T[], max: number) {
  return items.length > max ? items.slice(items.length - max) : items;
}

function connectionLabel(state: ConnectionState): RoomTelemetry['connection'] {
  if (state === ConnectionState.Connected) return 'connected';
  if (state === ConnectionState.Reconnecting) return 'reconnecting';
  if (state === ConnectionState.Disconnected) return 'disconnected';
  return 'connecting';
}

function textFromPayload(payload: Record<string, any>) {
  return payload.text ?? payload.transcript ?? payload.content ?? '';
}

function applyToolEvent(current: ToolRun[], payload: Record<string, any>): ToolRun[] {
  const update = payload.update ?? payload;
  const type = update.type;
  const functionCall = update.function_call ?? {};
  const callId = functionCall.call_id ?? update.call_id ?? update.speech_id;
  if (!callId) return current;
  const index = current.findIndex((tool) => tool.callId === callId);
  const previous = index >= 0 ? current[index] : {
    callId,
    name: functionCall.name ?? payload.name ?? 'tool',
    arguments: functionCall.arguments,
    status: 'running' as const,
    updates: [],
  };
  const next: ToolRun = { ...previous };
  if (type === 'tool_call_started') {
    next.name = functionCall.name ?? next.name;
    next.arguments = functionCall.arguments ?? next.arguments;
    next.status = 'running';
    next.startedAt = payload.created_at ?? Date.now() / 1000;
  } else if (type === 'tool_call_updated') {
    if (update.message) next.updates = [...next.updates, update.message];
  } else if (type === 'tool_call_ended') {
    next.status = update.status === 'error' ? 'error' : update.status === 'cancelled' ? 'cancelled' : 'done';
    next.output = update.message ?? undefined;
    next.endedAt = payload.created_at ?? Date.now() / 1000;
  }
  const result = index >= 0 ? current.map((tool, i) => (i === index ? next : tool)) : [...current, next];
  return cap(result, 40);
}

function addLocalEvent(state: RoomTelemetry, type: string, payload: Record<string, any>): RoomTelemetry {
  const event: TelemetryEnvelope = {
    v: 1,
    id: `local-${crypto.randomUUID()}`,
    seq: state.events.length + 1,
    room: '',
    type,
    ts: Date.now() / 1000,
    agent: null,
    payload,
  };
  return { ...state, events: cap([...state.events, event], MAX_EVENTS), lastEventAt: Date.now() };
}

function applyEnvelope(state: RoomTelemetry, envelope: TelemetryEnvelope): RoomTelemetry {
  if (envelope.type === 'snapshot') {
    const p = envelope.payload;
    return {
      ...state,
      connection: 'connected',
      agentState: p.agent_state ?? state.agentState,
      userState: p.user_state ?? state.userState,
      currentAgent: p.current_agent ?? envelope.agent ?? state.currentAgent,
      conversation: cap(p.conversation ?? state.conversation, 100),
      tools: cap(p.tools ?? state.tools, 40),
      participants: p.participants ?? state.participants,
      lastMetrics: p.last_metrics ?? state.lastMetrics,
      startedAt: p.started_at ?? state.startedAt,
      events: cap([...state.events, envelope], MAX_EVENTS),
      lastEventAt: Date.now(),
      error: null,
    };
  }

  const next: RoomTelemetry = {
    ...state,
    events: cap([...state.events, envelope], MAX_EVENTS),
    lastEventAt: Date.now(),
    currentAgent: envelope.agent ?? state.currentAgent,
  };
  const p = envelope.payload ?? {};

  switch (envelope.type) {
    case 'transcript_partial':
      return { ...next, liveTranscript: textFromPayload(p), liveTranscriptFinal: Boolean(p.is_final) };
    case 'conversation': {
      if (p.role !== 'user' && p.role !== 'assistant') return next;
      const line = { id: p.id ?? envelope.id, role: p.role, text: textFromPayload(p), ts: envelope.ts * 1000, interrupted: p.interrupted, metrics: p.metrics } as const;
      const withoutDuplicate = next.conversation.filter((item) => item.id !== line.id);
      return {
        ...next,
        conversation: cap([...withoutDuplicate, line], 100),
        liveTranscript: '',
        liveTranscriptFinal: false,
        lastMetrics: p.metrics ?? next.lastMetrics,
      };
    }
    case 'tool':
      return { ...next, tools: applyToolEvent(next.tools, p) };
    case 'agent_state':
      return { ...next, agentState: p.new_state ?? next.agentState };
    case 'user_state':
      return { ...next, userState: p.new_state ?? next.userState };
    case 'usage':
      return { ...next, usage: cap([p.usage ?? p, ...next.usage], 20) };
    case 'handoff':
      return { ...next, currentAgent: p.new_agent_id ?? p.new_agent ?? next.currentAgent };
    case 'error':
      return { ...next, error: p.error ?? 'Agent error' };
    case 'session_started':
      return { ...next, startedAt: envelope.ts * 1000 };
    case 'session_ended':
      return { ...next, connection: 'disconnected' };
    default:
      return next;
  }
}

export function useObservers() {
  const [summaries, setSummaries] = useState<RoomSummary[]>([]);
  const [telemetry, setTelemetry] = useState<RoomMap>({});
  const rooms = useRef(new Map<string, Room>());
  const summariesRef = useRef<RoomSummary[]>([]);

  const update = useCallback((name: string, fn: (current: RoomTelemetry) => RoomTelemetry) => {
    setTelemetry((all) => ({ ...all, [name]: fn(all[name] ?? emptyTelemetry()) }));
  }, []);

  const addLocal = useCallback((name: string, type: string, payload: Record<string, any>) => {
    update(name, (state) => addLocalEvent(state, type, payload));
  }, [update]);

  const connectRoom = useCallback(async (summary: RoomSummary) => {
    if (rooms.current.has(summary.name)) return;
    update(summary.name, (state) => ({ ...state, connection: 'connecting', error: null }));
    try {
      const response = await fetch(`/api/observer-token?room=${encodeURIComponent(summary.name)}`, { cache: 'no-store' });
      const token = await response.json();
      if (!response.ok) throw new Error(token.error ?? 'Observer token unavailable');
      const room = new Room({ adaptiveStream: false, dynacast: false });
      rooms.current.set(summary.name, room);
      room.on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
        if (topic !== TELEMETRY_TOPIC) return;
        try {
          const envelope = JSON.parse(new TextDecoder().decode(payload)) as TelemetryEnvelope;
          if (envelope.v !== 1 || envelope.room !== summary.name) return;
          update(summary.name, (state) => applyEnvelope(state, envelope));
        } catch {
          addLocal(summary.name, 'error', { error: 'Malformed telemetry packet received.' });
        }
      });
      room.on(RoomEvent.ConnectionStateChanged, (state) => update(summary.name, (current) => ({ ...current, connection: connectionLabel(state) })));
      room.on(RoomEvent.Reconnecting, () => update(summary.name, (current) => ({ ...current, connection: 'reconnecting' })));
      room.on(RoomEvent.ParticipantConnected, (participant) => addLocal(summary.name, 'participant_connected', { identity: participant.identity, name: participant.name }));
      room.on(RoomEvent.ParticipantDisconnected, (participant) => addLocal(summary.name, 'participant_disconnected', { identity: participant.identity }));
      room.on(RoomEvent.ParticipantAttributesChanged, (changed, participant) => addLocal(summary.name, 'participant_attributes', { identity: participant.identity, changed }));
      room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => update(summary.name, (current) => ({
        ...current,
        participants: current.participants.map((participant) => ({ ...participant, speaking: speakers.some((speaker) => speaker.identity === participant.identity) })),
      })));
      await room.connect(token.serverUrl, token.participantToken, { autoSubscribe: false });
      await room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify({ type: 'subscribe', v: 1 })), { reliable: true, topic: SUBSCRIBE_TOPIC });
      update(summary.name, (state) => ({ ...state, connection: 'connected' }));
    } catch (error) {
      rooms.current.get(summary.name)?.disconnect();
      rooms.current.delete(summary.name);
      update(summary.name, (state) => ({ ...state, connection: 'error', error: error instanceof Error ? error.message : 'Observer connection failed.' }));
    }
  }, [addLocal, update]);

  const disconnectRoom = useCallback((name: string) => {
    rooms.current.get(name)?.disconnect();
    rooms.current.delete(name);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/rooms', { cache: 'no-store' });
      const body = await response.json();
      const next = (body.rooms ?? []) as RoomSummary[];
      summariesRef.current = next;
      setSummaries(next);
      const active = new Set(next.map((room) => room.name));
      for (const name of rooms.current.keys()) if (!active.has(name)) disconnectRoom(name);
      for (const summary of next) void connectRoom(summary);
    } catch {
      setSummaries([]);
    }
  }, [connectRoom, disconnectRoom]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    return () => {
      window.clearInterval(timer);
      for (const room of rooms.current.values()) room.disconnect();
      rooms.current.clear();
    };
  }, [refresh]);

  return { summaries, telemetry, refresh };
}

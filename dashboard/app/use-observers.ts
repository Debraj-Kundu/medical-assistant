'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { emptyTelemetry, RoomSummary, RoomTelemetry, TelemetryEnvelope, ToolRun } from '@/lib/types';

const ROOM_POLL_MS = 3000;
const TELEMETRY_POLL_MS = 1000;
const MAX_EVENTS = 160;

type RoomMap = Record<string, RoomTelemetry>;
type TelemetryResponse = {
  room: string;
  snapshot: TelemetryEnvelope | null;
  events: TelemetryEnvelope[];
  latestSeq: number;
  status: RoomTelemetry['streamStatus'];
  lastEventAt: number | null;
  endedAt: number | null;
};

function cap<T>(items: T[], max: number) {
  return items.length > max ? items.slice(items.length - max) : items;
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
    if (update.message) next.updates = [...next.updates, String(update.message)];
  } else if (type === 'tool_call_ended') {
    next.status = update.status === 'error' ? 'error' : update.status === 'cancelled' ? 'cancelled' : 'done';
    next.output = update.message ?? undefined;
    next.endedAt = payload.created_at ?? Date.now() / 1000;
  }
  const result = index >= 0 ? current.map((tool, i) => (i === index ? next : tool)) : [...current, next];
  return cap(result, 40);
}

function applyEnvelope(state: RoomTelemetry, envelope: TelemetryEnvelope): RoomTelemetry {
  if (envelope.type === 'snapshot') {
    const p = envelope.payload;
    return {
      ...state,
      connection: 'connected',
      telemetryReady: true,
      agentState: p.agent_state ?? state.agentState,
      userState: p.user_state ?? state.userState,
      currentAgent: p.current_agent ?? envelope.agent ?? state.currentAgent,
      conversation: cap(p.conversation ?? state.conversation, 100),
      tools: cap(p.tools ?? state.tools, 40),
      participants: p.participants ?? state.participants,
      usage: p.usage ?? state.usage,
      llmTurns: p.llm_turns ?? state.llmTurns,
      llmCost: p.llm_cost ?? state.llmCost,
      lastMetrics: p.last_metrics ?? state.lastMetrics,
      startedAt: p.started_at ?? state.startedAt,
      endedAt: p.ended_at ?? state.endedAt,
      events: cap([...state.events, envelope], MAX_EVENTS),
      lastEventAt: envelope.ts * 1000,
      error: null,
    };
  }

  const next: RoomTelemetry = {
    ...state,
    telemetryReady: true,
    events: cap([...state.events, envelope], MAX_EVENTS),
    lastEventAt: envelope.ts * 1000,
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
    case 'llm_usage': {
      const cost = p.cost ?? {};
      const priced = typeof cost.cost_usd === 'number';
      return {
        ...next,
        llmTurns: cap([...next.llmTurns, cost], 200),
        llmCost: {
          ...next.llmCost,
          status: priced ? next.llmCost.status : 'partial',
          total_usd: next.llmCost.total_usd + (priced ? cost.cost_usd : 0),
          turns: next.llmCost.turns + 1,
          input_tokens: next.llmCost.input_tokens + Number(cost.input_tokens ?? 0),
          input_cached_tokens: next.llmCost.input_cached_tokens + Number(cost.input_cached_tokens ?? 0),
          output_tokens: next.llmCost.output_tokens + Number(cost.output_tokens ?? 0),
          unpriced_models: priced ? next.llmCost.unpriced_models : [...(next.llmCost.unpriced_models ?? []), `${cost.provider}/${cost.model}`],
        },
      };
    }
    case 'metrics':
      return { ...next, lastMetrics: { ...next.lastMetrics, ...(p.metrics ?? p) } };
    case 'handoff':
      return { ...next, currentAgent: p.new_agent_id ?? p.new_agent ?? next.currentAgent };
    case 'error':
      return { ...next, error: p.error ?? 'Agent error' };
    case 'session_started':
      return { ...next, startedAt: envelope.ts * 1000 };
    case 'session_ended':
      return { ...next, connection: 'disconnected', streamStatus: 'ended', endedAt: envelope.ts * 1000, llmCost: p.llm_cost ?? next.llmCost };
    default:
      return next;
  }
}

export function useObservers() {
  const [summaries, setSummaries] = useState<RoomSummary[]>([]);
  const [roomsError, setRoomsError] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<RoomMap>({});
  const summariesRef = useRef<RoomSummary[]>([]);
  const telemetryRef = useRef<RoomMap>({});
  const inFlight = useRef(new Set<string>());

  const update = useCallback((name: string, fn: (current: RoomTelemetry) => RoomTelemetry) => {
    setTelemetry((all) => {
      const next = { ...all, [name]: fn(all[name] ?? emptyTelemetry()) };
      telemetryRef.current = next;
      return next;
    });
  }, []);

  const pollTelemetry = useCallback(async (summary: RoomSummary) => {
    if (inFlight.current.has(summary.name)) return;
    inFlight.current.add(summary.name);
    try {
      const current = telemetryRef.current[summary.name] ?? emptyTelemetry();
      const response = await fetch(`/api/telemetry?room=${encodeURIComponent(summary.name)}&after=${current.lastSeq}`, { cache: 'no-store' });
      const body = await response.json() as TelemetryResponse & { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Telemetry unavailable');
      setTelemetry((all) => {
        let next = all[summary.name] ?? emptyTelemetry();
        if (body.snapshot && body.snapshot.seq > next.lastSeq) {
          next = applyEnvelope(next, body.snapshot);
          next = { ...next, lastSeq: body.snapshot.seq };
        }
        for (const event of [...(body.events ?? [])].sort((a, b) => a.seq - b.seq)) {
          if (event.seq <= next.lastSeq) continue;
          next = applyEnvelope(next, event);
          next = { ...next, lastSeq: event.seq };
        }
        const nextStatus = next.streamStatus === 'ended' ? 'ended' : body.status;
        next = {
          ...next,
          connection: nextStatus === 'ended' ? 'disconnected' : 'connected',
          streamStatus: nextStatus,
          lastEventAt: body.lastEventAt ? body.lastEventAt * 1000 : next.lastEventAt,
          endedAt: body.endedAt ? body.endedAt * 1000 : next.endedAt,
          error: null,
        };
        const result = { ...all, [summary.name]: next };
        telemetryRef.current = result;
        return result;
      });
    } catch (error) {
      update(summary.name, (state) => ({
        ...state,
        connection: 'error',
        error: error instanceof Error ? error.message : 'Telemetry unavailable',
      }));
    } finally {
      inFlight.current.delete(summary.name);
    }
  }, [update]);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/rooms', { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'Rooms unavailable');
      const next = (body.rooms ?? []) as RoomSummary[];
      setRoomsError(body.telemetryError ?? null);
      summariesRef.current = next;
      setSummaries(next);
    } catch (error) {
      setRoomsError(error instanceof Error ? error.message : 'Rooms unavailable');
      summariesRef.current = [];
      setSummaries([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const roomTimer = window.setInterval(() => void refresh(), ROOM_POLL_MS);
    const telemetryTimer = window.setInterval(() => {
      const roomsToPoll = summariesRef.current.filter((summary) => summary.status !== 'ended' || !telemetryRef.current[summary.name]?.telemetryReady);
      void Promise.all(roomsToPoll.map((summary) => pollTelemetry(summary)));
    }, TELEMETRY_POLL_MS);
    return () => {
      window.clearInterval(roomTimer);
      window.clearInterval(telemetryTimer);
    };
  }, [pollTelemetry, refresh]);

  return { summaries, telemetry, refresh, roomsError };
}

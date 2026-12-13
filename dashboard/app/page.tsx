'use client';

import {
  Activity,
  AlertTriangle,
  ArrowRight,
  AudioLines,
  Bot,
  CheckCircle2,
  ChevronRight,
  CircleDollarSign,
  CircleDot,
  Clock3,
  Code2,
  Cpu,
  Gauge,
  Headphones,
  Layers3,
  MessageSquareText,
  Mic2,
  Radio,
  RefreshCw,
  Server,
  ShieldAlert,
  Sparkles,
  TerminalSquare,
  Users,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useObservers } from './use-observers';
import { AgentState, RoomSummary, RoomTelemetry, ToolRun } from '@/lib/types';

const stateCopy: Record<AgentState, string> = {
  initializing: 'Initializing',
  idle: 'Idle',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  unknown: 'Unknown',
};

function shortRoom(name: string) {
  return name.replace(/^veda-/, '');
}

function relativeTime(value: number | null) {
  if (!value) return 'waiting for telemetry';
  const seconds = Math.max(0, Math.floor((Date.now() - value) / 1000));
  if (seconds < 2) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.floor(seconds / 60)}m ago`;
}

function elapsed(startedAt: number | null, endedAt: number | null = null) {
  if (!startedAt) return '—';
  const finish = endedAt ?? Date.now();
  const seconds = Math.max(0, Math.floor((finish - startedAt) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function money(value: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: value < 0.01 ? 4 : 2, maximumFractionDigits: 4 }).format(value);
}

function latency(metrics: Record<string, any>) {
  const value = metrics.e2e_latency ?? metrics.e2eLatency;
  return typeof value === 'number' ? `${Math.round(value * 1000)} ms` : '—';
}

function statusColor(state: AgentState) {
  if (state === 'speaking') return 'speaking';
  if (state === 'thinking') return 'thinking';
  if (state === 'listening') return 'listening';
  return 'neutral';
}

function Metric({ label, value, hint, icon: Icon }: { label: string; value: string; hint?: string; icon: typeof Activity }) {
  return <div className="metric-card"><div className="metric-icon"><Icon size={16} /></div><div><div className="metric-label">{label}</div><div className="metric-value">{value}</div>{hint && <div className="metric-hint">{hint}</div>}</div></div>;
}

function StatePill({ state }: { state: AgentState }) {
  return <span className={`state-pill ${statusColor(state)}`}><span className="pulse-dot" />{stateCopy[state] ?? state}</span>;
}

function CallCard({ summary, telemetry, selected, onClick }: { summary: RoomSummary; telemetry?: RoomTelemetry; selected: boolean; onClick: () => void }) {
  const state = telemetry?.agentState ?? 'initializing';
  const streamStatus = telemetry?.streamStatus ?? (summary.status === 'ended' ? 'ended' : summary.status === 'stale' ? 'stale' : 'waiting');
  const streamLabel = streamStatus === 'live' ? 'LIVE' : streamStatus.toUpperCase();
  const startedAt = telemetry?.startedAt ?? Date.parse(summary.createdAt);
  const endedAt = telemetry?.endedAt ?? (summary.endedAt ? Date.parse(summary.endedAt) : null);
  return <button className={`call-card ${selected ? 'selected' : ''}`} onClick={onClick}>
    <div className="call-card-top"><span className={`live-mark ${streamStatus}`}><span />{streamLabel}</span><span className="call-time">{elapsed(startedAt, endedAt)}</span></div>
    <div className="call-card-title"><span className="room-avatar"><Radio size={16} /></span><span className="room-id">{shortRoom(summary.name)}</span><ChevronRight size={16} className="muted-icon" /></div>
    <div className="call-card-meta"><span><Bot size={13} />{telemetry?.currentAgent ?? summary.agentName ?? 'Veda agent'}</span><StatePill state={state} /></div>
    <div className="call-card-footer"><span><Users size={13} />{summary.numParticipants} participants</span><span className={streamStatus === 'live' ? 'connected-text' : 'warn-text'}>{streamStatus}</span></div>
  </button>;
}

function Conversation({ data }: { data: RoomTelemetry }) {
  return <div className="conversation-list">
    {data.conversation.length === 0 && !data.liveTranscript ? <div className="empty-panel"><MessageSquareText size={22} /><p>{data.telemetryReady ? 'Waiting for the first committed turn…' : 'Waiting for agent telemetry…'}</p><span>{data.telemetryReady ? 'Final transcripts appear here without entering the audio path.' : 'The call is visible, but the agent has not exported its first event yet.'}</span></div> : data.conversation.map((line) => <div key={line.id} className={`conversation-line ${line.role}`}>
      <div className="speaker-mark">{line.role === 'user' ? <Mic2 size={14} /> : <Bot size={14} />}</div>
      <div className="conversation-body"><div className="conversation-meta"><span>{line.role === 'user' ? 'Patient' : 'Veda'}</span><time>{new Date(line.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>{line.interrupted && <span className="interrupted">interrupted</span>}</div><p>{line.text || '…'}</p>{line.metrics && line.role === 'assistant' && <span className="inline-latency">e2e {latency(line.metrics)}</span>}</div>
    </div>)}
    {data.liveTranscript && <div className="conversation-line user live-line"><div className="speaker-mark"><Mic2 size={14} /></div><div className="conversation-body"><div className="conversation-meta"><span>Patient · live transcript</span><span className="live-word">capturing</span></div><p>{data.liveTranscript}<span className="typing-caret" /></p></div></div>}
  </div>;
}

function ToolCard({ tool }: { tool: ToolRun }) {
  const icon = tool.status === 'done' ? <CheckCircle2 size={15} /> : tool.status === 'error' ? <XCircle size={15} /> : tool.status === 'cancelled' ? <AlertTriangle size={15} /> : <span className="tool-spinner" />;
  return <div className={`tool-card ${tool.status}`}><div className="tool-card-icon">{icon}</div><div className="tool-card-body"><div className="tool-card-head"><code>{tool.name}</code><span>{tool.status}</span></div>{tool.arguments && <pre>{tool.arguments}</pre>}{tool.updates.map((message, i) => <p key={i} className="tool-update">↳ {message}</p>)}{tool.output && <p className="tool-output">{tool.output}</p>}</div></div>;
}

function ToolRail({ data }: { data: RoomTelemetry }) {
  return <div className="tool-rail">{data.tools.length === 0 ? <div className="empty-panel compact"><Wrench size={20} /><p>No tool calls yet</p><span>Function execution will stream here as it happens.</span></div> : [...data.tools].reverse().map((tool) => <ToolCard key={tool.callId} tool={tool} />)}</div>;
}

function Pipeline({ data }: { data: RoomTelemetry }) {
  const metrics = data.lastMetrics;
  const steps = [
    ['STT', metrics.transcription_delay ?? metrics.transcriptionDelay, 'transcription'],
    ['Turn detection', metrics.end_of_utterance_delay ?? metrics.end_of_turn_delay ?? metrics.endOfTurnDelay, 'endpointing'],
    ['LLM', metrics.llm_node_ttft ?? metrics.llmNodeTtft ?? metrics.ttft, 'first token'],
    ['TTS', metrics.tts_node_ttfb ?? metrics.ttsNodeTtfb ?? metrics.ttfb, 'first audio'],
  ];
  return <div className="pipeline">{steps.map(([name, value, hint], index) => <div className="pipeline-step" key={name}><div className="pipeline-number">0{index + 1}</div><div><div className="pipeline-name">{name}</div><div className="pipeline-value">{typeof value === 'number' ? `${Math.round(value * 1000)} ms` : '—'}</div><div className="pipeline-hint">{hint}</div></div>{index < steps.length - 1 && <ArrowRight size={15} className="pipeline-arrow" />}</div>)}</div>;
}

function EventStream({ data }: { data: RoomTelemetry }) {
  return <div className="event-stream">{[...data.events].reverse().slice(0, 30).map((event) => <div key={event.id} className="event-row"><span className="event-time">{new Date(event.ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span><span className={`event-type ${event.type}`}>{event.type.replaceAll('_', ' ')}</span><span className="event-detail">{event.type === 'llm_usage' && typeof event.payload?.cost?.cost_usd === 'number' ? money(event.payload.cost.cost_usd) : event.payload?.name ?? event.payload?.new_state ?? event.payload?.text ?? event.payload?.error ?? event.agent ?? ''}</span></div>)}{data.events.length === 0 && <div className="empty-panel compact"><TerminalSquare size={20} /><p>Event stream is armed</p><span>LiveKit agent events will appear here.</span></div>}</div>;
}

function SidePanel({ data }: { data: RoomTelemetry }) {
  const usage = data.usage[0] ?? {};
  return <aside className="side-panel">
    <div className="panel-section"><div className="panel-title"><span>Agent runtime</span><span className={`tiny-live ${data.streamStatus}`}><span />{data.streamStatus.toUpperCase()}</span></div><div className="runtime-agent"><div className="agent-orb"><Sparkles size={19} /></div><div><strong>{data.currentAgent}</strong><span>Veda voice agent</span></div></div><div className="runtime-grid"><div><span>State</span><strong><StatePill state={data.agentState} /></strong></div><div><span>User</span><strong>{data.userState}</strong></div><div><span>Last event</span><strong>{relativeTime(data.lastEventAt)}</strong></div><div><span>Session</span><strong>{elapsed(data.startedAt, data.endedAt)}</strong></div></div></div>
    <div className="panel-section"><div className="panel-title"><span>Participants</span><span className="count-badge">{data.participants.length}</span></div><div className="participant-list">{data.participants.length ? data.participants.map((participant) => <div className="participant-row" key={participant.identity}><span className={`participant-dot ${participant.isAgent ? 'agent' : ''}`} /><span className="participant-name">{participant.name || participant.identity}</span>{participant.speaking && <AudioLines size={14} className="speaking-icon" />}<span className="participant-type">{participant.isAgent ? 'agent' : 'caller'}</span></div>) : <span className="muted-copy">Participant metadata arrives with the observer snapshot.</span>}</div></div>
    <div className="panel-section cost-section"><div className="panel-title"><span>LLM cost</span><CircleDollarSign size={15} /></div><div className="cost-total">{money(data.llmCost.total_usd)}</div><div className="cost-grid"><div><span>Turns</span><strong>{data.llmCost.turns}</strong></div><div><span>Input tokens</span><strong>{data.llmCost.input_tokens.toLocaleString()}</strong></div><div><span>Cached input</span><strong>{data.llmCost.input_cached_tokens.toLocaleString()}</strong></div><div><span>Output tokens</span><strong>{data.llmCost.output_tokens.toLocaleString()}</strong></div></div><span className="muted-copy">{data.llmCost.status === 'estimated' ? 'Estimated from reported GPT-4.1 usage.' : 'Some model usage is not priced.'}</span></div>
    <div className="panel-section"><div className="panel-title"><span>Model usage</span><Cpu size={15} /></div><div className="usage-list">{Object.entries(usage).filter(([key]) => !['provider', 'model', 'type'].includes(key)).slice(0, 5).map(([key, value]) => <div key={key}><span>{key.replaceAll('_', ' ')}</span><strong>{typeof value === 'number' ? Math.round(value).toLocaleString() : String(value)}</strong></div>)}{!Object.keys(usage).length && <span className="muted-copy">Usage updates will appear as the session runs.</span>}</div></div>
    {data.error && <div className="error-box"><ShieldAlert size={16} /><span>{data.error}</span></div>}
  </aside>;
}

function SelectedCall({ summary, data, onRefresh }: { summary: RoomSummary; data: RoomTelemetry; onRefresh: () => void }) {
  return <main className="main-content">
    <div className="call-header"><div><div className="eyebrow"><span className={`live-mark ${data.streamStatus}`}><span />{data.streamStatus === 'live' ? 'LIVE SESSION' : data.streamStatus.toUpperCase()}</span><span className="eyebrow-separator">/</span><span>{shortRoom(summary.name)}</span></div><h1>Agent conversation <span className="room-code">{summary.name}</span></h1><p className="header-subtitle">Replayable telemetry · last event {relativeTime(data.lastEventAt)}</p></div><div className="header-actions"><span className={`connection-badge ${data.streamStatus}`}><span />{data.streamStatus}</span><button className="icon-button" title="Refresh room list" onClick={onRefresh}><RefreshCw size={17} /></button></div></div>
    <div className="metrics-row"><Metric label="Agent state" value={stateCopy[data.agentState] ?? data.agentState} hint={data.currentAgent} icon={Activity} /><Metric label="End-to-end latency" value={latency(data.lastMetrics)} hint="last completed turn" icon={Gauge} /><Metric label="Tools executed" value={String(data.tools.length)} hint={`${data.tools.filter((tool) => tool.status === 'running').length} running now`} icon={Wrench} /><Metric label="Session duration" value={elapsed(data.startedAt, data.endedAt)} hint={`${summary.numParticipants} participants`} icon={Clock3} /><Metric label="LLM cost" value={money(data.llmCost.total_usd)} hint={`${data.llmCost.turns} GPT-4.1 turns`} icon={CircleDollarSign} /></div>
    <div className="dashboard-grid"><section className="panel conversation-panel"><div className="panel-heading"><div><span className="section-kicker"><MessageSquareText size={14} />CONVERSATION</span><h2>What is happening in the call</h2></div><span className="packet-badge"><Radio size={13} />replayable stream</span></div><Conversation data={data} /></section><section className="panel tools-panel"><div className="panel-heading"><div><span className="section-kicker"><Code2 size={14} />ORCHESTRATION</span><h2>Tools & handoffs</h2></div><span className="packet-badge">{data.tools.length} calls</span></div><ToolRail data={data} /></section></div>
    <section className="panel pipeline-panel"><div className="panel-heading"><div><span className="section-kicker"><Layers3 size={14} />PIPELINE HEALTH</span><h2>Turn timing</h2></div><span className="panel-caption">from LiveKit per-turn metrics</span></div><Pipeline data={data} /></section>
    <div className="lower-grid"><section className="panel event-panel"><div className="panel-heading"><div><span className="section-kicker"><Activity size={14} />EVENTS</span><h2>Live agent event stream</h2></div><span className="panel-caption">{data.events.length} retained</span></div><EventStream data={data} /></section><SidePanel data={data} /></div>
  </main>;
}

export default function Dashboard() {
  const { summaries, telemetry, refresh, roomsError } = useObservers();
  const [selected, setSelected] = useState<string | null>(null);
  const demo = process.env.NEXT_PUBLIC_DASHBOARD_DEMO === 'true';

  useEffect(() => {
    if (!selected && summaries[0]) setSelected(summaries[0].name);
    if (selected && summaries.length && !summaries.some((summary) => summary.name === selected)) setSelected(summaries[0].name);
  }, [selected, summaries]);

  const currentSummary = summaries.find((summary) => summary.name === selected) ?? summaries[0];
  const currentTelemetry = currentSummary ? telemetry[currentSummary.name] ?? { ...emptyForRender(), llmCost: currentSummary.llmCost ?? emptyForRender().llmCost } : null;
  const connectedCount = Object.values(telemetry).filter((item) => item.streamStatus === 'live').length;

  const activeCount = summaries.filter((summary) => summary.status !== 'ended').length;
  const retainedCount = summaries.length - activeCount;
  return <div className="shell"><header className="topbar"><div className="brand"><div className="brand-mark"><Activity size={20} /></div><div><div className="brand-name">VEDA <span>SIGNAL</span></div><div className="brand-subtitle">Live agent observatory</div></div></div><div className="topbar-center"><span className={`system-status ${roomsError ? 'degraded' : ''}`}><span />{roomsError ? 'TELEMETRY DEGRADED' : 'SYSTEM OPERATIONAL'}</span><span className="topbar-divider" /><span className="topbar-muted">{activeCount} active · {retainedCount} retained</span></div><div className="topbar-right"><span className="observer-count"><Headphones size={15} />{connectedCount} live streams</span><div className="profile-dot">VS</div></div></header><div className="workspace"><aside className="calls-sidebar"><div className="sidebar-heading"><div><div className="section-kicker"><Radio size={14} />CALLS</div><h2>Live & history</h2></div><span className="count-badge accent">{activeCount}</span></div><p className="sidebar-description">Active calls and completed sessions remain available for the telemetry retention window.</p>{roomsError && <div className="error-box"><ShieldAlert size={16} /><span>{roomsError}</span></div>}<div className="call-list">{summaries.map((summary) => <CallCard key={summary.name} summary={summary} telemetry={telemetry[summary.name]} selected={summary.name === currentSummary?.name} onClick={() => setSelected(summary.name)} />)}{!summaries.length && <div className="empty-sidebar"><div className="empty-orb"><Radio size={20} /></div><strong>{demo ? 'Demo mode ready' : 'No calls yet'}</strong><span>{demo ? 'Set DASHBOARD_DEMO=true and start the demo stream.' : 'When a Veda call starts, it will appear here automatically.'}</span></div>}</div><div className="sidebar-footer"><div><Server size={14} /><span>Telemetry store</span><b>replayable</b></div><div><ShieldAlert size={14} /><span>Audio path</span><b>read-only</b></div></div></aside>{currentSummary && currentTelemetry ? <SelectedCall summary={currentSummary} data={currentTelemetry} onRefresh={() => void refresh()} /> : <div className="main-empty"><div className="empty-orb large"><Radio size={30} /></div><h1>Waiting for a live session</h1><p>Start a Veda call to inspect transcripts, agent reasoning signals, tool execution, timing, cost, and participant state in real time.</p><div className="empty-capabilities"><span><MessageSquareText size={15} />transcripts</span><span><Wrench size={15} />tools</span><span><CircleDollarSign size={15} />cost</span><span><Users size={15} />rooms</span></div></div>}</div><footer className="footer"><span>Veda Signal · internal operations view</span><span>Telemetry is read-only and does not subscribe to caller audio</span></footer></div>;
}

function emptyForRender(): RoomTelemetry {
  return { connection: 'connecting', streamStatus: 'waiting', telemetryReady: false, lastSeq: 0, agentState: 'initializing', userState: 'listening', currentAgent: 'IntakeAgent', conversation: [], liveTranscript: '', liveTranscriptFinal: false, tools: [], events: [], participants: [], usage: [], llmTurns: [], llmCost: { currency: 'USD', status: 'estimated', total_usd: 0, turns: 0, input_tokens: 0, input_cached_tokens: 0, output_tokens: 0, unpriced_models: [] }, lastMetrics: {}, lastEventAt: null, startedAt: null, endedAt: null, error: null };
}

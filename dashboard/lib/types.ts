export type AgentState = 'initializing' | 'idle' | 'listening' | 'thinking' | 'speaking' | 'unknown';
export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error';
export type TelemetryStreamStatus = 'waiting' | 'live' | 'stale' | 'ended';

export type RoomSummary = {
  name: string;
  sid: string;
  numParticipants: number;
  createdAt: string;
  recording: boolean;
  agentIdentity: string | null;
  agentName: string | null;
  callerIdentity: string | null;
  status?: 'active' | 'ended' | 'stale';
  endedAt?: string | null;
  lastEventAt?: number | null;
  llmCost?: LlmCost | null;
};

export type LlmCost = {
  currency: 'USD';
  status: 'estimated' | 'partial' | 'unpriced_model';
  total_usd: number;
  turns: number;
  input_tokens: number;
  input_cached_tokens: number;
  output_tokens: number;
  unpriced_models?: string[];
  pricing_basis?: string;
};

export type TelemetryEnvelope = {
  v: 1;
  id: string;
  seq: number;
  room: string;
  type: string;
  ts: number;
  agent: string | null;
  payload: Record<string, any>;
};

export type ConversationLine = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  ts: number;
  interrupted?: boolean;
  metrics?: Record<string, any>;
};

export type ToolRun = {
  callId: string;
  name: string;
  arguments?: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
  output?: string;
  startedAt?: number;
  endedAt?: number;
  updates: string[];
};

export type RoomTelemetry = {
  connection: ConnectionState;
  streamStatus: TelemetryStreamStatus;
  telemetryReady: boolean;
  lastSeq: number;
  agentState: AgentState;
  userState: string;
  currentAgent: string;
  conversation: ConversationLine[];
  liveTranscript: string;
  liveTranscriptFinal: boolean;
  tools: ToolRun[];
  events: TelemetryEnvelope[];
  participants: { identity: string; name?: string; kind?: string; isAgent?: boolean; speaking?: boolean }[];
  usage: Record<string, any>[];
  llmTurns: Record<string, any>[];
  llmCost: LlmCost;
  lastMetrics: Record<string, any>;
  lastEventAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
  error: string | null;
  demo?: boolean;
};

export const emptyTelemetry = (): RoomTelemetry => ({
  connection: 'connecting',
  streamStatus: 'waiting',
  telemetryReady: false,
  lastSeq: 0,
  agentState: 'initializing',
  userState: 'listening',
  currentAgent: 'IntakeAgent',
  conversation: [],
  liveTranscript: '',
  liveTranscriptFinal: false,
  tools: [],
  events: [],
  participants: [],
  usage: [],
  llmTurns: [],
  llmCost: {
    currency: 'USD',
    status: 'estimated',
    total_usd: 0,
    turns: 0,
    input_tokens: 0,
    input_cached_tokens: 0,
    output_tokens: 0,
    unpriced_models: [],
  },
  lastMetrics: {},
  lastEventAt: null,
  startedAt: null,
  endedAt: null,
  error: null,
});

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createClient } from 'redis';

type TelemetryEvent = {
  v: 1;
  id: string;
  seq: number;
  room: string;
  type: string;
  ts: number;
  agent: string | null;
  payload: Record<string, unknown>;
};

type ReadResult = {
  room: string;
  snapshot: TelemetryEvent | null;
  events: TelemetryEvent[];
  latestSeq: number;
  status: 'waiting' | 'live' | 'stale' | 'ended';
  lastEventAt: number | null;
  endedAt: number | null;
};

export type TelemetryRoomSummary = {
  name: string;
  latestSeq: number;
  status: 'active' | 'ended' | 'stale';
  lastEventAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
  participantCount: number;
  agentName: string | null;
  llmCost: Record<string, unknown> | null;
};

const ROOM_PATTERN = /^veda-[A-Za-z0-9-]+$/;
const configuredRetention = Number(process.env.TELEMETRY_RETENTION_SECONDS || 7 * 24 * 60 * 60);
const RETENTION_SECONDS = Number.isFinite(configuredRetention) && configuredRetention > 0 ? configuredRetention : 7 * 24 * 60 * 60;
const MEMORY_LIMIT = 2000;

@Injectable()
export class TelemetryService {
  private readonly logger = new Logger(TelemetryService.name);
  private readonly secret = process.env.TELEMETRY_SHARED_SECRET || 'veda-local-telemetry';
  private readonly memory = new Map<string, TelemetryEvent[]>();
  private readonly snapshots = new Map<string, TelemetryEvent>();
  private readonly latest = new Map<string, TelemetryEvent>();
  private readonly roomMeta = new Map<string, TelemetryRoomSummary>();
  private redis: ReturnType<typeof createClient> | null = null;
  private redisReady = false;

  constructor() {
    void this.connectRedis();
  }

  authorize(secret: string | undefined) {
    return Boolean(secret) && secret === this.secret;
  }

  async ingest(body: unknown) {
    const events = this.parseEvents(body);
    for (const event of events) await this.store(event);
    return { accepted: events.length, latestSeq: events[events.length - 1]?.seq ?? 0 };
  }

  async read(room: string, after: number): Promise<ReadResult> {
    this.assertRoom(room);
    const snapshot = this.redisReady ? await this.readSnapshot(room) : this.snapshots.get(room) ?? null;
    const all = this.redisReady ? await this.readStream(room) : this.memory.get(room) ?? [];
    const latest = all[all.length - 1] ?? this.latest.get(room) ?? snapshot;
    const baseline = snapshot && after < snapshot.seq ? snapshot.seq : after;
    const events = all.filter((event) => event.seq > baseline).slice(-250);
    const lastEventAt = latest?.ts ?? null;
    const status = latest?.type === 'session_ended'
      ? 'ended'
      : !latest
        ? 'waiting'
        : Date.now() / 1000 - latest.ts <= 10
          ? 'live'
          : 'stale';
    return {
      room,
      snapshot: after < (snapshot?.seq ?? 0) ? snapshot : null,
      events,
      latestSeq: latest?.seq ?? snapshot?.seq ?? 0,
      status,
      lastEventAt,
      endedAt: latest?.type === 'session_ended' ? latest.ts * 1000 : null,
    };
  }

  async listRooms(limit = 100): Promise<TelemetryRoomSummary[]> {
    if (this.redisReady && this.redis) {
      try {
        // Redis supports LIMIT with score/lex ranges, not with a rank range.
        // Read newest-first and apply the small dashboard limit in memory.
        const names = (await this.redis.zRange(this.roomIndexKey(), 0, -1, { REV: true })).slice(0, limit);
        const metadata = await this.redis.mGet(names.map((name) => this.metaKey(name)));
        return metadata
          .map((value) => value ? JSON.parse(value) as TelemetryRoomSummary : null)
          .filter((value): value is TelemetryRoomSummary => Boolean(value))
          .map((value) => ({ ...value, status: this.currentRoomStatus(value) }));
      } catch (error) {
        this.logger.warn(`telemetry room index read failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return [...this.roomMeta.values()]
      .map((value) => ({ ...value, status: this.currentRoomStatus(value) }))
      .sort((a, b) => (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0))
      .slice(0, limit);
  }

  private currentRoomStatus(room: TelemetryRoomSummary): TelemetryRoomSummary['status'] {
    if (room.status === 'ended') return 'ended';
    return room.lastEventAt && Date.now() / 1000 - room.lastEventAt <= 10 ? 'active' : 'stale';
  }

  private async connectRedis() {
    const url = process.env.REDIS_URL;
    if (!url) return;
    const client = createClient({ url });
    client.on('error', (error) => {
      this.redisReady = false;
      this.logger.warn(`telemetry redis unavailable: ${error.message}`);
    });
    try {
      await client.connect();
      this.redis = client;
      this.redisReady = true;
      for (const [room, events] of this.memory.entries()) {
        for (const event of events) {
          await client.xAdd(this.streamKey(room), '*', { seq: String(event.seq), event: JSON.stringify(event) });
        }
        await client.expire(this.streamKey(room), RETENTION_SECONDS);
        const snapshot = this.snapshots.get(room);
        if (snapshot) await client.set(this.snapshotKey(room), JSON.stringify(snapshot), { EX: RETENTION_SECONDS });
        const meta = this.roomMeta.get(room);
        if (meta) {
          await client.zAdd(this.roomIndexKey(), { score: meta.lastEventAt ?? 0, value: room });
          await client.set(this.metaKey(room), JSON.stringify(meta), { EX: RETENTION_SECONDS });
        }
      }
      this.logger.log('telemetry replay store connected');
    } catch (error) {
      this.logger.warn(`telemetry replay store disabled: ${error instanceof Error ? error.message : String(error)}`);
      await client.disconnect().catch(() => undefined);
    }
  }

  private parseEvents(body: unknown): TelemetryEvent[] {
    if (!body || typeof body !== 'object' || !Array.isArray((body as { events?: unknown }).events)) {
      throw new BadRequestException('events must be an array');
    }
    const raw = (body as { events: unknown[] }).events;
    if (raw.length === 0 || raw.length > 50) throw new BadRequestException('events must contain between 1 and 50 items');
    return raw.map((value) => {
      if (!value || typeof value !== 'object') throw new BadRequestException('invalid telemetry event');
      const event = value as Partial<TelemetryEvent>;
      if (event.v !== 1 || typeof event.id !== 'string' || typeof event.seq !== 'number' || !Number.isSafeInteger(event.seq) || event.seq < 1 ||
          typeof event.room !== 'string' || typeof event.type !== 'string' || typeof event.ts !== 'number' ||
          (event.agent !== null && typeof event.agent !== 'string') || !event.payload || typeof event.payload !== 'object') {
        throw new BadRequestException('invalid telemetry event envelope');
      }
      this.assertRoom(event.room);
      return event as TelemetryEvent;
    }).sort((a, b) => a.seq - b.seq);
  }

  private assertRoom(room: string) {
    if (!ROOM_PATTERN.test(room)) throw new BadRequestException('invalid room name');
  }

  private streamKey(room: string) {
    return `veda:telemetry:${room}`;
  }

  private snapshotKey(room: string) {
    return `veda:telemetry:snapshot:${room}`;
  }

  private roomIndexKey() {
    return 'veda:telemetry:rooms';
  }

  private metaKey(room: string) {
    return `veda:telemetry:meta:${room}`;
  }

  private updateRoomMeta(event: TelemetryEvent) {
    const previous = this.roomMeta.get(event.room);
    const payload = event.payload;
    const participants = Array.isArray(payload.participants) ? payload.participants.length : previous?.participantCount ?? 0;
    const startedAt = typeof payload.started_at === 'number' ? payload.started_at : previous?.startedAt ?? event.ts * 1000;
    const endedAt = event.type === 'session_ended' ? event.ts * 1000 : previous?.endedAt ?? null;
    const status = event.type === 'session_ended' || previous?.status === 'ended'
      ? 'ended'
      : Date.now() / 1000 - event.ts <= 10 ? 'active' : 'stale';
    const llmCost = payload.llm_cost && typeof payload.llm_cost === 'object'
      ? payload.llm_cost as Record<string, unknown>
      : previous?.llmCost ?? null;
    this.roomMeta.set(event.room, {
      name: event.room,
      latestSeq: Math.max(previous?.latestSeq ?? 0, event.seq),
      status,
      lastEventAt: Math.max(previous?.lastEventAt ?? 0, event.ts),
      startedAt,
      endedAt,
      participantCount: participants,
      agentName: typeof payload.current_agent === 'string' ? payload.current_agent : previous?.agentName ?? null,
      llmCost,
    });
  }

  private async store(event: TelemetryEvent) {
    const events = this.memory.get(event.room) ?? [];
    if (!events.some((current) => current.seq === event.seq)) {
      events.push(event);
      events.sort((a, b) => a.seq - b.seq);
      this.memory.set(event.room, events.slice(-MEMORY_LIMIT));
    }
    this.latest.set(event.room, event);
    if (event.type === 'snapshot') this.snapshots.set(event.room, event);
    this.updateRoomMeta(event);
    if (!this.redisReady || !this.redis) return;
    try {
      await this.redis.xAdd(this.streamKey(event.room), '*', { seq: String(event.seq), event: JSON.stringify(event) });
      await this.redis.expire(this.streamKey(event.room), RETENTION_SECONDS);
      if (event.type === 'snapshot') await this.redis.set(this.snapshotKey(event.room), JSON.stringify(event), { EX: RETENTION_SECONDS });
      const meta = this.roomMeta.get(event.room);
      if (meta) {
        await this.redis.zAdd(this.roomIndexKey(), { score: meta.lastEventAt ?? 0, value: event.room });
        await this.redis.set(this.metaKey(event.room), JSON.stringify(meta), { EX: RETENTION_SECONDS });
        await this.redis.expire(this.roomIndexKey(), RETENTION_SECONDS);
      }
    } catch (error) {
      this.redisReady = false;
      this.logger.warn(`telemetry redis write failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async readSnapshot(room: string) {
    if (!this.redis) return this.snapshots.get(room) ?? null;
    try {
      const value = await this.redis.get(this.snapshotKey(room));
      return value ? JSON.parse(value) as TelemetryEvent : null;
    } catch (error) {
      this.redisReady = false;
      this.logger.warn(`telemetry redis read failed: ${error instanceof Error ? error.message : String(error)}`);
      return this.snapshots.get(room) ?? null;
    }
  }

  private async readStream(room: string) {
    if (!this.redis) return this.memory.get(room) ?? [];
    try {
      const entries = await this.redis.xRange(this.streamKey(room), '-', '+');
      return entries.map((entry) => JSON.parse(entry.message.event) as TelemetryEvent).sort((a, b) => a.seq - b.seq);
    } catch (error) {
      this.redisReady = false;
      this.logger.warn(`telemetry redis stream read failed: ${error instanceof Error ? error.message : String(error)}`);
      return this.memory.get(room) ?? [];
    }
  }
}

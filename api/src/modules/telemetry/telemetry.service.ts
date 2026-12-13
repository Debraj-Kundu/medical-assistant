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
};

const ROOM_PATTERN = /^veda-[A-Za-z0-9-]+$/;
const RETENTION_SECONDS = 60 * 60;
const MEMORY_LIMIT = 2000;

@Injectable()
export class TelemetryService {
  private readonly logger = new Logger(TelemetryService.name);
  private readonly secret = process.env.TELEMETRY_SHARED_SECRET || 'veda-local-telemetry';
  private readonly memory = new Map<string, TelemetryEvent[]>();
  private readonly snapshots = new Map<string, TelemetryEvent>();
  private readonly latest = new Map<string, TelemetryEvent>();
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
    };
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

  private async store(event: TelemetryEvent) {
    const events = this.memory.get(event.room) ?? [];
    if (!events.some((current) => current.seq === event.seq)) {
      events.push(event);
      events.sort((a, b) => a.seq - b.seq);
      this.memory.set(event.room, events.slice(-MEMORY_LIMIT));
    }
    this.latest.set(event.room, event);
    if (event.type === 'snapshot') this.snapshots.set(event.room, event);
    if (!this.redisReady || !this.redis) return;
    try {
      await this.redis.xAdd(this.streamKey(event.room), '*', { seq: String(event.seq), event: JSON.stringify(event) });
      await this.redis.expire(this.streamKey(event.room), RETENTION_SECONDS);
      if (event.type === 'snapshot') await this.redis.set(this.snapshotKey(event.room), JSON.stringify(event), { EX: RETENTION_SECONDS });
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

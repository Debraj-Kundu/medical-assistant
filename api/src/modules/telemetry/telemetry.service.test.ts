import assert from 'node:assert/strict';
import test from 'node:test';
import { TelemetryService } from './telemetry.service';

const envelope = (seq: number, type: string, payload: Record<string, unknown>) => ({
  v: 1 as const,
  id: `test-${seq}`,
  seq,
  room: 'veda-test-room',
  type,
  ts: Date.now() / 1000,
  agent: 'IntakeAgent',
  payload,
});

test('returns a snapshot plus only events after that snapshot', async () => {
  const previousRedisUrl = process.env.REDIS_URL;
  process.env.REDIS_URL = '';
  try {
    const telemetry = new TelemetryService();
    await telemetry.ingest({ events: [
      envelope(1, 'session_started', {}),
      envelope(2, 'snapshot', { conversation: [] }),
      envelope(3, 'conversation', { role: 'user', text: 'hello' }),
    ] });

    const initial = await telemetry.read('veda-test-room', 0);
    assert.equal(initial.snapshot?.seq, 2);
    assert.deepEqual(initial.events.map((event) => event.seq), [3]);
    assert.equal(initial.latestSeq, 3);

    const resumed = await telemetry.read('veda-test-room', 2);
    assert.equal(resumed.snapshot, null);
    assert.deepEqual(resumed.events.map((event) => event.seq), [3]);
  } finally {
    if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousRedisUrl;
  }
});

test('rejects telemetry from rooms outside the Veda namespace', async () => {
  const previousRedisUrl = process.env.REDIS_URL;
  process.env.REDIS_URL = '';
  try {
    const telemetry = new TelemetryService();
    const invalid = { ...envelope(1, 'snapshot', {}), room: 'other-room' };
    await assert.rejects(() => telemetry.ingest({ events: [invalid] }));
  } finally {
    if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousRedisUrl;
  }
});

test('keeps completed room metadata and final LLM cost available', async () => {
  const previousRedisUrl = process.env.REDIS_URL;
  process.env.REDIS_URL = '';
  try {
    const telemetry = new TelemetryService();
    await telemetry.ingest({ events: [
      envelope(1, 'session_started', { started_at: 1_700_000_000_000, participants: [{ identity: 'patient' }] }),
      envelope(2, 'session_ended', { llm_cost: { currency: 'USD', status: 'estimated', total_usd: 0.0025, turns: 1 } }),
    ] });

    const read = await telemetry.read('veda-test-room', 0);
    assert.equal(read.status, 'ended');

    const rooms = await telemetry.listRooms();
    assert.equal(rooms[0]?.name, 'veda-test-room');
    assert.equal(rooms[0]?.status, 'ended');
    assert.equal(rooms[0]?.llmCost?.total_usd, 0.0025);
  } finally {
    if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousRedisUrl;
  }
});

test('reads the Redis room index newest-first without an invalid rank LIMIT', async () => {
  const previousRedisUrl = process.env.REDIS_URL;
  process.env.REDIS_URL = '';
  try {
    const telemetry = new TelemetryService();
    const calls: unknown[] = [];
    const now = Date.now() / 1000;
    const redis = {
      zRange: async (...args: unknown[]) => {
        calls.push(args);
        return ['veda-new-room', 'veda-old-room'];
      },
      mGet: async (names: string[]) => names.map((name) => JSON.stringify({ name: name.replace('veda:telemetry:meta:', ''), latestSeq: 3, status: 'active', lastEventAt: now, startedAt: now * 1000, endedAt: null, participantCount: 2, agentName: 'IntakeAgent', llmCost: null })),
    };
    (telemetry as any).redis = redis;
    (telemetry as any).redisReady = true;

    const rooms = await telemetry.listRooms(1);

    assert.equal(rooms.length, 1);
    assert.equal(rooms[0]?.name, 'veda-new-room');
    assert.deepEqual((calls[0] as unknown[]).slice(0, 3), ['veda:telemetry:rooms', 0, -1]);
    assert.deepEqual((calls[0] as unknown[])[3], { REV: true });
  } finally {
    if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousRedisUrl;
  }
});

test('keeps Redis available for stream reads when room listing temporarily fails', async () => {
  const previousRedisUrl = process.env.REDIS_URL;
  process.env.REDIS_URL = '';
  try {
    const telemetry = new TelemetryService();
    (telemetry as any).redis = {
      zRange: async () => { throw new Error('room index unavailable'); },
    };
    (telemetry as any).redisReady = true;

    await telemetry.listRooms();

    assert.equal((telemetry as any).redisReady, true);
  } finally {
    if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousRedisUrl;
  }
});

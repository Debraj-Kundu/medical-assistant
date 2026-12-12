import { ServiceUnavailableException } from '@nestjs/common';
import { AccessToken, AgentDispatchClient, RoomAgentDispatch, RoomConfiguration } from 'livekit-server-sdk';

const AGENT = () => process.env.LIVEKIT_AGENT_NAME || 'veda';

function keys() {
  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
  if (!LIVEKIT_URL || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) throw new ServiceUnavailableException('LiveKit keys not set');
  return { url: LIVEKIT_URL, key: LIVEKIT_API_KEY, secret: LIVEKIT_API_SECRET };
}

export const phoneEnabled = () => !!(process.env.SIP_OUTBOUND_TRUNK_ID && process.env.LIVEKIT_URL);

/** Starts the Veda agent in a fresh room. For phone legs the agent itself dials the patient. */
export async function dispatchAgent(prefix: string, metadata: Record<string, unknown>) {
  const { url, key, secret } = keys();
  const room = `${prefix}-${crypto.randomUUID()}`;
  const client = new AgentDispatchClient(url.replace(/^ws/, 'http'), key, secret);
  await client.createDispatch(room, AGENT(), { metadata: JSON.stringify(metadata) });
  return room;
}

/** A browser join token that also dispatches the agent with the given metadata. */
export async function browserJoin(prefix: string, metadata: Record<string, unknown>, identity = 'staff') {
  const { url, key, secret } = keys();
  const roomName = `${prefix}-${crypto.randomUUID()}`;
  const token = new AccessToken(key, secret, { identity: `${identity}-${crypto.randomUUID().slice(0, 8)}`, ttl: '15m' });
  token.addGrant({ room: roomName, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true });
  token.roomConfig = new RoomConfiguration({
    agents: [new RoomAgentDispatch({ agentName: AGENT(), metadata: JSON.stringify(metadata) })],
  });
  return { serverUrl: url, roomName, participantToken: await token.toJwt() };
}

/** Indian mobile to E.164 (+91XXXXXXXXXX); other numbers kept with a leading +. */
export function toE164(raw: string): string | null {
  const d = (raw || '').replace(/[^\d]/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return `+91${d}`;
  if (/^0[6-9]\d{9}$/.test(d)) return `+91${d.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(d)) return `+${d}`;
  return d.length >= 8 && d.length <= 15 ? `+${d}` : null;
}

export const last10 = (raw: string | null | undefined) => (raw || '').replace(/[^\d]/g, '').slice(-10);

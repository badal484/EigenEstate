import { randomUUID } from "node:crypto";
import {
  AccessToken,
  RoomAgentDispatch,
  RoomServiceClient,
  SipClient,
  WebhookReceiver,
} from "livekit-server-sdk";

/**
 * LiveKit, seen from the API and the worker: a room per call, the voice agent dispatched into
 * it, outgoing SIP calls and browser join tokens. Room and dispatch metadata carry ONLY the
 * call id; the agent fetches everything else from the API with its service credentials.
 */
export interface VoiceRooms {
  /** False when no LiveKit server is configured (calls cannot start). */
  readonly configured: boolean;
  /**
   * True when outgoing calls reach real phones (LiveKit with a SIP trunk to Plivo). Test (FAKE)
   * numbers are never used as caller ID then: the provider would drop the call unheard.
   */
  readonly dialsRealPhones: boolean;
  /** WebSocket address browsers connect to. */
  readonly url: string;
  /** Creates the call's room and dispatches the voice agent into it. */
  startRoom(input: { room: string; callId: string; maxMinutes: number }): Promise<void>;
  /** Dials a phone number into the room through the SIP outbound trunk. */
  dialOut(input: {
    room: string;
    to: string;
    from: string;
    identity: string;
    ringingTimeoutSeconds?: number;
    maxCallSeconds?: number;
  }): Promise<{ sipCallId: string | null }>;
  /** A short-lived token for a browser (Talk to the advisor). */
  browserToken(input: { room: string; identity: string; name: string }): Promise<string>;
  closeRoom(room: string): Promise<void>;
  /** Checks a webhook's signature (Authorization header); null when it is not valid. */
  verifyWebhook(body: string, auth: string | undefined): Promise<LiveKitWebhook | null>;
}

export interface LiveKitWebhook {
  id: string;
  event: string;
  room: string | null;
  participantIdentity: string | null;
  participantKind: string | null;
  createdAt: number;
}

/** Only the call id: never tokens, phone numbers or company details. */
export const roomMetadata = (callId: string) => JSON.stringify({ callId });

export function liveKitRooms(env: {
  LIVEKIT_URL: string;
  LIVEKIT_API_KEY: string;
  LIVEKIT_API_SECRET: string;
  LIVEKIT_SIP_OUTBOUND_TRUNK_ID: string;
  LIVEKIT_AGENT_NAME: string;
}): VoiceRooms {
  const configured = Boolean(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET);
  const http = env.LIVEKIT_URL.replace(/^ws/, "http");
  const rooms = configured
    ? new RoomServiceClient(http, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET)
    : null;
  const sip = configured ? new SipClient(http, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET) : null;
  const receiver = configured
    ? new WebhookReceiver(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET)
    : null;
  const need = <T>(v: T | null): T => {
    if (!v) throw new Error("LiveKit is not configured");
    return v;
  };
  return {
    configured,
    dialsRealPhones: configured && Boolean(env.LIVEKIT_SIP_OUTBOUND_TRUNK_ID),
    url: env.LIVEKIT_URL,
    async startRoom({ room, callId, maxMinutes }) {
      await need(rooms).createRoom({
        name: room,
        emptyTimeout: 60,
        departureTimeout: 20,
        maxParticipants: 6,
        metadata: roomMetadata(callId),
        agents: [
          new RoomAgentDispatch({
            agentName: env.LIVEKIT_AGENT_NAME,
            metadata: roomMetadata(callId),
          }),
        ],
      });
      void maxMinutes;
    },
    async dialOut({ room, to, from, identity, ringingTimeoutSeconds, maxCallSeconds }) {
      if (!env.LIVEKIT_SIP_OUTBOUND_TRUNK_ID) throw new Error("No SIP outbound trunk configured");
      const p = await need(sip).createSipParticipant(env.LIVEKIT_SIP_OUTBOUND_TRUNK_ID, to, room, {
        fromNumber: from,
        participantIdentity: identity,
        participantName: "Caller",
        ringingTimeout: ringingTimeoutSeconds ?? 45,
        maxCallDuration: maxCallSeconds,
        playDialtone: false,
        hidePhoneNumber: true,
      });
      return { sipCallId: p.sipCallId || null };
    },
    async browserToken({ room, identity, name }) {
      const at = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
        identity,
        name,
        ttl: "30m",
      });
      at.addGrant({
        room,
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
      });
      return at.toJwt();
    },
    async closeRoom(room) {
      try {
        await need(rooms).deleteRoom(room);
      } catch {
        // Already gone.
      }
    },
    async verifyWebhook(body, auth) {
      if (!receiver || !auth) return null;
      try {
        const e = await receiver.receive(body, auth);
        return {
          id: e.id || randomUUID(),
          event: e.event,
          room: e.room?.name ?? null,
          participantIdentity: e.participant?.identity ?? null,
          participantKind: e.participant ? String(e.participant.kind) : null,
          createdAt: Number(e.createdAt ?? 0),
        };
      } catch {
        return null;
      }
    },
  };
}

/** FAKE LiveKit for tests: records what would have happened. */
export interface FakeVoiceRooms extends VoiceRooms {
  started: Array<{ room: string; callId: string }>;
  dialled: Array<{ room: string; to: string; from: string; ringingTimeoutSeconds?: number }>;
  closed: string[];
  /** Webhook bodies are accepted when the header equals this value. */
  webhookAuth: string;
  failDial?: boolean;
  /** Tests set this to act as the real phone network. */
  dialsRealPhones: boolean;
}

export function fakeVoiceRooms(): FakeVoiceRooms {
  const fake: FakeVoiceRooms = {
    configured: true,
    dialsRealPhones: false,
    url: "ws://fake-livekit.invalid",
    started: [],
    dialled: [],
    closed: [],
    webhookAuth: "fake-livekit-webhook",
    async startRoom({ room, callId }) {
      fake.started.push({ room, callId });
    },
    async dialOut({ room, to, from, ringingTimeoutSeconds }) {
      if (fake.failDial) throw new Error("dial failed");
      fake.dialled.push({ room, to, from, ringingTimeoutSeconds });
      return { sipCallId: `fake-sip-${randomUUID()}` };
    },
    async browserToken({ room, identity }) {
      return `fake-token:${room}:${identity}`;
    },
    async closeRoom(room) {
      fake.closed.push(room);
    },
    async verifyWebhook(body, auth) {
      if (auth !== fake.webhookAuth) return null;
      const e = JSON.parse(body) as {
        id?: string;
        event: string;
        room?: { name?: string };
        participant?: { identity?: string; kind?: string };
        createdAt?: number;
      };
      return {
        id: e.id ?? randomUUID(),
        event: e.event,
        room: e.room?.name ?? null,
        participantIdentity: e.participant?.identity ?? null,
        participantKind: e.participant?.kind ?? null,
        createdAt: e.createdAt ?? 0,
      };
    },
  };
  return fake;
}

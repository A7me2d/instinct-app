import bigInt from 'big-integer';
import type { VercelResponse } from '@vercel/node';
import { Api, TelegramClient } from 'telegram';
import { LogLevel } from 'telegram/extensions/Logger';
import { StringSession } from 'telegram/sessions';

export interface ChatMessage {
  id: number;
  out: boolean;
  text: string;
  date: number;
  hasMedia: boolean;
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
}

// Kept between invocations while the function stays warm, so we don't reconnect on every poll.
let clientPromise: Promise<TelegramClient> | null = null;

async function connect(): Promise<TelegramClient> {
  const client = new TelegramClient(
    new StringSession(requiredEnv('TG_SESSION')),
    Number(requiredEnv('TG_API_ID')),
    requiredEnv('TG_API_HASH'),
    { connectionRetries: 3 },
  );
  client.setLogLevel(LogLevel.ERROR);
  await client.connect();
  return client;
}

export async function getClient(): Promise<TelegramClient> {
  if (!clientPromise) {
    clientPromise = connect().catch((error: unknown) => {
      clientPromise = null;
      throw error;
    });
  }
  const client = await clientPromise;
  if (!client.connected) {
    await client.connect();
  }
  return client;
}

/** The Instinct bot, addressed by id and access hash so we never have to resolve its username. */
export function instinctPeer(): Api.InputPeerUser {
  return new Api.InputPeerUser({
    userId: bigInt(requiredEnv('TG_BOT_ID')),
    accessHash: bigInt(requiredEnv('TG_BOT_ACCESS_HASH')),
  });
}

export function toChatMessage(message: Api.Message): ChatMessage {
  return {
    id: message.id,
    out: Boolean(message.out),
    text: message.message ?? '',
    date: message.date,
    hasMedia: Boolean(message.media),
  };
}

export function sendTelegramError(res: VercelResponse, error: unknown): void {
  const seconds = (error as { seconds?: number }).seconds;
  if (typeof seconds === 'number') {
    res.status(429).json({ error: 'rate_limited', retryAfter: seconds });
    return;
  }
  console.error(error);
  res.status(502).json({ error: 'telegram_error' });
}

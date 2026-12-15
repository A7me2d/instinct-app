import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

function key(): Buffer {
  const secret = process.env['AUTH_SECRET'];
  if (!secret || secret.length < 32) {
    throw new Error('AUTH_SECRET must be set to at least 32 characters');
  }
  return Buffer.from(hkdfSync('sha256', secret, 'instinct-app', 'cookie-encryption-v1', 32));
}

/** AES-256-GCM. Output is base64url of iv (12) + tag (16) + ciphertext. */
export function seal(payload: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

/** Returns the decrypted payload, or undefined if the value was tampered with or is malformed. */
export function open<T>(value: string): T | undefined {
  try {
    const raw = Buffer.from(value, 'base64url');
    if (raw.length < 29) {
      return undefined;
    }
    const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
    return JSON.parse(plain.toString('utf8')) as T;
  } catch {
    return undefined;
  }
}

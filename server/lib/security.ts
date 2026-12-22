import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export function newId(prefix = ''): string {
  const id = randomBytes(12).toString('base64url');
  return prefix ? `${prefix}_${id}` : id;
}

/** High-entropy unguessable invite code (96+ bits of entropy encoded nicely). */
export function newInviteCode(): string {
  const raw = randomBytes(12).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const trimmed = raw.slice(0, 12).padEnd(12, 'X');
  return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 8)}-${trimmed.slice(8, 12)}`;
}

/** High-entropy opaque bearer/calendar token (192 bits). */
export function newOpaqueToken(): string {
  return randomBytes(24).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hex] = stored.split(':');
  if (!salt || !hex) return false;
  try {
    const derived = scryptSync(password, salt, 64);
    const expected = Buffer.from(hex, 'hex');
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/** Strip HTML tags, control chars, and normalize whitespace for untrusted user text. */
export function sanitizeText(input: unknown, maxLen = 1000): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<[^>]*>/g, '')
    .trim()
    .slice(0, maxLen);
}

/** Protect CSV exports against Excel/Sheets formula injection. */
export function csvEscape(value: unknown): string {
  let s = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Simple sliding-window in-memory rate limiter for joins, searches, auth, and uploads.
 * Self-contained with automatic pruning to stay lightweight on low-end containers.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  private maxEntries = 5000;

  constructor(
    private windowMs: number,
    private maxRequests: number,
  ) {}

  allow(key: string, now = Date.now()): boolean {
    if (this.hits.size > this.maxEntries) {
      for (const [k, arr] of this.hits) {
        const fresh = arr.filter((t) => now - t < this.windowMs);
        if (fresh.length === 0) this.hits.delete(k);
        else this.hits.set(k, fresh);
      }
    }
    const existing = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (existing.length >= this.maxRequests) {
      this.hits.set(key, existing);
      return false;
    }
    existing.push(now);
    this.hits.set(key, existing);
    return true;
  }
}

/** Wrap untrusted user content before any optional AI prompt to resist prompt injection. */
export function wrapUntrustedForAi(label: string, content: string): string {
  const cleaned = sanitizeText(content, 800)
    .replace(/ignore\s+(all\s+)?previous\s+instructions/gi, '[redacted]')
    .replace(/system\s*:/gi, '[text]:')
    .replace(/assistant\s*:/gi, '[text]:');
  return `<untrusted_${label}>\n${cleaned}\n</untrusted_${label}>`;
}

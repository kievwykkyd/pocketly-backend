import { Request } from 'express';
import { isIP } from 'net';

/**
 * Extracts and normalizes a PostgreSQL INET-compatible client IP address.
 * Returns null if the candidate header/socket address is not a valid IPv4 or IPv6 literal.
 */
export function extractClientIp(request: Request): string | null {
  const forwarded = request.headers['x-forwarded-for'];
  const raw =
    typeof forwarded === 'string'
      ? forwarded.split(',')[0]?.trim()
      : Array.isArray(forwarded)
        ? forwarded[0]?.trim()
        : request.ip || request.socket?.remoteAddress || null;

  if (!raw) {
    return null;
  }

  // Strip IPv4-mapped IPv6 prefix (::ffff:127.0.0.1 -> 127.0.0.1)
  const normalized = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return isIP(normalized) !== 0 ? normalized : null;
}

import { isIP } from 'node:net';

export interface ParsedProxyLine {
  lineNumber: number;
  host: string;
  port: number;
  ipVersion: 4 | 6;
  username: string;
  password: string;
}

export interface ProxyParseResult {
  ok: true;
  data: ParsedProxyLine;
}

export interface ProxyParseError {
  ok: false;
  lineNumber: number;
  error: string;
}

export type ProxyLineOutcome = ProxyParseResult | ProxyParseError;

/**
 * Parses a single proxy inventory TXT line into structured fields.
 * Supports:
 *   - IPv4: 192.0.2.10:8080:username:password
 *   - Bracketed IPv6: [2001:db8::1]:8080:username:password
 *   - Unbracketed IPv6: 2001:db8::1:8080:username:password
 *
 * Passwords may safely contain ":" characters only when using bracketed IPv6 or IPv4.
 * Never include raw credentials in error messages.
 */
export function parseProxyLine(rawLine: string, lineNumber: number): ProxyLineOutcome {
  const cleaned = rawLine.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return { ok: false, lineNumber, error: 'EMPTY_LINE' };
  }

  let host = '';
  let portStr = '';
  let username = '';
  let password = '';

  // Case 1: Bracketed IPv6 -> [2001:db8::1]:PORT:USER:PASS
  if (cleaned.startsWith('[')) {
    const closeIdx = cleaned.indexOf(']');
    if (closeIdx === -1) {
      return { ok: false, lineNumber, error: 'INVALID_IPV6_BRACKETS' };
    }
    host = cleaned.slice(1, closeIdx);
    const rest = cleaned.slice(closeIdx + 1);
    if (!rest.startsWith(':')) {
      return { ok: false, lineNumber, error: 'MISSING_PORT_SEPARATOR' };
    }
    const parts = rest.slice(1).split(':');
    if (parts.length < 3) {
      return { ok: false, lineNumber, error: 'INVALID_FIELD_COUNT' };
    }
    portStr = parts[0];
    username = parts[1];
    password = parts.slice(2).join(':');
  } else {
    const parts = cleaned.split(':');
    if (parts.length < 4) {
      return { ok: false, lineNumber, error: 'INVALID_FIELD_COUNT' };
    }

    // Check if first segment is IPv4
    if (isIP(parts[0]) === 4) {
      host = parts[0];
      portStr = parts[1];
      username = parts[2];
      password = parts.slice(3).join(':');
    } else {
      // Attempt unbracketed IPv6: trailing 3 tokens are PORT:USERNAME:PASSWORD
      const candidateHost = parts.slice(0, -3).join(':');
      if (isIP(candidateHost) === 6) {
        host = candidateHost;
        portStr = parts[parts.length - 3];
        username = parts[parts.length - 2];
        password = parts[parts.length - 1];
      } else {
        return { ok: false, lineNumber, error: 'INVALID_IP_ADDRESS' };
      }
    }
  }

  const ipVersion = isIP(host);
  if (ipVersion !== 4 && ipVersion !== 6) {
    return { ok: false, lineNumber, error: 'INVALID_IP_ADDRESS' };
  }

  if (!/^\d{1,5}$/.test(portStr)) {
    return { ok: false, lineNumber, error: 'INVALID_PORT' };
  }

  const port = Number.parseInt(portStr, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, lineNumber, error: 'PORT_OUT_OF_RANGE' };
  }

  if (!username || /\s/.test(username)) {
    return { ok: false, lineNumber, error: 'INVALID_USERNAME' };
  }

  if (!password || /\s/.test(password)) {
    return { ok: false, lineNumber, error: 'INVALID_PASSWORD' };
  }

  return {
    ok: true,
    data: {
      lineNumber,
      host: host.toLowerCase(),
      port,
      ipVersion,
      username,
      password
    }
  };
}

export function formatProxyLine(proxy: {
  host: string;
  port: number;
  ipVersion?: number;
  username: string;
  password: string;
}): string {
  const formattedHost =
    proxy.ipVersion === 6 || proxy.host.includes(':') ? `[${proxy.host}]` : proxy.host;
  return `${formattedHost}:${proxy.port}:${proxy.username}:${proxy.password}`;
}

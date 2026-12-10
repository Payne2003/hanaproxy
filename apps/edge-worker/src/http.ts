import { AuthenticatedContext, EdgeEnv, ExecutionContextLike, HttpError } from './types';

export const SESSION_COOKIE_NAME = 'hp_session';
export const CSRF_COOKIE_NAME = 'hp_csrf';

export interface RouteContext {
  req: Request;
  url: URL;
  env: EdgeEnv;
  ctx: ExecutionContextLike;
  params: Record<string, string>;
  cookies: Record<string, string>;
  auth?: AuthenticatedContext;
  ipAddress: string;
  userAgent: string;
}

export type RouteHandler = (c: RouteContext) => Promise<Response> | Response;

interface CompiledRoute {
  method: string;
  regex: RegExp;
  paramNames: string[];
  handler: RouteHandler;
}

export class EdgeRouter {
  private readonly routes: CompiledRoute[] = [];

  on(method: string, pattern: string, handler: RouteHandler): void {
    const paramNames: string[] = [];
    const regexSource = pattern
      .replace(/\/+$/, '')
      .replace(/:([a-zA-Z0-9_]+)/g, (_m, name: string) => {
        paramNames.push(name);
        return '([^/]+)';
      });
    const regex = new RegExp(`^${regexSource || '/'}$`);
    this.routes.push({
      method: method.toUpperCase(),
      regex,
      paramNames,
      handler
    });
  }

  get(pattern: string, handler: RouteHandler): void {
    this.on('GET', pattern, handler);
  }
  post(pattern: string, handler: RouteHandler): void {
    this.on('POST', pattern, handler);
  }
  put(pattern: string, handler: RouteHandler): void {
    this.on('PUT', pattern, handler);
  }
  patch(pattern: string, handler: RouteHandler): void {
    this.on('PATCH', pattern, handler);
  }
  delete(pattern: string, handler: RouteHandler): void {
    this.on('DELETE', pattern, handler);
  }

  match(method: string, pathname: string): { handler: RouteHandler; params: Record<string, string> } | null {
    const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
    const upperMethod = method.toUpperCase();
    for (const r of this.routes) {
      if (r.method !== upperMethod) continue;
      const m = r.regex.exec(normalizedPath);
      if (!m) continue;
      const params: Record<string, string> = {};
      for (let i = 0; i < r.paramNames.length; i++) {
        params[r.paramNames[i]] = decodeURIComponent(m[i + 1] ?? '');
      }
      return { handler: r.handler, params };
    }
    return null;
  }
}

export function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function serializeCookie(
  name: string,
  value: string,
  opts: {
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'Lax' | 'Strict' | 'None';
    path?: string;
    expires?: Date;
    maxAge?: number;
  } = {}
): string {
  const segments = [`${name}=${encodeURIComponent(value)}`];
  segments.push(`Path=${opts.path || '/'}`);
  if (opts.expires) {
    segments.push(`Expires=${opts.expires.toUTCString()}`);
  }
  if (opts.maxAge !== undefined) {
    segments.push(`Max-Age=${opts.maxAge}`);
  }
  if (opts.httpOnly) {
    segments.push('HttpOnly');
  }
  if (opts.secure) {
    segments.push('Secure');
  }
  segments.push(`SameSite=${opts.sameSite || 'Lax'}`);
  return segments.join('; ');
}

export function applySecurityHeaders(headers: Headers, defaultNoStore = true): void {
  if (defaultNoStore && !headers.has('Cache-Control')) {
    headers.set('Cache-Control', 'no-store, private');
  }
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
  setCookies?: string[]
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    ...(extraHeaders ?? {})
  });
  applySecurityHeaders(headers, !extraHeaders?.['Cache-Control']);
  if (setCookies) {
    for (const cookie of setCookies) {
      headers.append('Set-Cookie', cookie);
    }
  }
  return new Response(JSON.stringify(data), { status, headers });
}

export function redirectResponse(location: string, setCookies?: string[]): Response {
  const headers = new Headers({ Location: location });
  applySecurityHeaders(headers, true);
  if (setCookies) {
    for (const cookie of setCookies) {
      headers.append('Set-Cookie', cookie);
    }
  }
  return new Response(null, { status: 302, headers });
}

export async function readJsonBody<T = unknown>(req: Request): Promise<T> {
  const text = await req.text();
  if (!text.trim()) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, 'INVALID_JSON_BODY');
  }
}

export function isMultipartRequest(req: Request): boolean {
  const ct = req.headers.get('content-type') || '';
  return ct.toLowerCase().includes('multipart/form-data');
}

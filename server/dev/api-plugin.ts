import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { createServer, loadEnv, type Plugin, type ViteDevServer } from 'vite';

/**
 * Runs Interlock's Vercel functions (the files in api/) on the local dev and
 * preview servers, so localhost behaves like the deployed app: the same
 * handlers, reading the same server-only variables, answering the same JSON.
 *
 * - Server variables (.env, .env.local) go into this Node process only, never to
 *   the browser: Vite only ever exposes VITE_ ones to the app.
 * - Without the Supabase settings (local mode, the browser tests) nothing is
 *   loaded and every API route says it's off, so simulated runs can't reach a
 *   real service.
 * - Source folders, env files and git are never served, and only localhost hosts
 *   are answered.
 */
export const API_ROUTES: Record<string, string> = {
  '/api/imagine': '/api/imagine.ts',
  '/api/cron/daily-art': '/api/cron/daily-art.ts',
};
/** Folders and files the browser never needs. */
const PRIVATE_DIRS = ['server', 'api', 'scripts', 'supabase', 'docs', 'e2e', 'live', 'daily-preview', 'test-results', 'playwright-report', 'dist'];
// Any dotfile or dot-folder (.env*, .git, .live-test-accounts.json, .vercel …), except
// Vite's own pre-bundled dependencies under node_modules/.vite.
const PRIVATE_PATH = new RegExp(`^/(${PRIVATE_DIRS.join('|')})(/|$)|(^|/)\\.(?!vite/)|\\.(pem|key|crt)$|(^|/)(package-lock\\.json|tsconfig[^/]*\\.json)$`, 'i');
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const MAX_BODY = 64 * 1024;

type Loader = (file: string) => Promise<Record<string, unknown>>;

/** True when the app talks to Supabase (not local mode). */
export function isLive(env: Record<string, string | undefined>): boolean {
  return !!env.VITE_SUPABASE_URL && !!env.VITE_SUPABASE_ANON_KEY;
}

/** Whether a request path must not be served. Exported for tests. */
export function isPrivatePath(urlPath: string, root: string): boolean {
  let p: string;
  try { p = decodeURIComponent(urlPath); } catch { return true; }
  if (p.includes('\0')) return true;
  if (p.startsWith('/@fs/')) {
    const abs = path.resolve(p.slice('/@fs'.length));
    if (!abs.startsWith(root + path.sep)) return false; // Vite's own fs.allow decides outside the project
    p = '/' + path.relative(root, abs).split(path.sep).join('/');
  }
  return PRIVATE_PATH.test(path.posix.normalize(p));
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0, over = false;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) { over = true; return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function middleware(root: string, live: boolean, load: Loader) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    // DNS rebinding: answer only requests addressed to this computer.
    if (!LOCAL_HOST.test(req.headers.host ?? '')) { res.statusCode = 403; res.end('Forbidden'); return; }
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
    const route = API_ROUTES[url.pathname];
    if (!route) {
      if (isPrivatePath(url.pathname, root)) { res.statusCode = 404; res.end('Not found'); return; }
      return next();
    }
    if (!live) {
      // Local mode: the simulated app never calls these, and they never reach a real service.
      if (route.endsWith('imagine.ts')) return req.method === 'GET'
        ? sendJson(res, 200, { state: 'off' })
        : sendJson(res, 503, { state: 'error', code: 'unavailable', used: false, allowance: null });
      return sendJson(res, 503, { error: 'not_configured' });
    }
    try {
      const mod = await load(route);
      const fn = mod[req.method ?? 'GET'];
      if (typeof fn !== 'function') return sendJson(res, 405, { error: 'method_not_allowed' });
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
      if (body === null) return sendJson(res, 413, { state: 'invalid', problem: 'too_large', allowance: null });
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v); else if (Array.isArray(v)) headers.set(k, v.join(', '));
      // As on Vercel: the caller's address, for rate limits (hashed, never kept).
      headers.set('x-forwarded-for', req.socket.remoteAddress ?? '127.0.0.1');
      const request = new Request(url, { method: req.method, headers, body: body && body.length ? new Uint8Array(body) : undefined });
      const response = await (fn as (r: Request) => Promise<Response>)(request);
      const out: Record<string, string> = {};
      response.headers.forEach((v, k) => { out[k] = v; });
      res.writeHead(response.status, out);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      // Never the details to the browser; a short note in this terminal.
      console.error(`[api] ${url.pathname} failed: ${String((e as Error)?.message ?? e).slice(0, 160)}`);
      if (!res.headersSent) sendJson(res, 500, { error: 'server_error' });
      else res.end();
    }
  };
}

/** Loads .env and .env.local's server variables into this process (not the app). */
function serverEnv(mode: string, root: string): boolean {
  const env = loadEnv(mode, root, '');
  const live = isLive(env);
  if (live) {
    for (const [k, v] of Object.entries(env)) {
      if (!k.startsWith('VITE_') && process.env[k] === undefined) process.env[k] = v;
    }
    if (!process.env.SUPABASE_URL && env.VITE_SUPABASE_URL) process.env.SUPABASE_URL = env.VITE_SUPABASE_URL;
  }
  return live;
}

export function apiPlugin(): Plugin {
  let ssr: ViteDevServer | null = null;
  return {
    name: 'interlock-api',
    configureServer(server) {
      if (process.env.VITEST) return; // tests never load server variables
      const root = server.config.root;
      const live = serverEnv(server.config.mode, root);
      server.middlewares.use(middleware(root, live, (f) => server.ssrLoadModule(f)));
      if (live) server.config.logger.info(`  ➜  API:     /api/imagine, /api/cron/daily-art (server-side, Imagine ${process.env.IMAGINE_ENABLED === 'true' ? 'on' : 'off'})`);
    },
    configurePreviewServer(server) {
      // The built app with the same handlers, compiled on demand by a private Vite instance.
      const root = server.config.root;
      const live = serverEnv(server.config.mode, root);
      const load: Loader = async (f) => {
        ssr ??= await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
        return ssr.ssrLoadModule(f);
      };
      server.middlewares.use(middleware(root, live, load));
    },
  };
}

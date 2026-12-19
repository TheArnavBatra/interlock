import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * On Vercel each file in api/ runs as a plain Node ES module, so every relative
 * import it reaches must name its file exactly ('./env.js', not './env'). Vite and
 * Vitest fill the gap locally, which is how the first deploy crashed with
 * ERR_MODULE_NOT_FOUND. This walks every file the endpoints load.
 */
const root = normalize(join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
const IMPORT = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;

function endpoints(dir = join(root, 'api')): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? endpoints(p) : p.endsWith('.ts') ? [p] : [];
  });
}

function walk() {
  const seen = new Set<string>();
  const problems: string[] = [];
  const todo = endpoints();
  while (todo.length) {
    const file = todo.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const where = `${relative(root, file)}: '${spec}'`;
      if (!spec.endsWith('.js')) { problems.push(where); continue; }
      const target = normalize(join(dirname(file), spec.replace(/\.js$/, '.ts')));
      if (existsSync(target)) todo.push(target);
      else problems.push(`${where} (no such file)`);
    }
  }
  return { seen: [...seen].map((f) => relative(root, f)), problems };
}

describe('the API runs as plain Node modules on Vercel', () => {
  it('every relative import reachable from api/ names an existing .js file', () => {
    const { seen, problems } = walk();
    expect(seen).toEqual(expect.arrayContaining(['api/imagine.ts', 'api/cron/daily-art.ts', 'server/imagine/run.ts', 'src/lib/imagine.ts']));
    expect(problems).toEqual([]);
  });
});

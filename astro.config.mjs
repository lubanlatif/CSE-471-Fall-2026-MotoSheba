import { defineConfig } from 'astro/config';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

function loadDotEnv() {
  for (const envFile of ['.env', '.env.local']) {
    const envPath = path.resolve(process.cwd(), envFile);
    if (!fs.existsSync(envPath)) continue;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  }
}

function resolveApiRoute(apiRoot, segments, params = {}) {
  if (segments.length === 0) {
    const idx = path.join(apiRoot, 'index.js');
    return fs.existsSync(idx) ? { filePath: idx, params } : null;
  }
  const [head, ...rest] = segments;

  // 1. Exact file match when at last segment
  if (rest.length === 0) {
    const exactFile = path.join(apiRoot, `${head}.js`);
    if (fs.existsSync(exactFile)) return { filePath: exactFile, params };
  }

  // 2. Exact directory match
  const exactDir = path.join(apiRoot, head);
  if (fs.existsSync(exactDir) && fs.statSync(exactDir).isDirectory()) {
    const found = resolveApiRoute(exactDir, rest, params);
    if (found) return found;
  }

  // 3. Dynamic [param] file or directory match
  if (fs.existsSync(apiRoot)) {
    for (const entry of fs.readdirSync(apiRoot, { withFileTypes: true })) {
      const m = entry.name.match(/^\[([^\]]+)\](\.js)?$/);
      if (!m) continue;
      const paramName = m[1];
      if (entry.isFile() && entry.name.endsWith('.js') && rest.length === 0) {
        return { filePath: path.join(apiRoot, entry.name), params: { ...params, [paramName]: head } };
      }
      if (entry.isDirectory()) {
        const found = resolveApiRoute(path.join(apiRoot, entry.name), rest, { ...params, [paramName]: head });
        if (found) return found;
      }
    }
  }
  return null;
}

function vercelApiDevPlugin() {
  return {
    name: 'motosheba-vercel-api-dev',
    configureServer(server) {
      loadDotEnv();
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith('/api/')) return next();
        try {
          const parsed = new URL(req.url, 'http://localhost');
          const segments = parsed.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
          const query = Object.fromEntries(parsed.searchParams.entries());
          const apiRoot = path.resolve(process.cwd(), 'api');
          const match = resolveApiRoute(apiRoot, segments);

          if (!match) {
            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'API route not found' }));
            return;
          }

          req.query = { ...query, ...match.params };
          res.status = (code) => {
            res.statusCode = code;
            return res;
          };
          res.json = (data) => {
            if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify(data));
            return res;
          };
          res.send = (data) => {
            if (typeof data === 'object' && !Buffer.isBuffer(data)) return res.json(data);
            res.end(data);
            return res;
          };

          delete require.cache[require.resolve(match.filePath)];
          const handler = require(match.filePath);
          await handler(req, res);
        } catch (err) {
          console.error('[api-dev]', err);
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
          }
          res.end(JSON.stringify({ error: err.message || 'Internal Server Error' }));
        }
      });
    },
  };
}

export default defineConfig({
  site: 'https://www.motosheba.com',
  output: 'static',
  trailingSlash: 'never',
  vite: {
    plugins: [vercelApiDevPlugin()],
  },
});

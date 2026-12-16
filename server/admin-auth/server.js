// Sign-in service for the admin at admin.simsarulhaq.com. nginx proxies POST /api/admin/login here.
// It checks the admin email and password, and only then hands the browser the GitHub token the
// content manager needs to save changes. The token is a fine-grained one limited to the site's repository.
// Signed-in admins can also read and delete contact-form messages: GET / DELETE /api/admin/messages.
import http from 'node:http';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const {
  PORT = '3002', HOST = '127.0.0.1', ORIGIN = 'https://admin.simsarulhaq.com',
  ADMIN_EMAIL, ADMIN_PASSWORD_HASH, GITHUB_TOKEN, LOCAL_MODE,
} = process.env;
const local = LOCAL_MODE === '1';
if (!ADMIN_EMAIL || !ADMIN_PASSWORD_HASH) { console.error('Missing ADMIN_EMAIL / ADMIN_PASSWORD_HASH'); process.exit(1); }
if (!local && !GITHUB_TOKEN) { console.error('Missing GITHUB_TOKEN (or set LOCAL_MODE=1 on a development computer)'); process.exit(1); }

const [saltHex, hashHex] = ADMIN_PASSWORD_HASH.split(':');
const stored = Buffer.from(hashHex ?? '', 'hex');
if (!saltHex || stored.length !== 64) { console.error('ADMIN_PASSWORD_HASH is not valid. Create it with: node set-password.mjs'); process.exit(1); }

const sha = (s) => crypto.createHash('sha256').update(s).digest();
async function check(email, password) {
  // Always do the slow password check, so a wrong email takes as long as a wrong password.
  const derived = await scrypt(password, Buffer.from(saltHex, 'hex'), 64);
  const passOk = crypto.timingSafeEqual(derived, stored);
  const emailOk = crypto.timingSafeEqual(sha(email.trim().toLowerCase()), sha(ADMIN_EMAIL.trim().toLowerCase()));
  return passOk && emailOk;
}

// At most 5 wrong attempts per address in 15 minutes.
const WINDOW = 15 * 60 * 1000, LIMIT = 5;
const failures = new Map();
const recent = (ip) => (failures.get(ip) ?? []).filter((t) => Date.now() - t < WINDOW);
setInterval(() => { for (const ip of failures.keys()) { const r = recent(ip); r.length ? failures.set(ip, r) : failures.delete(ip); } }, 60_000).unref();

// Contact-form messages, written by the contact service (server/contact) into the same folder.
const DIR = process.env.STATE_DIRECTORY || fileURLToPath(new URL('../.data', import.meta.url));
const FILE = `${DIR}/messages.jsonl`;
const readMessages = async () => {
  const text = await fs.readFile(FILE, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; });
  return text.split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
};
// The browser proves it is signed in by sending back the token it got at sign-in.
const signedIn = (req) => {
  const given = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
  return Boolean(given) && crypto.timingSafeEqual(sha(given), sha(local ? 'local' : GITHUB_TOKEN));
};

const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && origin !== ORIGIN && !(local && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) return send(res, 403, { error: 'Not allowed' });

  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/admin/messages' && (req.method === 'GET' || req.method === 'DELETE')) {
    if (!signedIn(req)) return send(res, 401, { error: 'Please sign in again.' });
    try {
      const all = await readMessages();
      if (req.method === 'GET') return send(res, 200, { messages: all.reverse() });
      const id = url.searchParams.get('id');
      const keep = all.filter((m) => m.id !== id);
      if (keep.length === all.length) return send(res, 404, { error: 'That message is already gone.' });
      await fs.writeFile(FILE, keep.map((m) => JSON.stringify(m) + '\n').join(''), { mode: 0o600 });
      return send(res, 200, { ok: true });
    } catch (e) {
      console.error('Messages error:', e.code ?? e.message);
      return send(res, 500, { error: 'Could not load the messages.' });
    }
  }
  if (req.method !== 'POST' || url.pathname !== '/api/admin/login') return send(res, 404, { error: 'Not found' });

  const ip = req.headers['x-real-ip'] ?? req.socket.remoteAddress ?? 'unknown';
  if (recent(ip).length >= LIMIT) return send(res, 429, { error: 'Too many attempts. Please wait 15 minutes and try again.' });

  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 2048) return send(res, 413, { error: 'Request too large' }); }
  let email, password;
  try { ({ email, password } = JSON.parse(raw)); } catch { return send(res, 400, { error: 'Bad request' }); }
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) return send(res, 400, { error: 'Enter your email and password.' });

  try {
    if (!(await check(email, password))) {
      failures.set(ip, [...recent(ip), Date.now()]);
      return send(res, 401, { error: 'Wrong email or password.' });
    }
    failures.delete(ip);
    return send(res, 200, local ? { backend: 'proxy', token: 'local' } : { backend: 'github', token: GITHUB_TOKEN });
  } catch (e) {
    console.error('Login error:', e.message);
    return send(res, 500, { error: 'Sign-in failed. Please try again.' });
  }
}).listen(Number(PORT), HOST, () => console.log(`admin-auth listening on ${HOST}:${PORT}${local ? ' (local mode)' : ''}`));

// POST /api/contact -> saves the message for the admin's Messages page (admin.simsarulhaq.com).
// Optional extras: a row in a Google Sheet (SHEET_WEBHOOK_URL + SHEET_SECRET) and/or an email (SMTP_*).
// Messages are kept in one private file on the server; message bodies are never written to the logs.
import http from 'node:http';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const {
  PORT = '3001', HOST = '127.0.0.1',
  SMTP_HOST, SMTP_PORT = '587', SMTP_SECURE = 'false', SMTP_USER, SMTP_PASS,
  CONTACT_TO, CONTACT_FROM,
  SHEET_WEBHOOK_URL, SHEET_SECRET = '',
} = process.env;

const useMail = Boolean(SMTP_HOST && SMTP_USER && SMTP_PASS && CONTACT_TO);
const useSheet = Boolean(SHEET_WEBHOOK_URL);

// On the server systemd provides STATE_DIRECTORY (/var/lib/site-messages); on a development computer it is server/.data.
const DIR = process.env.STATE_DIRECTORY || fileURLToPath(new URL('../.data', import.meta.url));
const FILE = `${DIR}/messages.jsonl`;
await fs.mkdir(DIR, { recursive: true });
const store = (row) => fs.appendFile(FILE, JSON.stringify({ id: crypto.randomUUID(), date: new Date().toISOString(), ...row }) + '\n', { mode: 0o600 });

let transport = null;
if (useMail) {
  const { default: nodemailer } = await import('nodemailer');
  transport = nodemailer.createTransport({
    host: SMTP_HOST, port: Number(SMTP_PORT), secure: SMTP_SECURE === 'true',
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
}

// Adds one row to the Google Sheet through its Apps Script web app.
const toSheet = async (row) => {
  const r = await fetch(SHEET_WEBHOOK_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: SHEET_SECRET, ...row }), signal: AbortSignal.timeout(15_000),
  });
  const out = await r.json().catch(() => null);
  if (!r.ok || !out?.ok) throw new Error(`sheet answered ${r.status}`);
};

// Defence in depth behind nginx's limit_req: 5 messages per IP per 10 minutes.
const hits = new Map();
const limited = (ip) => {
  const now = Date.now(), win = 10 * 60 * 1000;
  const list = (hits.get(ip) ?? []).filter((t) => now - t < win);
  list.push(now); hits.set(ip, list);
  return list.length > 5;
};
setInterval(() => { const cut = Date.now() - 10 * 60 * 1000; for (const [k, v] of hits) if (!v.some((t) => t > cut)) hits.delete(k); }, 60_000).unref();

const clean = (s, max) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
const emailOk = (s) => /^[^@\s]{1,64}@[^@\s]{1,255}\.[^@\s]{2,}$/.test(s);

const send = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

const server = http.createServer(async (req, res) => {
  if (req.url !== '/api/contact') return send(res, 404, { error: 'Not found' });
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });

  const ip = String(req.headers['x-real-ip'] ?? req.socket.remoteAddress);
  if (limited(ip)) return send(res, 429, { error: 'Too many messages. Please try again later.' });

  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 20_000) return send(res, 413, { error: 'Message too large.' });
  }
  let body;
  try { body = JSON.parse(raw); } catch { return send(res, 400, { error: 'Invalid request.' }); }

  if (body.website) return send(res, 400, { error: 'Rejected.' }); // honeypot

  const name = clean(body.name, 120);
  const email = clean(body.email, 320);
  const company = clean(body.company, 160);
  const message = String(body.message ?? '').trim().slice(0, 5000);
  if (!name || !emailOk(email) || message.length < 2) return send(res, 400, { error: 'Please complete all required fields.' });

  // The message counts as delivered when at least one destination took it.
  const jobs = [store({ name, email, company, message }).catch((err) => { console.error('Store error:', err.code ?? err.message); throw err; })];
  if (useSheet) jobs.push(toSheet({ name, email, company, message }).catch((err) => { console.error('Sheet error:', err.message); throw err; }));
  if (useMail) jobs.push(transport.sendMail({
    from: CONTACT_FROM || SMTP_USER,
    to: CONTACT_TO,
    replyTo: `"${name.replace(/"/g, '')}" <${email}>`,
    subject: `New message from ${name}${company ? ` (${company})` : ''}`,
    text: `Name: ${name}\nEmail: ${email}\nCompany: ${company || '-'}\n\n${message}\n`,
  }).catch((err) => { console.error('SMTP error:', err.code ?? err.message); throw err; })); // never log the message body
  const done = await Promise.allSettled(jobs);
  if (done.some((d) => d.status === 'fulfilled')) return send(res, 200, { ok: true });
  return send(res, 502, { error: 'Could not send the message.' });
});

server.listen(Number(PORT), HOST, () => console.log(`contact-api listening on ${HOST}:${PORT}`));

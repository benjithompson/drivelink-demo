// Test fakes: in-memory users repo, refresh store and publisher, and a small fake CRM HTTP server.
import http from 'node:http';
import { DuplicateEmailError, DuplicateUserIdError } from '../src/users-repo.js';
import { newRefreshToken } from '../src/refresh-store.js';

export function fakeUsersRepo() {
  const rows = new Map();
  return {
    rows,
    async insert(u) {
      if ([...rows.values()].some((r) => r.email === u.email)) throw new DuplicateEmailError(u.email);
      if (rows.has(u.userId)) throw new DuplicateUserIdError(u.userId);
      const row = { ...u, crmContactId: null, createdAt: new Date().toISOString() };
      rows.set(u.userId, row);
      return { ...row };
    },
    async setCrmContactId(userId, id) { rows.get(userId).crmContactId = id; },
    async findById(userId) { return rows.has(userId) ? { ...rows.get(userId) } : null; },
    async findByEmail(email) { return [...rows.values()].find((r) => r.email === email.toLowerCase()) ?? null; },
    async search({ email, q, limit }) {
      const all = [...rows.values()];
      if (email) return all.filter((r) => r.email === email.toLowerCase());
      if (q) return all.filter((r) => `${r.name} ${r.email}`.toLowerCase().includes(q.toLowerCase())).slice(0, limit);
      return all.slice(0, limit);
    },
    async deleteById(userId) { return rows.delete(userId) ? 1 : 0; },
    async findByPack(packId) { return [...rows.values()].filter((r) => r.dataPackId === packId); },
    async countByPack(packId) { return [...rows.values()].filter((r) => r.dataPackId === packId).length; },
    async ping() {},
  };
}

export function fakeRefreshStore() {
  const tokens = new Map();
  return {
    tokens,
    async issue(userId) { const t = newRefreshToken(); tokens.set(t, userId); return t; },
    async consume(t) { const u = tokens.get(t) ?? null; tokens.delete(t); return u; },
    async revokeUser(userId) {
      let n = 0;
      for (const [t, u] of tokens) if (u === userId) { tokens.delete(t); n += 1; }
      return n;
    },
    async ping() {},
  };
}

export function fakePublisher() {
  const sent = [];
  return {
    sent,
    fail: false,
    async publish(topic, key, value) {
      if (this.fail) throw new Error('bus down');
      sent.push({ topic, key, value });
    },
    async ping() {},
  };
}

export const silentLogger = { info() {}, warn() {}, error() {} };

// Fake CRM (ARCHITECTURE.md section 7.2). Scenario `crm-unavailable` -> 503.
export async function startFakeCrm({ port = 0 } = {}) {
  const contacts = new Map();
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      const send = (status, obj) => {
        res.writeHead(status, obj ? { 'Content-Type': 'application/json' } : {});
        res.end(obj ? JSON.stringify(obj) : undefined);
      };
      if (req.headers['x-scenario'] === 'crm-unavailable') return send(503, { code: 'CRM_UNAVAILABLE' });
      const m = /^\/crm\/v2\/contacts(?:\/([^/]+))?$/.exec(req.url);
      if (!m) return send(404, { code: 'NOT_FOUND' });
      if (req.method === 'POST' && !m[1]) {
        const contact = { id: `C-${body.externalId}`, ...body, lifetimeValueUsd: 0, createdAt: new Date().toISOString() };
        contacts.set(contact.id, contact);
        return send(201, contact);
      }
      const id = decodeURIComponent(m[1] ?? '');
      if (req.method === 'GET' && contacts.has(id)) return send(200, contacts.get(id));
      if (req.method === 'DELETE' && contacts.has(id)) { contacts.delete(id); return send(204); }
      return send(404, { code: 'NOT_FOUND' });
    });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const { port: actual } = server.address();
  return {
    url: `http://127.0.0.1:${actual}`,
    contacts,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// In-test fake of the identity-service customer lookup. It sends `pin` only when X-Caller is vehicle-service.
import { createServer } from 'node:http';

export function createFakeIdentity(customers = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method, path: req.url, headers: req.headers });
    const m = /^\/internal\/customers\/([^/?]+)$/.exec(req.url);
    const send = (status, json) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    if (req.method !== 'GET' || !m) return send(404, { code: 'NOT_FOUND' });
    const userId = decodeURIComponent(m[1]);
    const c = customers[userId];
    if (!c) return send(404, { code: 'NOT_FOUND' });
    const body = { userId, email: c.email ?? `${userId}@drivelink.test`, name: c.name ?? 'Test Customer', role: 'CUSTOMER' };
    if (req.headers['x-caller'] === 'vehicle-service') body.pin = c.pin;
    return send(200, body);
  });
  return {
    server,
    customers,
    requests,
    async listen(port = 0) {
      await new Promise((r) => server.listen(port, '127.0.0.1', r));
      return `http://127.0.0.1:${server.address().port}`;
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    },
  };
}

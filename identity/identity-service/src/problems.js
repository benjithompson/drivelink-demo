// RFC 9457 problem bodies in the shape of the public contract (Problem schema).
const CATALOG = {
  INVALID_REQUEST: { status: 400, slug: 'invalid-request', title: 'Invalid request' },
  INVALID_CREDENTIALS: { status: 401, slug: 'invalid-credentials', title: 'Sign-in failed' },
  TOKEN_EXPIRED: { status: 401, slug: 'token-expired', title: 'Session expired' },
  FORBIDDEN: { status: 403, slug: 'forbidden', title: 'Forbidden' },
  NOT_FOUND: { status: 404, slug: 'not-found', title: 'Not found' },
  CONFLICT: { status: 409, slug: 'conflict', title: 'Conflict' },
  UPSTREAM_UNAVAILABLE: { status: 502, slug: 'upstream-unavailable', title: 'Upstream system failed' },
  INTERNAL: { status: 500, slug: 'internal', title: 'Something went wrong' },
};

export class ProblemError extends Error {
  constructor(code, detail, { status } = {}) {
    super(detail);
    const entry = CATALOG[code] ?? CATALOG.INTERNAL;
    this.code = CATALOG[code] ? code : 'INTERNAL';
    this.status = status ?? entry.status;
    this.detail = detail;
  }
}

export function problemBody(code, detail, correlationId, status) {
  const entry = CATALOG[code] ?? CATALOG.INTERNAL;
  return {
    type: `https://drivelink.test/problems/${entry.slug}`,
    title: entry.title,
    status: status ?? entry.status,
    code: CATALOG[code] ? code : 'INTERNAL',
    detail,
    correlationId,
  };
}

export function sendProblem(reply, code, detail, status) {
  const body = problemBody(code, detail, reply.request.correlationId, status);
  return reply.code(body.status).type('application/problem+json').send(JSON.stringify(body));
}

const TYPES = {
  400: ['invalid-request', 'Invalid request'],
  401: ['token-expired', 'Session expired'],
  403: ['forbidden', 'Forbidden'],
  404: ['not-found', 'Not found'],
  409: ['conflict', 'Conflict'],
  502: ['bad-gateway', 'A downstream service failed'],
  504: ['timeout', 'A downstream service did not answer in time'],
  500: ['internal', 'Something went wrong'],
};

/** An error that the error handler sends as an RFC 9457 problem (ARCHITECTURE.md section 2). */
export class Problem extends Error {
  constructor(status, code, detail, { title, type } = {}) {
    super(detail || code);
    this.status = status;
    this.code = code;
    this.detail = detail;
    const [slug, defaultTitle] = TYPES[status] || TYPES[500];
    this.title = title || defaultTitle;
    this.type = type || `https://drivelink.test/problems/${slug}`;
  }

  body(correlationId) {
    return { type: this.type, title: this.title, status: this.status, code: this.code, detail: this.detail, correlationId };
  }
}

export const unauthorized = (detail = 'Sign in again.') => new Problem(401, 'TOKEN_EXPIRED', detail);
export const invalid = (detail) => new Problem(400, 'INVALID_REQUEST', detail);
export const notFound = (detail) => new Problem(404, 'NOT_FOUND', detail);

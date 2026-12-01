// RFC 9457 problem details in the shape of the public contract (`Problem`).

export class ProblemError extends Error {
  constructor(status, code, title, detail, slug) {
    super(detail ?? title);
    this.status = status;
    this.code = code;
    this.title = title;
    this.detail = detail;
    this.slug = slug ?? code.toLowerCase().replace(/_/g, '-');
  }
}

/** An upstream (TSP) or peer service (identity) did not give a usable answer. */
export class UpstreamError extends Error {
  constructor(target, detail, { status } = {}) {
    super(detail);
    this.target = target;
    this.upstreamStatus = status;
  }
}

export const problems = {
  tokenExpired: (detail = 'The access token is missing, not valid or expired.') =>
    new ProblemError(401, 'TOKEN_EXPIRED', 'Session expired', detail, 'token-expired'),
  vehicleNotFound: () =>
    new ProblemError(404, 'NOT_FOUND', 'Vehicle not found', 'No vehicle with this VIN on the account.', 'not-found'),
  commandNotFound: () =>
    new ProblemError(404, 'NOT_FOUND', 'Not found', 'No command with this id on the account.', 'not-found'),
  notFound: (detail = 'The resource does not exist.') => new ProblemError(404, 'NOT_FOUND', 'Not found', detail, 'not-found'),
  invalidRequest: (detail) => new ProblemError(400, 'INVALID_REQUEST', 'Invalid request', detail, 'invalid-request'),
  invalidPin: () => new ProblemError(403, 'INVALID_PIN', 'Incorrect PIN', 'The PIN is not correct. Try again.', 'invalid-pin'),
  vehicleOffline: () =>
    new ProblemError(
      409,
      'VEHICLE_OFFLINE',
      'Vehicle is offline',
      'The vehicle has no network connection. Try again when it is in coverage.',
      'vehicle-offline',
    ),
  alreadyEnrolled: (vin) =>
    new ProblemError(409, 'ALREADY_ENROLLED', 'Vehicle already enrolled', `The VIN ${vin} is already enrolled.`, 'already-enrolled'),
  forbidden: (detail) => new ProblemError(403, 'FORBIDDEN', 'Forbidden', detail, 'forbidden'),
  internal: (detail = 'The service could not complete the request.', status = 500) =>
    new ProblemError(status, 'INTERNAL', 'Something went wrong', detail, 'internal'),
};

export function problemBody(err, correlationId) {
  const body = {
    type: `https://drivelink.test/problems/${err.slug}`,
    title: err.title,
    status: err.status,
    code: err.code,
  };
  if (err.detail) body.detail = err.detail;
  body.correlationId = correlationId;
  return body;
}

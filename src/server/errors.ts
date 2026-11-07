/** Domain errors are values with a stable code; route handlers map them to RFC 9457 problem+json. */
export type ErrorCode =
  | 'BAD_REQUEST' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'UNPROCESSABLE' | 'QUOTA_EXCEEDED'
  | 'RATE_LIMITED' | 'EMAIL_UNVERIFIED' | 'REAUTH_REQUIRED' | 'INTERNAL' | 'UNAVAILABLE'
  | 'NO_SNAPSHOT' | 'UNKNOWN_METRIC' | 'LIMIT_CONFLICT' | 'COMPUTE_TIMEOUT' | 'INVALID_CLASSIFICATION' | 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA'

const STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, UNPROCESSABLE: 422, QUOTA_EXCEEDED: 402,
  RATE_LIMITED: 429, EMAIL_UNVERIFIED: 403, REAUTH_REQUIRED: 401, INTERNAL: 500, UNAVAILABLE: 503,
  NO_SNAPSHOT: 409, UNKNOWN_METRIC: 400, LIMIT_CONFLICT: 409, COMPUTE_TIMEOUT: 504, INVALID_CLASSIFICATION: 422, PAYLOAD_TOO_LARGE: 413, UNSUPPORTED_MEDIA: 415,
}

export class AppError extends Error {
  readonly status: number
  constructor(readonly code: ErrorCode, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message)
    this.status = STATUS[code]
  }
}

export const isAppError = (e: unknown): e is AppError => e instanceof AppError

export function problem(e: unknown, requestId: string): { status: number; body: Record<string, unknown> } {
  if (isAppError(e)) {
    return {
      status: e.status,
      body: { type: `https://sentinel.example/problems/${e.code.toLowerCase().replace(/_/g, '-')}`, title: e.code, status: e.status, detail: e.message, request_id: requestId, ...e.extra },
    }
  }
  return { status: 500, body: { type: 'https://sentinel.example/problems/internal', title: 'INTERNAL', status: 500, detail: 'Something went wrong on our side.', request_id: requestId } }
}

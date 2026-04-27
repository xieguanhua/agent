export enum ErrorCode {
  RATE_LIMITED = 'RATE_LIMITED',
  UPSTREAM_TIMEOUT = 'UPSTREAM_TIMEOUT',
  KEY_UNAVAILABLE = 'KEY_UNAVAILABLE',
  INVALID_REQUEST = 'INVALID_REQUEST',
  INTERNAL_ERROR = 'INTERNAL_ERROR',
  UNAUTHORIZED_KEY = 'UNAUTHORIZED_KEY',
}

export interface ErrorResponseBody {
  error: {
    code: ErrorCode;
    message: string;
    requestId?: string;
  };
}

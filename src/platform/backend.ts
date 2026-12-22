import type { ErrorCode, EventName, Events, OpArgs, OpName, OpResult } from './types';

export class BackendError extends Error {
  readonly code: ErrorCode;
  readonly detail?: string;
  constructor(code: ErrorCode, message: string, detail?: string) {
    super(message);
    this.name = 'BackendError';
    this.code = code;
    this.detail = detail;
  }
}

/** Normalizes anything a transport rejects with into a BackendError. */
export function toBackendError(raw: unknown): BackendError {
  if (raw instanceof BackendError) return raw;
  if (typeof raw === 'object' && raw !== null && 'code' in raw && 'message' in raw) {
    const r = raw as { code: ErrorCode; message: unknown; detail?: unknown };
    return new BackendError(r.code, String(r.message), r.detail == null ? undefined : String(r.detail));
  }
  return new BackendError('io', raw instanceof Error ? raw.message : String(raw));
}

export function errorCode(e: unknown): ErrorCode {
  return toBackendError(e).code;
}

export function errorMessage(e: unknown): string {
  const b = toBackendError(e);
  return b.detail ? `${b.message} (${b.detail})` : b.message;
}

export interface Backend {
  call<N extends OpName>(name: N, args: OpArgs<N>): Promise<OpResult<N>>;
  /** Returns an unsubscribe function. */
  on<E extends EventName>(event: E, handler: (payload: Events[E]) => void): () => void;
}

import type { ErrorCode, EventName, Events, OpArgs, OpName, OpResult } from './types';

export class BackendError extends Error {
  readonly code: ErrorCode;
  readonly detail?: unknown;
  constructor(code: ErrorCode, message: string, detail?: unknown) {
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
    return new BackendError(r.code, String(r.message), r.detail ?? undefined);
  }
  return new BackendError('io', raw instanceof Error ? raw.message : String(raw));
}

export function errorCode(e: unknown): ErrorCode {
  return toBackendError(e).code;
}

export function errorMessage(e: unknown): string {
  const b = toBackendError(e);
  return typeof b.detail === 'string' && b.detail ? `${b.message} (${b.detail})` : b.message;
}

/**
 * A refusal to compile an untrusted project because TeX cannot confine it. The
 * backend names why in `detail.reason` (`miktex`, `unconfined`, ...).
 */
export function isTrustRefusal(e: unknown): boolean {
  const { code, detail } = toBackendError(e);
  return code === 'notTrusted' && typeof detail === 'object' && detail !== null && typeof (detail as { reason?: unknown }).reason === 'string';
}

/** The message of the first error of a failed standalone compilation. */
export function compileErrorOf(e: unknown): string | null {
  const { detail } = toBackendError(e);
  const diagnostics = (detail as { diagnostics?: { severity: string; message: string }[] } | undefined)?.diagnostics;
  return diagnostics?.find((d) => d.severity === 'error')?.message ?? null;
}

/** A GitHub operation was refused because sign-in is missing or no longer accepted. */
export function isAuthRequired(e: unknown): boolean {
  const { detail } = toBackendError(e);
  return typeof detail === 'object' && detail !== null && (detail as { reason?: unknown }).reason === 'authRequired';
}

export interface Backend {
  call<N extends OpName>(name: N, args: OpArgs<N>): Promise<OpResult<N>>;
  /** Returns an unsubscribe function. */
  on<E extends EventName>(event: E, handler: (payload: Events[E]) => void): () => void;
}

import type { ProviderError, ProviderId } from '../types';
import {
  createProviderError,
  createProviderErrorFromHttpError,
  ProviderHttpError,
} from '../http-client';
import {
  classifyProviderDiagnostic,
  readProviderRequestIdFromResponse,
} from '../error-diagnostics';

export type SyncErrorEnvelope = {
  message?: string;
  providerCode?: unknown;
};

export type SyncErrorMappingOptions = {
  /** Extracts the vendor message and code from a parsed HTTP error body. */
  readEnvelope: (body: unknown) => SyncErrorEnvelope;
  /** Response headers that may carry the vendor request id, in priority order. */
  requestIdHeaders: readonly string[];
};

/**
 * Maps errors from synchronous submits and asynchronous submit, poll and
 * cancel requests. Adapters describe their envelope while sharing timeout
 * and transport handling.
 */
export function mapSyncProviderError(
  providerId: ProviderId,
  err: unknown,
  options: SyncErrorMappingOptions,
): ProviderError {
  if (err instanceof ProviderHttpError) {
    const envelope =
      typeof err.body === 'string' ? { message: err.body } : options.readEnvelope(err.body);
    return createProviderErrorFromHttpError(err, envelope.message || err.message, {
      diagnostic: classifyProviderDiagnostic(providerId, {
        httpStatus: err.status,
        providerCode: envelope.providerCode,
        providerRequestId: readProviderRequestIdFromResponse(
          err.body,
          options.requestIdHeaders.map((name) => err.getHeader(name)),
        ),
        transportTimeout: err.timedOut,
      }),
    });
  }
  if (err instanceof Error && err.name === 'TimeoutError') {
    return createProviderError(0, err.message, true, {
      disposition: 'unknown',
      diagnostic: classifyProviderDiagnostic(providerId, { transportTimeout: true }),
    });
  }
  return createProviderError(0, err instanceof Error ? err.message : String(err), false, {
    diagnostic: classifyProviderDiagnostic(providerId),
  });
}

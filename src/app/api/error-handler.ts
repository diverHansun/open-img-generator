import { NextResponse } from 'next/server';
import {
  ConflictError,
  IdempotencyKeyReusedError,
  PayloadTooLargeError,
  ValidationError,
  RetiredModelError,
  RETIRED_MODEL_MESSAGE,
  FieldValidationError,
  UnsupportedMediaTypeError,
  NotFoundError,
  RateLimitError,
  AuthenticationError,
  ConfigurationUnavailableError,
  CredentialManagedByEnvironmentError,
  InitialSessionUnavailableError,
  SchemaNotReadyError,
  DatabaseUnavailableError,
  ImageUnavailableError,
  InvalidStoredAnnotationsError,
  GenerationNotDeletableError,
  OutcomeUnknownDeleteConfirmationRequiredError,
  StorageError,
} from '../../lib/errors';
import { logApiFailure } from '../../lib/observability/safe-logger';
import {
  createRequestId,
  isValidRequestId,
  withRequestId,
} from '../../lib/request-id';

type SafeErrorDetails = Record<
  string,
  string | number | boolean | string[]
>;

type StructuredApiError = {
  code: string;
  message: string;
  safeMessage: string;
  retryable: boolean;
  status: number;
  headers?: HeadersInit;
  details?: SafeErrorDetails;
};

export type ApiErrorOptions = {
  structured?: boolean;
  requestId?: string;
  unexpectedRetryable?: boolean;
};

const SCHEMA_IDENTIFIER =
  /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?$/;

function safeSchemaIdentifiers(values: unknown): string[] {
  return (Array.isArray(values) ? values : [])
    .filter(
      (value): value is string =>
        typeof value === 'string' &&
        value.length <= 128 &&
        SCHEMA_IDENTIFIER.test(value),
    )
    .slice(0, 100);
}

function safeSchemaDetails(error: SchemaNotReadyError): SafeErrorDetails {
  const details = error.details;
  return {
    currentVersion:
      Number.isSafeInteger(details.currentVersion) && details.currentVersion >= 0
        ? details.currentVersion
        : 0,
    requiredVersion:
      Number.isSafeInteger(details.requiredVersion) && details.requiredVersion >= 0
        ? details.requiredVersion
        : 0,
    foreignKeysEnabled: details.foreignKeysEnabled === true,
    missingTables: safeSchemaIdentifiers(details.missingTables),
    missingColumns: safeSchemaIdentifiers(details.missingColumns),
    missingIndexes: safeSchemaIdentifiers(details.missingIndexes),
  };
}

function classifyApiError(err: unknown): StructuredApiError {
  if (err instanceof StorageError) {
    return {
      code: 'STORAGE_ERROR',
      message: err.message,
      safeMessage: 'Unable to save the image locally',
      retryable: err.retryable,
      status: err.retryable ? 503 : 422,
      ...(err.diagnostic ? { details: err.diagnostic } : {}),
    };
  }
  if (err instanceof ImageUnavailableError) {
    const code = {
      retention_expired: 'IMAGE_EXPIRED',
      remote_expired: 'REMOTE_IMAGE_EXPIRED',
      user_deleted: 'IMAGE_DELETED',
      storage_missing: 'IMAGE_MISSING',
    }[err.reason];
    return {
      code,
      message: err.message,
      safeMessage: err.message,
      retryable: false,
      status: 410,
    };
  }
  if (err instanceof SchemaNotReadyError) {
    return {
      code: 'SCHEMA_NOT_READY',
      message: err.message,
      safeMessage: 'Database schema is not ready',
      retryable: false,
      status: 503,
      details: safeSchemaDetails(err),
    };
  }
  if (err instanceof DatabaseUnavailableError) {
    return {
      code: 'DATABASE_UNAVAILABLE',
      message: err.message,
      safeMessage: 'Database is unavailable',
      retryable: true,
      status: 503,
    };
  }
  if (err instanceof CredentialManagedByEnvironmentError) {
    return {
      code: 'CREDENTIAL_MANAGED_BY_ENV',
      message: err.message,
      safeMessage: 'Credential is managed by the environment',
      retryable: false,
      status: 409,
    };
  }
  if (err instanceof InitialSessionUnavailableError) {
    return {
      code: 'INITIAL_SESSION_UNAVAILABLE',
      message: err.message,
      safeMessage: 'Initial session is unavailable',
      retryable: true,
      status: 503,
    };
  }
  if (err instanceof ConfigurationUnavailableError) {
    return {
      code: 'CONFIGURATION_UNAVAILABLE',
      message: err.message,
      safeMessage: 'Provider configuration is unavailable',
      retryable: false,
      status: 503,
    };
  }
  if (err instanceof UnsupportedMediaTypeError) {
    return {
      code: 'UNSUPPORTED_MEDIA_TYPE', message: err.message, safeMessage: 'Unsupported image format',
      retryable: false, status: 415,
    };
  }
  if (err instanceof FieldValidationError) {
    const details: SafeErrorDetails = {};
    for (const key of ['inputNumber', 'annotationNumber'] as const) {
      const value = err.details[key];
      if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) details[key] = value;
    }
    const { field, reason } = err.details;
    const identifier = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
    if (typeof reason === 'string' && identifier.test(reason)) details.reason = reason;
    if (typeof field === 'string') {
      // An unknown property name comes from the caller. Expose only its known parent.
      const path = reason === 'unknown_field' ? field.split('.', 1)[0] : field;
      if (identifier.test(path) || /^strokes\[\d{1,2}\](?:\.points(?:\[\d{1,5}\])?)?$/.test(path)) {
        details.field = path;
      }
    }
    return {
      code: 'VALIDATION_ERROR', message: err.message, safeMessage: 'Request validation failed',
      retryable: false, status: 400, details,
    };
  }
  if (err instanceof RetiredModelError) {
    return {
      code: 'MODEL_RETIRED',
      message: RETIRED_MODEL_MESSAGE,
      safeMessage: RETIRED_MODEL_MESSAGE,
      retryable: false,
      status: 400,
    };
  }
  if (err instanceof ValidationError) {
    return {
      code: 'VALIDATION_ERROR',
      message: err.message,
      safeMessage: 'Request validation failed',
      retryable: false,
      status: 400,
    };
  }
  if (err instanceof PayloadTooLargeError) {
    return {
      code: 'PAYLOAD_TOO_LARGE',
      message: err.message,
      safeMessage: 'Request payload is too large',
      retryable: false,
      status: 413,
    };
  }
  if (err instanceof NotFoundError) {
    return {
      code: 'NOT_FOUND',
      message: 'Not found',
      safeMessage: 'Not found',
      retryable: false,
      status: 404,
    };
  }
  if (err instanceof ConflictError) {
    if (err instanceof GenerationNotDeletableError) {
      return {
        code: 'GENERATION_NOT_DELETABLE',
        message: err.message,
        safeMessage: 'Generation is still active and cannot be deleted',
        retryable: false,
        status: 409,
      };
    }
    if (err instanceof OutcomeUnknownDeleteConfirmationRequiredError) {
      return {
        code: 'OUTCOME_UNKNOWN_DELETE_CONFIRMATION_REQUIRED',
        message: err.message,
        safeMessage: 'Deletion requires confirmation for an unknown provider outcome',
        retryable: false,
        status: 409,
      };
    }
    if (err instanceof IdempotencyKeyReusedError) {
      return {
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: err.message,
        safeMessage: 'Idempotency key was already used for a different request',
        retryable: false,
        status: 409,
      };
    }
    return {
      code: 'CONFLICT',
      message: err.message,
      safeMessage: 'Request conflicts with existing state',
      retryable: false,
      status: 409,
    };
  }
  if (err instanceof RateLimitError) {
    return {
      code: 'RATE_LIMITED',
      message: err.message,
      safeMessage: 'Too many requests; retry later',
      retryable: true,
      status: 429,
      headers: { 'Retry-After': '5' },
    };
  }
  if (err instanceof AuthenticationError) {
    return {
      code: 'AUTHENTICATION_REQUIRED',
      message: err.message,
      safeMessage: 'Authentication required',
      retryable: false,
      status: 401,
      headers: { 'WWW-Authenticate': 'Bearer' },
    };
  }
  if (err instanceof InvalidStoredAnnotationsError) {
    return {
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
      safeMessage: 'Internal server error',
      retryable: false,
      status: 500,
    };
  }
  return {
    code: 'INTERNAL_ERROR',
    message: 'Internal server error',
    safeMessage: 'Internal server error',
    retryable: true,
    status: 500,
  };
}

export function handleApiError(
  err: unknown,
  options: ApiErrorOptions = {},
): NextResponse {
  const apiError = classifyApiError(err);
  const requestId =
    options.requestId === undefined
      ? undefined
      : isValidRequestId(options.requestId)
        ? options.requestId
        : createRequestId();

  if (apiError.status >= 500) {
    logApiFailure({
      requestId,
      code: apiError.code,
      status: apiError.status,
      error: err,
    });
  }

  if (options.structured) {
    const retryable =
      apiError.code === 'INTERNAL_ERROR' &&
      options.unexpectedRetryable !== undefined
        ? options.unexpectedRetryable
        : apiError.retryable;
    const response = NextResponse.json(
      {
        error: {
          code: apiError.code,
          message: requestId ? apiError.safeMessage : apiError.message,
          retryable,
          ...(requestId ? { requestId } : {}),
          ...(apiError.details ? { details: apiError.details } : {}),
        },
      },
      { status: apiError.status, headers: apiError.headers },
    );
    return requestId ? withRequestId(response, requestId) : response;
  }
  if (apiError.status !== 500) {
    const response = NextResponse.json(
      { error: apiError.message },
      { status: apiError.status, headers: apiError.headers },
    );
    return requestId ? withRequestId(response, requestId) : response;
  }
  const response = NextResponse.json(
    { error: 'Internal server error' },
    { status: 500 },
  );
  return requestId ? withRequestId(response, requestId) : response;
}

import { markerNumbers, type Annotation } from '@/lib/image-edit/contract';
import type { TranslationKey } from '@/lib/i18n';
import { ApiClientError, type GenerationInput } from '@/lib/web-client';

export type GenerateOperation = 'submit' | 'detail' | 'cancel' | 'bootstrap';
export type GenerateErrorAction =
  | 'configure-providers'
  | 'check-history'
  | 'reload'
  | 'back-to-compose'
  | 'wait'
  | 'none';

export type GenerateErrorPresentation = {
  messageKey: TranslationKey;
  messageValues?: Record<string, number>;
  /** "图N" the server could not use; its card gets marked. */
  inputNumber?: number;
  /**
   * The stored image that number meant when the request left. Cards renumber
   * while a request is out, so the message follows this image, not the number.
   */
  inputImageId?: string;
  /** Mark number of the rejected annotation, so the editor can select it. */
  annotationNumber?: number;
  action: GenerateErrorAction;
  requestId?: string;
  retryAfterSeconds?: number;
};

export type GenerateErrorActionHandlers = Partial<
  Record<Exclude<GenerateErrorAction, 'none'>, () => void>
>;

export function getGenerateErrorActionLabelKey(
  action: GenerateErrorAction,
): TranslationKey | null {
  switch (action) {
    case 'configure-providers':
      return 'generate.error.action.configureProviders';
    case 'check-history':
      return 'generate.error.action.checkHistory';
    case 'reload':
      return 'generate.error.action.reload';
    case 'back-to-compose':
      return 'generate.error.action.backToCompose';
    case 'wait':
      return 'generate.error.action.retry';
    case 'none':
      return null;
  }
}

export function dispatchGenerateErrorAction(
  action: GenerateErrorAction,
  handlers: GenerateErrorActionHandlers,
): boolean {
  if (action === 'none') return false;
  const handler = handlers[action];
  if (!handler) return false;
  handler();
  return true;
}

function unknownPresentation(
  operation: GenerateOperation,
): Pick<GenerateErrorPresentation, 'messageKey' | 'action'> {
  if (operation === 'submit') {
    return {
      messageKey: 'generate.error.outcomeUnknown',
      action: 'check-history',
    };
  }
  if (operation === 'bootstrap') {
    return {
      messageKey: 'generate.error.serviceUnavailable',
      action: 'reload',
    };
  }
  return {
    messageKey: 'generate.error.serviceUnavailable',
    action: operation === 'detail' ? 'wait' : 'none',
  };
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** Image-to-image validation names the field, the reason and sometimes the image or mark. */
function inputValidationPresentation(
  details: Record<string, unknown> | undefined,
  annotations: readonly Annotation[],
): Pick<GenerateErrorPresentation, 'messageKey' | 'action' | 'messageValues' | 'inputNumber' | 'annotationNumber'> | null {
  if (!details) return null;
  const inputNumber = positiveInteger(details.inputNumber);
  const annotationNumber = positiveInteger(details.annotationNumber);
  if (inputNumber !== undefined && details.reason === 'unavailable') {
    return {
      messageKey: 'generate.error.inputUnavailable',
      messageValues: { number: inputNumber },
      inputNumber,
      action: 'none',
    };
  }
  if (annotationNumber !== undefined) {
    // The API counts every item. Only numbered marks have a user-facing index.
    const number = markerNumbers(annotations)[annotationNumber - 1];
    if (number == null) return { messageKey: 'generate.error.markupInvalid', action: 'none' };
    return {
      messageKey: 'generate.error.annotationInvalid',
      messageValues: { number },
      annotationNumber,
      action: 'none',
    };
  }
  switch (details.reason) {
    case 'too_many':
      return details.field === 'inputs'
        ? { messageKey: 'generate.error.tooManyInputs', action: 'none' }
        : null;
    case 'image_input_unsupported':
      return { messageKey: 'generate.error.imageInputUnsupported', action: 'none' };
    case 'target_model_unsupported':
      return { messageKey: 'generate.error.annotationUnsupported', action: 'none' };
    case 'requires_main_image':
      return { messageKey: 'generate.error.annotationRequiresMain', action: 'none' };
    case 'provider_unavailable':
    case 'model_unavailable':
      return { messageKey: 'generate.error.configuration', action: 'configure-providers' };
    default:
      return null;
  }
}

export function mapGenerateError(
  cause: unknown,
  operation: GenerateOperation,
  annotations: readonly Annotation[] = [],
): GenerateErrorPresentation {
  const error = cause instanceof ApiClientError ? cause : null;
  let presentation: Pick<
    GenerateErrorPresentation,
    'messageKey' | 'action' | 'messageValues' | 'inputNumber' | 'annotationNumber'
  >;

  switch (error?.code) {
    case 'VALIDATION_ERROR':
      presentation = inputValidationPresentation(error.details, annotations) ?? {
        messageKey: 'generate.error.validation',
        action: 'none',
      };
      break;
    case 'MODEL_RETIRED':
      // The model list on the same page is the fix; no extra action button.
      presentation = {
        messageKey: 'generate.error.modelRetired',
        action: 'none',
      };
      break;
    case 'INVALID_JSON':
    case 'PAYLOAD_TOO_LARGE':
      presentation = {
        messageKey: 'generate.error.validation',
        action: 'none',
      };
      break;
    case 'CONFIGURATION_UNAVAILABLE':
    case 'CREDENTIAL_MANAGED_BY_ENV':
      presentation = {
        messageKey: 'generate.error.configuration',
        action: 'configure-providers',
      };
      break;
    case 'RATE_LIMITED':
    case 'QUEUE_SATURATED':
      presentation = {
        messageKey: 'generate.error.rateLimited',
        action: 'wait',
      };
      break;
    case 'SCHEMA_NOT_READY':
    case 'DATABASE_UNAVAILABLE':
    case 'INITIAL_SESSION_UNAVAILABLE':
      presentation = {
        messageKey: 'generate.error.serviceUnavailable',
        action: 'wait',
      };
      break;
    case 'AUTHENTICATION_REQUIRED':
      presentation = {
        messageKey: 'generate.error.authentication',
        action: 'reload',
      };
      break;
    case 'NOT_FOUND':
      presentation = {
        messageKey: 'generate.error.notFound',
        action: 'back-to-compose',
      };
      break;
    case 'IDEMPOTENCY_KEY_REUSED':
      presentation = {
        messageKey: 'generate.error.idempotencyConflict',
        action: 'back-to-compose',
      };
      break;
    case 'INTERNAL_ERROR':
      presentation = unknownPresentation(operation);
      break;
    default:
      presentation = unknownPresentation(operation);
  }

  return {
    ...presentation,
    requestId: error?.requestId,
    retryAfterSeconds:
      error?.retryAfterMs === undefined
        ? undefined
        : Math.ceil(error.retryAfterMs / 1_000),
  };
}

/** Pins an unavailable-input error to the image it was sent as, when it can. */
export function pinInputImage(
  presentation: GenerateErrorPresentation,
  sentInputs: readonly GenerationInput[] | undefined,
): GenerateErrorPresentation {
  if (presentation.inputNumber === undefined) return presentation;
  const inputImageId = sentInputs?.find((input) => input.number === presentation.inputNumber)?.id;
  return inputImageId ? { ...presentation, inputImageId } : presentation;
}

/**
 * Names the pinned image by its number in the prompt box now. Null once that
 * image has left the draft: there is nothing left to point at.
 */
export function withLiveInputNumber(
  presentation: GenerateErrorPresentation,
  images: readonly { id: string | null; number: number }[],
): GenerateErrorPresentation | null {
  if (presentation.inputImageId === undefined) return presentation;
  const image = images.find((item) => item.id === presentation.inputImageId);
  if (!image) return null;
  if (image.number === presentation.inputNumber) return presentation;
  return {
    ...presentation,
    inputNumber: image.number,
    messageValues: { ...presentation.messageValues, number: image.number },
  };
}

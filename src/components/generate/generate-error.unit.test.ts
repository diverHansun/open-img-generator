import { describe, expect, it, vi } from 'vitest';

import { en, zhCN } from '@/lib/i18n';
import { ApiClientError } from '@/lib/web-client';

import {
  EMPTY_INPUT_DRAFT,
  draftInputs,
  inputDraftReducer,
  type InputDraft,
  type InputDraftAction,
} from '@/components/input-draft/draft-state';

import {
  dispatchGenerateErrorAction,
  getGenerateErrorActionLabelKey,
  mapGenerateError,
  pinInputImage,
  withLiveInputNumber,
} from './generate-error';

describe('Generate error presentation', () => {
  it('names a retired model in both locales and points back to the model list', () => {
    const presentation = mapGenerateError(
      new ApiClientError('This image model was retired.', 400, 'MODEL_RETIRED', false, 'req-9'),
      'submit',
    );
    expect(presentation).toMatchObject({
      messageKey: 'generate.error.modelRetired',
      action: 'none',
      requestId: 'req-9',
    });
    expect(getGenerateErrorActionLabelKey(presentation.action)).toBeNull();
    expect(zhCN['generate.error.modelRetired']).toContain('已下线');
    expect(zhCN['generate.error.modelRetired']).toContain('可用模型');
    expect(en['generate.error.modelRetired']).toContain('retired');
    expect(en['generate.error.modelRetired']).toContain('available model');
  });

  it.each([
    ['VALIDATION_ERROR', 'generate.error.validation', 'none'],
    [
      'CONFIGURATION_UNAVAILABLE',
      'generate.error.configuration',
      'configure-providers',
    ],
    ['RATE_LIMITED', 'generate.error.rateLimited', 'wait'],
    ['SCHEMA_NOT_READY', 'generate.error.serviceUnavailable', 'wait'],
    ['AUTHENTICATION_REQUIRED', 'generate.error.authentication', 'reload'],
    [
      'IDEMPOTENCY_KEY_REUSED',
      'generate.error.idempotencyConflict',
      'back-to-compose',
    ],
  ] as const)('maps %s without exposing the server message', (code, messageKey, action) => {
    const presentation = mapGenerateError(
      new ApiClientError('secret raw provider response', 503, code, false),
      'submit',
    );

    expect(presentation).toMatchObject({ messageKey, action });
    expect(JSON.stringify(presentation)).not.toContain('secret raw provider response');
  });

  it('points image-to-image validation at the image the server could not use', () => {
    const unavailable = mapGenerateError(
      new ApiClientError('Invalid generation input', 400, 'VALIDATION_ERROR', false, 'req-1', undefined, {
        field: 'inputs', reason: 'unavailable', inputNumber: 3,
      }),
      'submit',
    );
    expect(unavailable).toMatchObject({
      messageKey: 'generate.error.inputUnavailable',
      messageValues: { number: 3 },
      inputNumber: 3,
      action: 'none',
      requestId: 'req-1',
    });

    const reasons = [
      [{ field: 'inputs', reason: 'too_many' }, 'generate.error.tooManyInputs'],
      [{ field: 'targets', reason: 'image_input_unsupported' }, 'generate.error.imageInputUnsupported'],
      [{ field: 'annotations', reason: 'target_model_unsupported' }, 'generate.error.annotationUnsupported'],
      [{ field: 'annotations', reason: 'requires_main_image' }, 'generate.error.annotationRequiresMain'],
      [{ field: 'annotations', reason: 'invalid', annotationNumber: 2 }, 'generate.error.markupInvalid'],
      [{ field: 'count', reason: 'too_many' }, 'generate.error.validation'],
    ] as const;
    const doodle = { kind: 'brush' as const, strokeWidth: 0.01, strokes: [{ points: [0, 0] }] };
    const reject = (annotationNumber: number) => mapGenerateError(
      new ApiClientError('x', 400, 'VALIDATION_ERROR', false, undefined, undefined, {
        field: 'annotations', reason: 'invalid', annotationNumber,
      }),
      'submit', [doodle, doodle, { kind: 'point', x: 0, y: 0, comment: 'edit' }],
    );
    for (const index of [1, 2, 4]) {
      expect(reject(index).messageKey).toBe('generate.error.markupInvalid');
      expect(reject(index).messageValues).toBeUndefined();
    }
    expect(reject(3)).toMatchObject({ annotationNumber: 3, messageValues: { number: 1 } });
    for (const [details, messageKey] of reasons) {
      expect(
        mapGenerateError(new ApiClientError('x', 400, 'VALIDATION_ERROR', false, undefined, undefined, details), 'submit'),
      ).toMatchObject({ messageKey });
    }
  });

  it('keeps correlation and bounded wait context for rate limits', () => {
    expect(
      mapGenerateError(
        new ApiClientError(
          'wait',
          429,
          'QUEUE_SATURATED',
          true,
          'request-123',
          9_001,
        ),
        'submit',
      ),
    ).toEqual({
      messageKey: 'generate.error.rateLimited',
      action: 'wait',
      requestId: 'request-123',
      retryAfterSeconds: 10,
    });
  });

  it('treats submit network and internal failures as outcome-unknown without blind retry', () => {
    expect(mapGenerateError(new TypeError('fetch failed'), 'submit')).toEqual({
      messageKey: 'generate.error.outcomeUnknown',
      action: 'check-history',
      requestId: undefined,
      retryAfterSeconds: undefined,
    });
    expect(
      mapGenerateError(
        new ApiClientError('internal', 500, 'INTERNAL_ERROR', true, 'req-500'),
        'submit',
      ),
    ).toMatchObject({
      messageKey: 'generate.error.outcomeUnknown',
      action: 'check-history',
      requestId: 'req-500',
    });
  });

  it('maps missing detail to the editor and bootstrap failure to reload', () => {
    expect(
      mapGenerateError(
        new ApiClientError('missing', 404, 'NOT_FOUND', false),
        'detail',
      ),
    ).toMatchObject({
      messageKey: 'generate.error.notFound',
      action: 'back-to-compose',
    });
    expect(mapGenerateError(new Error('offline'), 'bootstrap')).toMatchObject({
      messageKey: 'generate.error.serviceUnavailable',
      action: 'reload',
    });
    expect(mapGenerateError(new Error('deadline exceeded'), 'detail')).toMatchObject({
      messageKey: 'generate.error.serviceUnavailable',
      action: 'wait',
    });
  });

  it.each([
    ['configure-providers', 'generate.error.action.configureProviders'],
    ['check-history', 'generate.error.action.checkHistory'],
    ['reload', 'generate.error.action.reload'],
    ['back-to-compose', 'generate.error.action.backToCompose'],
    ['wait', 'generate.error.action.retry'],
    ['none', null],
  ] as const)('maps the %s action to its stable label', (action, labelKey) => {
    expect(getGenerateErrorActionLabelKey(action)).toBe(labelKey);
  });

  it('dispatches only the selected action when a handler is available', () => {
    const reload = vi.fn();
    const checkHistory = vi.fn();
    const retry = vi.fn();

    expect(
      dispatchGenerateErrorAction('reload', {
        reload,
        'check-history': checkHistory,
      }),
    ).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
    expect(checkHistory).not.toHaveBeenCalled();
    expect(dispatchGenerateErrorAction('wait', { wait: retry })).toBe(true);
    expect(retry).toHaveBeenCalledOnce();
    expect(dispatchGenerateErrorAction('none', { reload })).toBe(false);
    expect(dispatchGenerateErrorAction('wait', { reload })).toBe(false);
  });
});

describe('unavailable input errors follow their image as cards renumber', () => {
  function draftOf(...actions: InputDraftAction[]): InputDraft {
    return actions.reduce(inputDraftReducer, EMPTY_INPUT_DRAFT);
  }
  function upload(key: string): InputDraftAction[] {
    return [
      { type: 'add-upload', key, previewUrl: `blob:${key}`, fileName: `${key}.png` },
      { type: 'upload-succeeded', key, id: `u-${key}`, url: `/api/uploads/u-${key}`, width: 4, height: 4 },
    ];
  }
  const remove = (key: string): InputDraftAction => ({ type: 'remove', key });
  /** The server's real 400 for one input, mapped and pinned the way submit does it. */
  function rejected(draft: InputDraft, inputNumber: number) {
    const cause = new ApiClientError('Invalid generation input', 400, 'VALIDATION_ERROR', false, undefined, undefined, {
      field: 'inputs', reason: 'unavailable', inputNumber,
    });
    return pinInputImage(mapGenerateError(cause, 'submit'), draftInputs(draft));
  }
  const message = (draft: InputDraft, error: ReturnType<typeof rejected>) =>
    withLiveInputNumber(error, draft.images)?.messageValues;

  it('generate page: pins the error to the image it was sent as', () => {
    const sent = draftOf(...upload('a'), ...upload('b'), ...upload('c'));
    const error = rejected(sent, 2);
    expect(error).toMatchObject({ inputNumber: 2, inputImageId: 'u-b', messageValues: { number: 2 } });
    // Nothing moved: the presentation is shown as it came.
    expect(withLiveInputNumber(error, sent.images)).toBe(error);
  });

  it('generate page: an earlier card removed in flight moves the number in the message', () => {
    const sent = draftOf(...upload('a'), ...upload('b'), ...upload('c'));
    const error = rejected(sent, 2);
    const now = inputDraftReducer(sent, remove('a'));
    expect(withLiveInputNumber(error, now.images)).toMatchObject({
      messageKey: 'generate.error.inputUnavailable',
      inputNumber: 1,
      messageValues: { number: 1 },
    });
  });

  it('generate page: the error clears once its card is removed, in flight or afterwards', () => {
    const sent = draftOf(...upload('a'), ...upload('b'), ...upload('c'));
    const error = rejected(sent, 2);
    expect(withLiveInputNumber(error, inputDraftReducer(sent, remove('b')).images)).toBeNull();
    expect(withLiveInputNumber(error, draftOf(...upload('c')).images)).toBeNull();
  });

  it('workbench: with the main image last, removing a reference renames the error, not the main', () => {
    const sent = draftOf(...upload('a'), ...upload('b'), ...upload('c'), { type: 'set-main', key: 'c' });
    const error = rejected(sent, 2);
    const now = inputDraftReducer(sent, remove('a'));
    expect(now.images.map((image) => [image.key, image.number])).toEqual([['b', 1], ['c', 2]]);
    expect(message(now, error)).toEqual({ number: 1 });
    // Removing the rejected reference from the workbench leaves nothing to report.
    expect(withLiveInputNumber(error, inputDraftReducer(now, remove('b')).images)).toBeNull();
  });

  it('leaves errors that name no image untouched', () => {
    const cause = new ApiClientError('x', 503, 'RATE_LIMITED', true);
    const error = pinInputImage(mapGenerateError(cause, 'submit'), []);
    expect(error.inputImageId).toBeUndefined();
    expect(withLiveInputNumber(error, [])).toBe(error);
    // A number the request never carried pins nothing and keeps the server's wording.
    expect(rejected(draftOf(...upload('a')), 4).inputImageId).toBeUndefined();
  });
});

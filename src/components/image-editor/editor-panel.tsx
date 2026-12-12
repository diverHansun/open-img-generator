'use client';

import * as React from 'react';
import {
  Check,
  ChevronDown,
  Crosshair,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Redo2,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';

import type { AvailableModelTarget } from '@/components/generate/generate-state';
import { qualityOptions } from '@/components/generate/generate-state';
import { useLocale } from '@/components/i18n/locale-provider';
import { Button } from '@/components/ui/button';
import { isHexColor, MARKUP_COLORS, type MarkupColor, type PresetColor } from '@/lib/image-edit/contract';
import type { TranslationKey } from '@/lib/i18n';

import { ColorWheel } from './color-wheel';
import { focusLeavesBubble } from './comment-bubble';
import type { EditorTool } from './editor-canvas';
import styles from './image-editor.module.css';

/** `unavailable`: the server rejected this image; marked like its card in the prompt box. */
export type PanelReference = { key: string; number: number; url: string; unavailable?: boolean };

const QUALITY_LABELS: Record<string, TranslationKey> = {
  '': 'generate.qualityOption.auto',
  auto: 'generate.qualityOption.auto',
  low: 'generate.qualityOption.low',
  medium: 'generate.qualityOption.medium',
  high: 'generate.qualityOption.high',
  xhigh: 'generate.qualityOption.xhigh',
  max: 'generate.qualityOption.max',
};

function modelKey(model: AvailableModelTarget): string {
  return model.target.provider + ':' + model.target.model;
}

export function handleMenuEscape(
  event: Pick<KeyboardEvent, 'key' | 'preventDefault' | 'stopPropagation'>,
  picker: Pick<HTMLElement, 'contains' | 'querySelector'> | null,
  close: () => void,
) {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  if (picker?.contains(document.activeElement)) picker.querySelector('button')?.focus();
  close();
}

/** A plain dropdown: one trigger, one list, closes on a click outside or Escape. */
export function PanelMenu({
  label,
  trigger,
  children,
  icon = false,
  picker = false,
}: {
  label: string;
  trigger: React.ReactNode;
  children: (close: () => void) => React.ReactNode;
  icon?: boolean;
  picker?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      handleMenuEscape(event, picker ? rootRef.current : null, () => setOpen(false));
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, picker]);
  return (
    <div
      ref={rootRef}
      className={styles.menu}
      data-picker={picker || undefined}
      onBlur={(event) => {
        if (picker && focusLeavesBubble(event.currentTarget, event.relatedTarget)) setOpen(false);
      }}
      data-editor-popover={open || undefined}
    >
      <button
        type="button"
        className={picker ? styles.ringButton : icon ? styles.iconButton : styles.menuTrigger}
        aria-label={label}
        title={icon || picker ? label : undefined}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {trigger}
      </button>
      {/* Keep clicks on picker padding from focusing the surrounding dialog. */}
      {open ? (
        <div className={styles.menuList} tabIndex={picker ? -1 : undefined}>
          {children(() => setOpen(false))}
        </div>
      ) : null}
    </div>
  );
}

export function MenuOption({
  selected,
  disabled,
  title,
  onSelect,
  children,
}: {
  selected: boolean;
  disabled?: boolean;
  title?: string;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={selected}
      className={styles.menuOption}
      disabled={disabled}
      title={title}
      onClick={onSelect}
    >
      <span className={styles.menuCheck}>{selected ? <Check aria-hidden="true" /> : null}</span>
      {children}
    </button>
  );
}

const colors = Object.keys(MARKUP_COLORS) as PresetColor[];

export function adjacentBrushColor(color: PresetColor, key: string): PresetColor | undefined {
  const index = colors.indexOf(color);
  if (key === 'ArrowRight' || key === 'ArrowDown') return colors[(index + 1) % colors.length];
  if (key === 'ArrowLeft' || key === 'ArrowUp') return colors[(index + colors.length - 1) % colors.length];
}

const COLOR_LABELS: Record<PresetColor, TranslationKey> = {
  red: 'editor.color.red',
  orange: 'editor.color.orange',
  blue: 'editor.color.blue',
  green: 'editor.color.green',
  black: 'editor.color.black',
  white: 'editor.color.white',
};

export type EditorPanelProps = {
  showDone: boolean;
  tool: EditorTool;
  brushColor: MarkupColor;
  toolsEnabled: boolean;
  showHint: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canClear: boolean;
  references: readonly PanelReference[];
  prompt: string;
  models: readonly AvailableModelTarget[];
  selectedKeys: ReadonlySet<string>;
  hasAnnotations: boolean;
  count: number;
  maxCount: number;
  aspectRatios: readonly string[];
  aspectRatio: string;
  qualities: readonly string[];
  quality: string;
  blockReason: string | null;
  error: string | null;
  submitting: boolean;
  onToolChange: (tool: EditorTool) => void;
  onBrushColorChange: (color: MarkupColor) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onDone: () => void;
  onRemoveReference: (key: string) => void;
  onPromptChange: (value: string) => void;
  onToggleModel: (key: string) => void;
  onCountChange: (count: number) => void;
  onAspectRatioChange: (value: string) => void;
  onQualityChange: (value: string) => void;
  onSubmit: () => void;
};

/** The editor's one frosted panel: tools, references with the prompt, models and Generate. */
export function EditorPanel(props: EditorPanelProps) {
  const { t } = useLocale();
  const custom = isHexColor(props.brushColor);
  const reasonId = React.useId();
  const promptRef = React.useRef<HTMLTextAreaElement>(null);
  const selected = props.models.filter((model) => props.selectedKeys.has(modelKey(model)));
  const modelLabel = selected.length === 0
    ? t('editor.modelsNone')
    : selected.length === 1
      ? selected[0]!.displayName
      : t('editor.modelsMore', { first: selected[0]!.displayName, count: selected.length - 1 });
  const qualityChoices = qualityOptions(props.qualities);

  React.useLayoutEffect(() => {
    const node = promptRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${node.scrollHeight}px`;
  }, [props.prompt]);

  const submit = () => {
    if (!props.blockReason && !props.submitting) props.onSubmit();
  };

  return (
    <section className={styles.panel} aria-label={t('editor.title')}>
      <div className={styles.panelRow} role="toolbar" aria-label={t('editor.tools')} data-disabled={!props.toolsEnabled || undefined}>
        {(['comment', 'brush'] as const).map((tool) => {
          const Icon = tool === 'comment' ? MessageSquare : Pencil;
          const label = t(tool === 'comment' ? 'editor.toolComment' : 'editor.toolBrush');
          return (
            <button
              key={tool}
              type="button"
              className={styles.iconButton}
              aria-label={label}
              title={label}
              aria-pressed={props.tool === tool}
              disabled={!props.toolsEnabled}
              onClick={() => props.onToolChange(tool)}
            >
              <Icon aria-hidden="true" />
            </button>
          );
        })}
        {props.toolsEnabled && props.tool === 'brush' ? (
          <>
            <div className={styles.swatches} role="radiogroup" aria-label={t('editor.brushColor')}>
              {colors.map((color) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  className={styles.swatch}
                  aria-checked={props.brushColor === color}
                  aria-label={t(COLOR_LABELS[color])}
                  title={t(COLOR_LABELS[color])}
                  data-color={color}
                  style={{ '--swatch': MARKUP_COLORS[color] } as React.CSSProperties}
                  tabIndex={props.brushColor === color || (custom && color === 'red') ? 0 : -1}
                  onKeyDown={(event) => {
                    const next = adjacentBrushColor(color, event.key);
                    if (!next) return;
                    event.preventDefault();
                    props.onBrushColorChange(next);
                    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-color="${next}"]`)?.focus();
                  }}
                  onClick={() => props.onBrushColorChange(color)}
                />
              ))}
            </div>
            <PanelMenu
              picker
              label={t('editor.color.custom')}
              trigger={
                <span
                  className={styles.ring}
                  data-selected={custom || undefined}
                  style={custom ? { '--custom': props.brushColor } as React.CSSProperties : undefined}
                />
              }
            >
              {() => <ColorWheel color={props.brushColor} onChange={props.onBrushColorChange} />}
            </PanelMenu>
          </>
        ) : null}
        <span className={styles.toolDivider} aria-hidden="true" />
        <button type="button" className={styles.iconButton} aria-label={t('editor.undo')} title={t('editor.undo')} disabled={!props.canUndo} onClick={props.onUndo}>
          <Undo2 aria-hidden="true" />
        </button>
        <button type="button" className={styles.iconButton} aria-label={t('editor.redo')} title={t('editor.redo')} disabled={!props.canRedo} onClick={props.onRedo}>
          <Redo2 aria-hidden="true" />
        </button>
        <button type="button" className={styles.iconButton} aria-label={t('editor.clear')} title={t('editor.clear')} disabled={!props.canClear} onClick={props.onClear}>
          <Trash2 aria-hidden="true" />
        </button>
        {props.toolsEnabled && props.showHint ? (
          <span className={styles.toolHint}>{t(props.tool === 'comment' ? 'editor.commentHint' : 'editor.brushHint')}</span>
        ) : null}
        <span className={styles.panelSpacer} />
        {!props.toolsEnabled ? <span className={styles.toolHint}>{t('editor.toolsUnsupported')}</span> : null}
        {props.showDone ? (
          <button type="button" className={styles.textButton} onClick={props.onDone}>
            {t('editor.done')}
          </button>
        ) : null}
      </div>

      <div className={styles.panelPrompt}>
        {props.references.length > 0 ? (
          <ul className={styles.references} aria-label={t('editor.references')}>
            {props.references.map((reference) => (
              <li
                key={reference.key}
                className={styles.reference}
                data-status={reference.unavailable ? 'unavailable' : undefined}
                title={reference.unavailable ? t('generate.input.unavailable', { number: reference.number }) : undefined}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={reference.url} alt="" />
                <span className={styles.referenceNumber} aria-hidden="true">{reference.number}</span>
                {reference.unavailable ? (
                  <>
                    <span className={styles.referenceFail} aria-hidden="true">!</span>
                    <span className="sr-only">{t('generate.input.unavailable', { number: reference.number })}</span>
                  </>
                ) : null}
                <button
                  type="button"
                  aria-label={t('editor.removeReference', { number: reference.number })}
                  title={t('editor.removeReference', { number: reference.number })}
                  onClick={() => props.onRemoveReference(reference.key)}
                >
                  <X aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <textarea
          ref={promptRef}
          rows={1}
          value={props.prompt}
          aria-label={t('generate.promptLabel')}
          placeholder={t('editor.promptPlaceholder')}
          onChange={(event) => props.onPromptChange(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
        />
      </div>

      <div className={styles.panelRow}>
        <PanelMenu label={t('editor.models')} trigger={<>{modelLabel}<ChevronDown aria-hidden="true" /></>}>
          {() =>
            props.models.length === 0 ? (
              <p className={styles.menuEmpty}>{t('generate.noImageModels')}</p>
            ) : (
              props.models.map((model) => {
                const key = modelKey(model);
                const locked = props.hasAnnotations && !model.regionControl;
                return (
                  <MenuOption
                    key={key}
                    selected={props.selectedKeys.has(key)}
                    disabled={locked}
                    title={locked ? t('generate.annotationUnsupportedModel') : undefined}
                    onSelect={() => props.onToggleModel(key)}
                  >
                    <span className={styles.menuText}>
                      {model.displayName}
                      <small>{model.providerName}</small>
                    </span>
                    {model.regionControl ? (
                      <Crosshair className={styles.regionMark} aria-label={t('editor.regionControl')} />
                    ) : null}
                  </MenuOption>
                );
              })
            )
          }
        </PanelMenu>
        {props.maxCount > 0 ? (
          <PanelMenu label={t('editor.countLabel')} trigger={<>{t('editor.count', { count: props.count })}<ChevronDown aria-hidden="true" /></>}>
            {(close) =>
              Array.from({ length: props.maxCount }, (_, index) => index + 1).map((count) => (
                <MenuOption
                  key={count}
                  selected={count === props.count}
                  onSelect={() => {
                    props.onCountChange(count);
                    close();
                  }}
                >
                  {t('editor.count', { count })}
                </MenuOption>
              ))
            }
          </PanelMenu>
        ) : null}
        <PanelMenu label={t('editor.more')} icon trigger={<MoreHorizontal aria-hidden="true" />}>
          {() => (
            <>
              <p className={styles.menuHeading}>{t('generate.aspectRatio')}</p>
              {['', ...props.aspectRatios].map((ratio) => (
                <MenuOption key={ratio || 'follow'} selected={ratio === props.aspectRatio} onSelect={() => props.onAspectRatioChange(ratio)}>
                  {ratio || t('generate.aspectFollowMain')}
                </MenuOption>
              ))}
              {qualityChoices.length > 0 ? (
                <>
                  <p className={styles.menuHeading}>{t('generate.quality')}</p>
                  {qualityChoices.map((option) => (
                    <MenuOption key={option || 'default'} selected={option === props.quality} onSelect={() => props.onQualityChange(option)}>
                      {t(QUALITY_LABELS[option] ?? 'generate.qualityOption.auto')}
                    </MenuOption>
                  ))}
                </>
              ) : null}
            </>
          )}
        </PanelMenu>
        <span className={styles.panelSpacer} />
        {props.error ? <span className={styles.panelError} role="alert">{props.error}</span> : null}
        <span className={styles.submit}>
          <Button
            type="button"
            size="sm"
            aria-disabled={props.blockReason ? true : undefined}
            aria-describedby={props.blockReason ? reasonId : undefined}
            disabled={props.submitting}
            onClick={submit}
          >
            {t(props.submitting ? 'generate.submitting' : 'generate.submit')}
          </Button>
          {props.blockReason ? (
            <span id={reasonId} role="tooltip" className={styles.reason}>{props.blockReason}</span>
          ) : null}
        </span>
      </div>
    </section>
  );
}

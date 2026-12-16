'use client';

import { ArrowDown, Check } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useLocale } from '@/components/i18n/locale-provider';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { getDesktopBridge, type UpdateState } from '@/lib/desktop-bridge';
import { formatBytes } from './format-bytes';

export function DesktopUpdateDialog() {
  const pathname = usePathname();
  const { t, locale } = useLocale();
  const [state, setState] = useState<UpdateState>();
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge) return;
    const unsubscribe = bridge.onUpdate(setState);
    void bridge.update('status');
    return unsubscribe;
  }, []);

  const bridge = getDesktopBridge();
  if (!bridge || !state || state.phase === 'idle') return null;
  const { phase, size = 0, received = 0 } = state;
  const percent = size ? Math.floor(received / size * 100) : 0;
  if (!state.visible) {
    if (pathname !== '/' || state.skipped ||
        !['available', 'downloading', 'verifying', 'ready'].includes(phase)) return null;
    const label = t(phase === 'ready' ? 'update.install' : phase === 'available' ? 'update.download' : 'update.title')
      + ' v' + state.version + (phase === 'downloading' ? ' · ' + percent + '%' : '');
    return (
      <button type="button" title={label} aria-label={label}
        className="fixed bottom-[18px] left-[18px] z-30 grid size-8 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm transition-colors hover:bg-[var(--accent-hover)] focus-visible:outline-2 focus-visible:outline-offset-2"
        onClick={() => void bridge.update('check')}>
        {phase === 'downloading' && (
          <svg aria-hidden="true" viewBox="0 0 38 38" className="absolute -inset-[3px] size-[38px] -rotate-90">
            <circle cx="19" cy="19" r="17.5" pathLength="100" fill="none" strokeWidth="2"
              strokeLinecap="round" strokeDasharray={`${percent} 100`} stroke="var(--fg)" />
          </svg>
        )}
        {phase === 'ready' ? <Check size={16} /> : <ArrowDown size={16} />}
      </button>
    );
  }
  const dismiss = () => void bridge.update('dismiss');
  const retry = phase === 'failed' || phase === 'invalid';
  return (
    <Dialog open onOpenChange={open => { if (!open) dismiss(); }}>
      <DialogContent closeLabel={t('common.close')} className="w-[min(92vw,25rem)] gap-4 p-5">
        <div className="grid gap-1 pr-6">
          <DialogTitle>{t('update.title')}</DialogTitle>
          <DialogDescription aria-live="polite">
            {t(`update.${phase}`, { version: state.version ?? '', size: formatBytes(size, locale) })}
          </DialogDescription>
        </div>
        {phase === 'available' && state.notes && (
          <div className="max-h-56 overflow-auto break-words pr-2 text-[12.5px] leading-5 text-[var(--fg-2)]" aria-label={t('update.notes')}>
            {state.notes.split(/\r?\n/).map((line, index) => {
              const text = line.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
              if (/^#{1,6} /.test(text)) {
                return <p key={index} className="mt-3 font-semibold text-[var(--fg)] first:mt-0">{text.replace(/^#+ /, '')}</p>;
              }
              return <p key={index}>{text.replace(/^[-*] /, '• ')}</p>;
            })}
          </div>
        )}
        {phase === 'downloading' && (
          <div className="grid gap-2">
            <div className="flex justify-between text-xs tabular-nums">
              <span>{t('update.progress', { received: formatBytes(received, locale), total: formatBytes(size, locale) })}</span>
              <span className="font-semibold">{percent}%</span>
            </div>
            <div role="progressbar" aria-label={t('update.download')} aria-valuenow={percent}
              className="relative flex h-1 items-center">
              <div className="absolute inset-x-0 h-px bg-[var(--fg-2)]" />
              <div className="relative h-full rounded-full bg-[var(--fg)] motion-safe:transition-[width]"
                style={{ width: percent + '%' }} />
            </div>
          </div>
        )}
        {phase === 'ready' && (
          <p className="text-[13px] leading-5">
            {t(state.platform === 'darwin' ? 'update.mac' : 'update.windows')}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {phase === 'available' && (
            <Button variant="ghost" size="sm" className="mr-auto" onClick={() => void bridge.update('skip')}>
              {t('update.skip')}
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={dismiss}>
            {t(phase === 'downloading' ? 'update.background'
              : phase === 'available' || phase === 'ready' ? 'update.later' : 'common.close')}
          </Button>
          {phase === 'available' && (
            <Button size="sm" onClick={() => void bridge.update('download')}>{t('update.download')}</Button>
          )}
          {phase === 'ready' && (
            <Button size="sm" onClick={() => void bridge.update('install')}>{t('update.install')}</Button>
          )}
          {retry && (
            <Button size="sm" onClick={() => void bridge.update('check')}>{t('common.retry')}</Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

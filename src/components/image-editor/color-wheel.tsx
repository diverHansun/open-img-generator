'use client';

import * as React from 'react';
import { useLocale } from '@/components/i18n/locale-provider';
import { isHexColor, MARKUP_COLORS, type HexColor, type MarkupColor } from '@/lib/image-edit/contract';
import styles from './image-editor.module.css';

type Hsv = { hue: number; saturation: number; value: number };

export function toHsv(color: MarkupColor): Hsv {
  const hex = isHexColor(color) ? color : MARKUP_COLORS[color];
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const value = Math.max(r, g, b);
  const delta = value - Math.min(r, g, b);
  const sector = !delta ? 0 : value === r ? (g - b) / delta
    : value === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return { hue: (sector * 60 + 360) % 360, saturation: value ? delta / value : 0, value };
}

export function toHex({ hue, saturation, value }: Hsv): HexColor {
  const channels = [5, 3, 1].map(offset => {
    const k = (offset + hue / 60) % 6;
    const intensity = value * (1 - saturation * Math.max(0, Math.min(k, 4 - k, 1)));
    return Math.round(intensity * 255).toString(16).padStart(2, '0');
  });
  return `#${channels.join('').toUpperCase()}`;
}

// Hue starts at the top of the conic gradient, saturation increases outwards.
export function wheelPosition(x: number, y: number) {
  return { hue: (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360, saturation: Math.min(1, Math.hypot(x, y)) };
}

export function ColorWheel({ color, onChange }: { color: MarkupColor; onChange: (color: HexColor) => void }) {
  const { t } = useLocale();
  // Keep hue and saturation while dragging the brightness all the way to black.
  const [hsv, setHsv] = React.useState(() => toHsv(color));
  const angle = hsv.hue * Math.PI / 180;
  const update = (patch: Partial<Hsv>) => {
    const next = { ...hsv, ...patch };
    setHsv(next);
    onChange(toHex(next));
  };
  const pick = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    update(wheelPosition(2 * (event.clientX - rect.left) / rect.width - 1,
      2 * (event.clientY - rect.top) / rect.height - 1));
  };
  return (
    <div className={styles.picker}>
      <div
        className={styles.wheel}
        style={{ '--shade': 1 - hsv.value } as React.CSSProperties}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          pick(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(event);
        }}
      >
        <input className="sr-only" type="range" aria-label={t('editor.color.hue')} max={359}
          value={Math.round(hsv.hue) % 360} onChange={event => update({ hue: event.target.valueAsNumber })} />
        <input className="sr-only" type="range" aria-label={t('editor.color.saturation')}
          value={Math.round(hsv.saturation * 100)} onChange={event => update({ saturation: event.target.valueAsNumber / 100 })} />
        <span style={{
          left: `${50 + 50 * hsv.saturation * Math.sin(angle)}%`,
          top: `${50 - 50 * hsv.saturation * Math.cos(angle)}%`,
          backgroundColor: toHex(hsv),
        }} />
      </div>
      <input type="range" className={styles.brightness} aria-label={t('editor.color.brightness')}
        style={{ background: `linear-gradient(to right, black, ${toHex({ ...hsv, value: 1 })})` }}
        max={255} value={Math.round(hsv.value * 255)} onChange={event => update({ value: event.target.valueAsNumber / 255 })} />
    </div>
  );
}

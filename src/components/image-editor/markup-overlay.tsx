import * as React from 'react';

import { ANNOTATION_FORMAT_VERSION, type Annotation } from '@/lib/image-edit/contract';
import { buildMarkupSvg } from '@/lib/image-edit/markup/svg';

import type { ImageSize } from './geometry';

/**
 * The markup layer exactly as the server draws it, scaled over the displayed
 * image. Shared by the editor canvas and the read-only input preview.
 */
export function markupLayer(items: readonly Annotation[], size: ImageSize): string {
  if (items.length === 0) return '';
  const svg = buildMarkupSvg(
    { version: ANNOTATION_FORMAT_VERSION, items: [...items] },
    { width: Math.round(size.width), height: Math.round(size.height) },
  );
  // Keep the drawing, drop the fixed-size root: the overlay supplies a viewBox.
  return svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'));
}

export function MarkupOverlay({
  items,
  size,
  className,
}: {
  items: readonly Annotation[];
  /** Natural pixel size of the image; markers scale with it like the server's. */
  size: ImageSize;
  className?: string;
}) {
  const markup = React.useMemo(() => markupLayer(items, size), [items, size]);
  if (!markup) return null;
  return (
    <svg
      className={className}
      viewBox={`0 0 ${Math.round(size.width)} ${Math.round(size.height)}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      // Generated from numbers and fixed paths only; comments are never part of it.
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}

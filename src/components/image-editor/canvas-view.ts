import type { ImageSize, Rect } from './geometry';

/**
 * Zoom and pan of the editor canvas. In "fit" the image sits whole in the
 * area above the bottom panel; once zoomed it may slide under the panel.
 */
export type CanvasView = { fit: true } | { fit: false; scale: number; panX: number; panY: number };
export type CanvasArea = { width: number; height: number };
/** Space taken by the title row, the version strip and the bottom panel. */
export type CanvasInsets = { top: number; bottom: number; left: number };

export const FIT_VIEW: CanvasView = { fit: true };
export const MIN_SCALE = 0.05;
export const MAX_SCALE = 8;
const MARGIN = 16;

function fitArea(area: CanvasArea, insets: CanvasInsets) {
  const width = Math.max(1, area.width - insets.left - MARGIN * 2);
  const height = Math.max(1, area.height - insets.top - insets.bottom - MARGIN * 2);
  return {
    width,
    height,
    centerX: insets.left + (area.width - insets.left) / 2,
    centerY: insets.top + (area.height - insets.top - insets.bottom) / 2,
  };
}

export function fitScale(size: ImageSize, area: CanvasArea, insets: CanvasInsets): number {
  const box = fitArea(area, insets);
  return Math.min(box.width / size.width, box.height / size.height);
}

export function viewScale(view: CanvasView, size: ImageSize, area: CanvasArea, insets: CanvasInsets): number {
  return view.fit ? fitScale(size, area, insets) : view.scale;
}

/** The displayed image box in canvas coordinates. */
export function imageRect(view: CanvasView, size: ImageSize, area: CanvasArea, insets: CanvasInsets): Rect {
  const box = fitArea(area, insets);
  const scale = viewScale(view, size, area, insets);
  const panX = view.fit ? 0 : view.panX;
  const panY = view.fit ? 0 : view.panY;
  const width = size.width * scale;
  const height = size.height * scale;
  return { left: box.centerX + panX - width / 2, top: box.centerY + panY - height / 2, width, height };
}

/** Zooms so the image point under `anchor` stays under it. */
export function zoomAt(
  view: CanvasView,
  nextScale: number,
  anchor: { x: number; y: number },
  size: ImageSize,
  area: CanvasArea,
  insets: CanvasInsets,
): CanvasView {
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, nextScale));
  const rect = imageRect(view, size, area, insets);
  const current = viewScale(view, size, area, insets);
  const imageX = (anchor.x - rect.left) / current;
  const imageY = (anchor.y - rect.top) / current;
  const box = fitArea(area, insets);
  const left = anchor.x - imageX * scale;
  const top = anchor.y - imageY * scale;
  return {
    fit: false,
    scale,
    panX: left - box.centerX + (size.width * scale) / 2,
    panY: top - box.centerY + (size.height * scale) / 2,
  };
}

export function panBy(
  view: CanvasView,
  dx: number,
  dy: number,
  size: ImageSize,
  area: CanvasArea,
  insets: CanvasInsets,
): CanvasView {
  const scale = viewScale(view, size, area, insets);
  const panX = view.fit ? 0 : view.panX;
  const panY = view.fit ? 0 : view.panY;
  return { fit: false, scale, panX: panX + dx, panY: panY + dy };
}

/** Centred at a given scale, e.g. "100%". */
export function centeredAt(scale: number): CanvasView {
  return { fit: false, scale: Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)), panX: 0, panY: 0 };
}

/**
 * Pinch (ctrl + wheel), ⌘ + wheel and mouse wheels zoom; trackpad scrolling
 * pans. A mouse notch arrives as lines or as one large whole-number step.
 */
export function wheelIntent(event: Pick<WheelEvent, 'ctrlKey' | 'metaKey' | 'deltaMode' | 'deltaX' | 'deltaY'>): 'zoom' | 'pan' {
  if (event.ctrlKey || event.metaKey || event.deltaMode !== 0) return 'zoom';
  return event.deltaX === 0 && Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 50 ? 'zoom' : 'pan';
}

/** One wheel event's zoom factor; line-mode deltas are scaled to pixels. */
export function wheelZoomFactor(event: Pick<WheelEvent, 'deltaMode' | 'deltaY'>): number {
  const pixels = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY;
  return Math.exp(-Math.max(-120, Math.min(120, pixels)) * 0.002);
}

import { describe, expect, it } from 'vitest';

import { FIT_VIEW, fitScale, imageRect, panBy, wheelIntent, wheelZoomFactor, zoomAt } from './canvas-view';

const size = { width: 2000, height: 1000 };
const area = { width: 1232, height: 800 };
const insets = { top: 56, bottom: 200, left: 0 };

describe('editor canvas view', () => {
  it('fits the whole image above the bottom panel', () => {
    const rect = imageRect(FIT_VIEW, size, area, insets);
    // Height decides: (800 − 56 − 200 − 2 × 16) / 1000.
    expect(fitScale(size, area, insets)).toBeCloseTo(0.512);
    expect(rect.top).toBeGreaterThanOrEqual(insets.top);
    expect(rect.top + rect.height).toBeLessThanOrEqual(area.height - insets.bottom);
    expect(rect.left + rect.width / 2).toBeCloseTo(area.width / 2);
  });

  it('keeps the point under the cursor fixed while zooming', () => {
    const anchor = { x: 400, y: 300 };
    const before = imageRect(FIT_VIEW, size, area, insets);
    const imagePoint = (anchor.x - before.left) / before.width;
    const zoomed = zoomAt(FIT_VIEW, 2, anchor, size, area, insets);
    const after = imageRect(zoomed, size, area, insets);
    expect(after.width).toBe(4000);
    expect((anchor.x - after.left) / after.width).toBeCloseTo(imagePoint);
    // Zoomed in, the image may extend under the panel.
    expect(after.top + after.height).toBeGreaterThan(area.height - insets.bottom);
  });

  it('pans by the dragged distance', () => {
    const rect = imageRect(FIT_VIEW, size, area, insets);
    const panned = imageRect(panBy(FIT_VIEW, 30, -10, size, area, insets), size, area, insets);
    expect(panned.left - rect.left).toBeCloseTo(30);
    expect(panned.top - rect.top).toBeCloseTo(-10);
  });

  it('zooms with pinch, ⌘ and mouse wheels and pans with trackpad scrolling', () => {
    const wheel = (patch: Partial<WheelEvent>) => ({ ctrlKey: false, metaKey: false, deltaMode: 0, deltaX: 0, deltaY: 0, ...patch });
    expect(wheelIntent(wheel({ ctrlKey: true, deltaY: 3.5 }))).toBe('zoom');
    expect(wheelIntent(wheel({ deltaMode: 1, deltaY: 3 }))).toBe('zoom');
    expect(wheelIntent(wheel({ deltaY: -120 }))).toBe('zoom');
    expect(wheelIntent(wheel({ deltaY: 100 }))).toBe('zoom');
    expect(wheelIntent(wheel({ deltaY: 12.5 }))).toBe('pan');
    expect(wheelIntent(wheel({ deltaX: 4, deltaY: 60 }))).toBe('pan');
    expect(wheelZoomFactor(wheel({ deltaY: -120 }))).toBeGreaterThan(1);
    expect(wheelZoomFactor(wheel({ deltaY: 100 }))).toBeLessThan(1);
  });
});

// Pure viewport, fit-mode, pinch-zoom and anchored-scroll math for ImageViewer.

export type FitMode = "contain" | "width" | "height";
export type Dimensions = { w: number; h: number };
export type Point = { x: number; y: number };

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 16;
export const VIEWPORT_PADDING = 8;

/** Clamps a zoom factor to safe bounds; falls back to 1 on non-finite input. */
export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

/**
 * Computes the display scale for an image inside a viewport under the chosen fit mode:
 * - "contain": fits the entire image inside width and height without upscaling past 100%.
 * - "width": aligns the image to the available viewport width.
 * - "height": aligns the image to the available viewport height.
 */
export function computeFitScale(
  natural: Dimensions,
  viewport: Dimensions,
  mode: FitMode,
  padding = VIEWPORT_PADDING,
): number {
  if (natural.w <= 0 || natural.h <= 0 || viewport.w <= 0 || viewport.h <= 0) return 1;
  const availW = Math.max(1, viewport.w - padding * 2);
  const availH = Math.max(1, viewport.h - padding * 2);
  if (mode === "width") return clampZoom(availW / natural.w);
  if (mode === "height") return clampZoom(availH / natural.h);
  return clampZoom(Math.min(1, availW / natural.w, availH / natural.h));
}

/** Returns the Euclidean distance and midpoint between two touch points. */
export function pinchMetrics(a: Point, b: Point): { distance: number; midpoint: Point } {
  return {
    distance: Math.hypot(b.x - a.x, b.y - a.y),
    midpoint: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
  };
}

/** Scales `startScale` proportionally to pinch distance changes, clamped to [MIN_ZOOM, MAX_ZOOM]. */
export function computePinchScale(startScale: number, startDistance: number, currentDistance: number): number {
  if (!Number.isFinite(startDistance) || startDistance < 1 || !Number.isFinite(currentDistance) || currentDistance <= 0) {
    return clampZoom(startScale);
  }
  return clampZoom(startScale * (currentDistance / startDistance));
}

/**
 * Chooses the next zoom level on double-click / double-tap:
 * - When manually zoomed, returns null to snap back to the active fit mode.
 * - When fitted down (< 85%), zooms to 100% actual size.
 * - Otherwise zooms in to 2× the current scale.
 */
export function doubleTapTargetScale(currentScale: number, isManualZoom: boolean): number | null {
  if (isManualZoom) return null;
  if (currentScale < 0.85) return 1;
  return clampZoom(currentScale * 2);
}

/** Computes updated scroll offsets so `imagePoint` stays aligned under `viewportPoint` after scaling. */
export function computeAnchoredScroll(
  currentScroll: Point,
  areaOrigin: Point,
  imageOrigin: Point,
  imagePoint: Point,
  viewportPoint: Point,
  nextScale: number,
): Point {
  return {
    x: currentScroll.x + (imageOrigin.x - areaOrigin.x) + imagePoint.x * nextScale - viewportPoint.x,
    y: currentScroll.y + (imageOrigin.y - areaOrigin.y) + imagePoint.y * nextScale - viewportPoint.y,
  };
}

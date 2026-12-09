// Office Viewer — image view: fits by screen/width/height, zooms with touch
// pinch, Cmd/Ctrl+wheel, double-tap/click and keys, pans by dragging, shows a
// checkerboard under transparency, pixel size and folder neighbours.
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowHorizontalIcon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowVerticalIcon,
  FitToScreenIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { t } from "../shared/i18n";
import {
  clampZoom,
  computeAnchoredScroll,
  computeFitScale,
  computePinchScale,
  doubleTapTargetScale,
  pinchMetrics,
  type Dimensions,
  type FitMode,
  type Point,
} from "./viewport.ts";

const CHECKER = {
  backgroundColor: "#ffffff",
  backgroundImage: "conic-gradient(#e5e7eb 25%, #ffffff 0 50%, #e5e7eb 0 75%, #ffffff 0)",
  backgroundSize: "16px 16px",
};

const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_MAX_DIST = 36;
const TAP_MAX_MOVE = 8;

type Anchor = { ix: number; iy: number; vx: number; vy: number };
type MousePan = { pointerId: number; x: number; y: number; left: number; top: number };
type TouchPan = {
  pointerId: number;
  startX: number;
  startY: number;
  left: number;
  top: number;
  downTime: number;
  moved: boolean;
  hadMultiTouch: boolean;
};
type PinchState = { startDistance: number; startScale: number; ix: number; iy: number };

export type ImageViewerHandle = {
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
  fitWidth(): void;
  fitHeight(): void;
  actual(): void;
};

export const ImageViewer = forwardRef<
  ImageViewerHandle,
  { src: string; alt: string; position: { index: number; total: number } | null; onStep: (delta: 1 | -1) => void }
>(function ImageViewer({ src, alt, position, onStep }, ref) {
  const areaRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  // Key loaded dimensions and manual zoom by `src` so a fast blob `onLoad`
  // can never be wiped out by a post-render reset effect.
  const [loaded, setLoaded] = useState<{ src: string; w: number; h: number } | null>(null);
  const [areaSize, setAreaSize] = useState<Dimensions | null>(null);
  const [fitMode, setFitMode] = useState<FitMode>("contain");
  const [zoomState, setZoomState] = useState<{ src: string; value: number } | null>(null);

  const natural: Dimensions | null = loaded?.src === src ? { w: loaded.w, h: loaded.h } : null;
  const zoom = zoomState?.src === src ? zoomState.value : null;
  const fitScale = natural && areaSize ? computeFitScale(natural, areaSize, fitMode) : 1;
  const scale = zoom ?? fitScale;

  const srcRef = useRef(src);
  srcRef.current = src;
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  /** Content point (in image pixels) to keep under the viewport point after a zoom. */
  const anchor = useRef<Anchor | null>(null);
  const resetScrollRef = useRef(false);
  const mousePan = useRef<MousePan | null>(null);
  const activeTouches = useRef<Map<number, Point>>(new Map());
  const touchPan = useRef<TouchPan | null>(null);
  const pinch = useRef<PinchState | null>(null);
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  const lastTouchDoubleTap = useRef(0);

  // Observe the scrollable viewport once so fit scale updates immediately on load and resize.
  useLayoutEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const measure = () => {
      const w = area.clientWidth;
      const h = area.clientHeight;
      if (w <= 0 || h <= 0) return;
      setAreaSize((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  // On image switch, clear active gestures, reset scroll, and sync already-complete images.
  useLayoutEffect(() => {
    anchor.current = null;
    resetScrollRef.current = false;
    mousePan.current = null;
    touchPan.current = null;
    pinch.current = null;
    activeTouches.current.clear();
    lastTap.current = null;

    const area = areaRef.current;
    if (area) {
      area.scrollLeft = 0;
      area.scrollTop = 0;
    }

    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      setLoaded((prev) => (prev?.src === src && prev.w === w && prev.h === h ? prev : { src, w, h }));
    }
  }, [src]);

  const setManualZoom = (value: number | null) => {
    setZoomState(value === null ? null : { src: srcRef.current, value: clampZoom(value) });
  };

  /** Zooms to `next`, keeping the image point under (vx, vy) in place; the viewport centre by default. */
  const zoomTo = (next: number, vx?: number, vy?: number) => {
    const clamped = clampZoom(next);
    const area = areaRef.current;
    const image = imgRef.current;
    if (!area || !image) {
      setManualZoom(clamped);
      return;
    }
    const a = area.getBoundingClientRect();
    const r = image.getBoundingClientRect();
    const px = vx ?? a.left + a.width / 2;
    const py = vy ?? a.top + a.height / 2;
    anchor.current = {
      ix: (px - r.left) / scaleRef.current,
      iy: (py - r.top) / scaleRef.current,
      vx: px - a.left,
      vy: py - a.top,
    };
    setManualZoom(clamped);
  };

  const applyFit = (mode: FitMode) => {
    anchor.current = null;
    resetScrollRef.current = true;
    setFitMode(mode);
    setManualZoom(null);
  };

  const toggleZoomAt = (vx: number, vy: number) => {
    const target = doubleTapTargetScale(scaleRef.current, zoomRef.current !== null);
    if (target === null) {
      anchor.current = null;
      resetScrollRef.current = true;
      setManualZoom(null);
      return;
    }
    zoomTo(target, vx, vy);
  };

  useLayoutEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    if (resetScrollRef.current) {
      resetScrollRef.current = false;
      anchor.current = null;
      area.scrollLeft = 0;
      area.scrollTop = 0;
      return;
    }
    const point = anchor.current;
    const image = imgRef.current;
    anchor.current = null;
    if (!point || !image) return;
    const a = area.getBoundingClientRect();
    const r = image.getBoundingClientRect();
    const nextScroll = computeAnchoredScroll(
      { x: area.scrollLeft, y: area.scrollTop },
      { x: a.left, y: a.top },
      { x: r.left, y: r.top },
      { x: point.ix, y: point.iy },
      { x: point.vx, y: point.vy },
      scale,
    );
    area.scrollLeft = nextScroll.x;
    area.scrollTop = nextScroll.y;
  }, [scale, fitMode, zoom]);

  useImperativeHandle(ref, () => ({
    zoomIn: () => zoomTo(scaleRef.current * 1.25),
    zoomOut: () => zoomTo(scaleRef.current / 1.25),
    fit: () => applyFit("contain"),
    fitWidth: () => applyFit("width"),
    fitHeight: () => applyFit("height"),
    actual: () => zoomTo(1),
  }));

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    // Non-passive listeners stop desktop Ctrl/Cmd+wheel and mobile Safari page pinch-zoom.
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      zoomTo(scaleRef.current * Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY);
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length >= 2) event.preventDefault();
    };
    const preventGesture = (event: Event) => {
      event.preventDefault();
    };
    area.addEventListener("wheel", onWheel, { passive: false });
    area.addEventListener("touchmove", onTouchMove, { passive: false });
    area.addEventListener("gesturestart", preventGesture, { passive: false });
    area.addEventListener("gesturechange", preventGesture, { passive: false });
    return () => {
      area.removeEventListener("wheel", onWheel);
      area.removeEventListener("touchmove", onTouchMove);
      area.removeEventListener("gesturestart", preventGesture);
      area.removeEventListener("gesturechange", preventGesture);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startPinch = () => {
    const image = imgRef.current;
    const points = [...activeTouches.current.values()];
    if (!image || points.length < 2) return;
    const { distance, midpoint } = pinchMetrics(points[0]!, points[1]!);
    const r = image.getBoundingClientRect();
    pinch.current = {
      startDistance: Math.max(distance, 1),
      startScale: scaleRef.current,
      ix: (midpoint.x - r.left) / scaleRef.current,
      iy: (midpoint.y - r.top) / scaleRef.current,
    };
    touchPan.current = null;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const area = areaRef.current;
    if (!area) return;

    if (event.pointerType === "touch") {
      activeTouches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      try {
        area.setPointerCapture(event.pointerId);
      } catch {
        // Ignore if the pointer is already released.
      }
      if (activeTouches.current.size === 1) {
        pinch.current = null;
        touchPan.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          left: area.scrollLeft,
          top: area.scrollTop,
          downTime: Date.now(),
          moved: false,
          hadMultiTouch: false,
        };
      } else if (activeTouches.current.size === 2) {
        startPinch();
      }
      return;
    }

    if (event.button !== 0) return;
    if (area.scrollWidth <= area.clientWidth + 2 && area.scrollHeight <= area.clientHeight + 2) return;
    mousePan.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: area.scrollLeft, top: area.scrollTop };
    try {
      area.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic pointer events without capture support.
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const area = areaRef.current;
    if (!area) return;

    if (event.pointerType === "touch") {
      if (!activeTouches.current.has(event.pointerId)) return;
      activeTouches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (activeTouches.current.size >= 2) {
        if (!pinch.current) startPinch();
        const activePinch = pinch.current;
        const image = imgRef.current;
        if (!activePinch || !image) return;
        const points = [...activeTouches.current.values()];
        const { distance, midpoint } = pinchMetrics(points[0]!, points[1]!);
        const nextScale = computePinchScale(activePinch.startScale, activePinch.startDistance, distance);
        const a = area.getBoundingClientRect();
        const vx = midpoint.x - a.left;
        const vy = midpoint.y - a.top;

        if (Math.abs(nextScale - scaleRef.current) > 1e-4) {
          anchor.current = { ix: activePinch.ix, iy: activePinch.iy, vx, vy };
          setManualZoom(nextScale);
        } else {
          const r = image.getBoundingClientRect();
          const nextScroll = computeAnchoredScroll(
            { x: area.scrollLeft, y: area.scrollTop },
            { x: a.left, y: a.top },
            { x: r.left, y: r.top },
            { x: activePinch.ix, y: activePinch.iy },
            { x: vx, y: vy },
            scaleRef.current,
          );
          area.scrollLeft = nextScroll.x;
          area.scrollTop = nextScroll.y;
        }
        return;
      }

      const pan = touchPan.current;
      if (!pan || pan.pointerId !== event.pointerId) return;
      const dx = event.clientX - pan.startX;
      const dy = event.clientY - pan.startY;
      if (Math.hypot(dx, dy) > TAP_MAX_MOVE) pan.moved = true;
      if (area.scrollWidth > area.clientWidth + 2 || area.scrollHeight > area.clientHeight + 2) {
        area.scrollLeft = pan.left - dx;
        area.scrollTop = pan.top - dy;
      }
      return;
    }

    const pan = mousePan.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    area.scrollLeft = pan.left - (event.clientX - pan.x);
    area.scrollTop = pan.top - (event.clientY - pan.y);
  };

  const endPointer = (event: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const area = areaRef.current;

    if (event.pointerType === "touch") {
      const hadPinch = pinch.current !== null;
      const currentPan = touchPan.current;
      activeTouches.current.delete(event.pointerId);

      if (activeTouches.current.size >= 2) {
        startPinch();
        return;
      }

      pinch.current = null;
      if (activeTouches.current.size === 1 && area) {
        const [remainingId, point] = [...activeTouches.current.entries()][0]!;
        touchPan.current = {
          pointerId: remainingId,
          startX: point.x,
          startY: point.y,
          left: area.scrollLeft,
          top: area.scrollTop,
          downTime: Date.now(),
          moved: true,
          hadMultiTouch: true,
        };
        return;
      }

      touchPan.current = null;
      if (
        !cancelled &&
        !hadPinch &&
        currentPan &&
        currentPan.pointerId === event.pointerId &&
        !currentPan.moved &&
        !currentPan.hadMultiTouch &&
        Date.now() - currentPan.downTime < DOUBLE_TAP_MS
      ) {
        const now = Date.now();
        const prev = lastTap.current;
        if (prev && now - prev.time < DOUBLE_TAP_MS && Math.hypot(event.clientX - prev.x, event.clientY - prev.y) < DOUBLE_TAP_MAX_DIST) {
          lastTap.current = null;
          lastTouchDoubleTap.current = now;
          toggleZoomAt(event.clientX, event.clientY);
        } else {
          lastTap.current = { time: now, x: event.clientX, y: event.clientY };
        }
      }
      return;
    }

    if (mousePan.current?.pointerId === event.pointerId) {
      mousePan.current = null;
    }
  };

  const zoomed = !!(natural && areaSize && (natural.w * scale > areaSize.w + 2 || natural.h * scale > areaSize.h + 2));
  const showDimensions = !!(natural && (!areaSize || areaSize.w >= 460));

  return (
    <div className="relative size-full min-h-0">
      <div
        ref={areaRef}
        className={zoomed ? "size-full cursor-grab overflow-auto active:cursor-grabbing" : "size-full overflow-auto"}
        style={{ touchAction: "none" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => endPointer(event, false)}
        onPointerCancel={(event) => endPointer(event, true)}
        onDoubleClick={(event) => {
          if (Date.now() - lastTouchDoubleTap.current < 500) return;
          toggleZoomAt(event.clientX, event.clientY);
        }}
      >
        <div
          className={natural ? "flex min-h-full min-w-full items-center justify-center p-2" : "flex size-full items-center justify-center p-2"}
          style={natural ? { width: "max-content" } : undefined}
        >
          <img
            key={src}
            ref={imgRef}
            src={src}
            alt={alt}
            draggable={false}
            onLoad={(event) => {
              const img = event.currentTarget;
              const w = img.naturalWidth || img.width || 300;
              const h = img.naturalHeight || img.height || 150;
              setLoaded((prev) => (prev?.src === src && prev.w === w && prev.h === h ? prev : { src, w, h }));
            }}
            className={natural ? "block max-w-none select-none shadow-sm" : "block max-h-full max-w-full object-contain select-none shadow-sm"}
            style={
              natural
                ? {
                    ...CHECKER,
                    width: natural.w * scale,
                    height: natural.h * scale,
                    maxWidth: "none",
                    maxHeight: "none",
                    imageRendering: scale >= 3 ? "pixelated" : undefined,
                  }
                : { ...CHECKER, maxWidth: "100%", maxHeight: "100%" }
            }
          />
        </div>
      </div>

      {position && position.total > 1 ? (
        <>
          <button
            type="button"
            aria-label={t("previousImage")}
            title={`${t("previousImage")} (←)`}
            onClick={() => onStep(-1)}
            className="touch-manipulation absolute left-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-background/80 text-foreground shadow-sm backdrop-blur hover:bg-background"
          >
            <HugeiconsIcon icon={ArrowLeft01Icon} size={18} />
          </button>
          <button
            type="button"
            aria-label={t("nextImage")}
            title={`${t("nextImage")} (→)`}
            onClick={() => onStep(1)}
            className="touch-manipulation absolute right-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-background/80 text-foreground shadow-sm backdrop-blur hover:bg-background"
          >
            <HugeiconsIcon icon={ArrowRight01Icon} size={18} />
          </button>
        </>
      ) : null}

      <div className="touch-manipulation absolute bottom-2 right-2 flex max-w-[calc(100%-1rem)] items-center gap-0.5 rounded-lg border border-border bg-background/90 px-1 py-0.5 text-xs shadow-sm backdrop-blur">
        {position && position.total > 1 ? (
          <span className="shrink-0 px-1.5 tabular-nums text-muted-foreground">
            {position.index + 1} / {position.total}
          </span>
        ) : null}
        {showDimensions ? (
          <span className="shrink-0 px-1.5 tabular-nums text-muted-foreground">
            {natural.w} × {natural.h}
          </span>
        ) : null}
        <span title={`${t("imageFitScreen")} (⌘0)`} className="shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className={cn("size-7", zoom === null && fitMode === "contain" && "bg-accent text-accent-foreground")}
            aria-label={t("imageFitScreen")}
            aria-pressed={zoom === null && fitMode === "contain"}
            onClick={() => applyFit("contain")}
          >
            <HugeiconsIcon icon={FitToScreenIcon} size={15} />
          </Button>
        </span>
        <span title={t("imageFitWidth")} className="shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className={cn("size-7", zoom === null && fitMode === "width" && "bg-accent text-accent-foreground")}
            aria-label={t("imageFitWidth")}
            aria-pressed={zoom === null && fitMode === "width"}
            onClick={() => applyFit("width")}
          >
            <HugeiconsIcon icon={ArrowHorizontalIcon} size={15} />
          </Button>
        </span>
        <span title={t("imageFitHeight")} className="shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className={cn("size-7", zoom === null && fitMode === "height" && "bg-accent text-accent-foreground")}
            aria-label={t("imageFitHeight")}
            aria-pressed={zoom === null && fitMode === "height"}
            onClick={() => applyFit("height")}
          >
            <HugeiconsIcon icon={ArrowVerticalIcon} size={15} />
          </Button>
        </span>
        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-border/80" />
        <span title={`${t("zoomOut")} (⌘−)`} className="shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t("zoomOut")}
            onClick={() => zoomTo(scaleRef.current / 1.25)}
          >
            <HugeiconsIcon icon={ZoomOutIcon} size={15} />
          </Button>
        </span>
        <button
          type="button"
          className="h-7 min-w-10 shrink-0 rounded-md px-1 tabular-nums hover:bg-state-hover"
          title={`${t("zoomFit")} / 100% (⌘0)`}
          onClick={() => (zoom === null ? zoomTo(1) : applyFit(fitMode))}
        >
          {Math.round(scale * 100)}%
        </button>
        <span title={`${t("zoomIn")} (⌘+)`} className="shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t("zoomIn")}
            onClick={() => zoomTo(scaleRef.current * 1.25)}
          >
            <HugeiconsIcon icon={ZoomInIcon} size={15} />
          </Button>
        </span>
      </div>
    </div>
  );
});

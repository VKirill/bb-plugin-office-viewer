import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampZoom,
  computeAnchoredScroll,
  computeFitScale,
  computePinchScale,
  doubleTapTargetScale,
  pinchMetrics,
} from "./viewport.ts";

describe("clampZoom", () => {
  test("clamps within [MIN_ZOOM, MAX_ZOOM] and guards invalid numbers", () => {
    assert.equal(clampZoom(0.001), MIN_ZOOM);
    assert.equal(clampZoom(100), MAX_ZOOM);
    assert.equal(clampZoom(0.5), 0.5);
    assert.equal(clampZoom(0), 1);
    assert.equal(clampZoom(-2), 1);
    assert.equal(clampZoom(Number.NaN), 1);
    assert.equal(clampZoom(Number.POSITIVE_INFINITY), 1);
  });
});

describe("computeFitScale", () => {
  test("contain fits tall mobile screenshot inside phone viewport by height", () => {
    // 1170x2532 screenshot inside 390x700 phone viewport (padding 8 => 374x684)
    const scale = computeFitScale({ w: 1170, h: 2532 }, { w: 390, h: 700 }, "contain");
    assert.ok(Math.abs(scale - 684 / 2532) < 1e-6);
    assert.ok(1170 * scale <= 374 + 1e-6);
    assert.ok(2532 * scale <= 684 + 1e-6);
  });

  test("contain fits wide landscape image inside phone viewport by width", () => {
    const scale = computeFitScale({ w: 1920, h: 1080 }, { w: 390, h: 700 }, "contain");
    assert.ok(Math.abs(scale - 374 / 1920) < 1e-6);
    assert.ok(1920 * scale <= 374 + 1e-6);
    assert.ok(1080 * scale <= 684 + 1e-6);
  });

  test("contain does not upscale small images above 100%", () => {
    assert.equal(computeFitScale({ w: 120, h: 120 }, { w: 390, h: 700 }, "contain"), 1);
  });

  test("width mode aligns image width to available viewport width", () => {
    const tall = computeFitScale({ w: 1170, h: 2532 }, { w: 390, h: 700 }, "width");
    assert.ok(Math.abs(tall - 374 / 1170) < 1e-6);

    const small = computeFitScale({ w: 187, h: 200 }, { w: 390, h: 700 }, "width");
    assert.equal(small, 2);
  });

  test("height mode aligns image height to available viewport height", () => {
    const wide = computeFitScale({ w: 1920, h: 1080 }, { w: 390, h: 700 }, "height");
    assert.ok(Math.abs(wide - 684 / 1080) < 1e-6);

    const small = computeFitScale({ w: 200, h: 342 }, { w: 390, h: 700 }, "height");
    assert.equal(small, 2);
  });

  test("guards zero or degenerate viewport/image dimensions", () => {
    assert.equal(computeFitScale({ w: 0, h: 100 }, { w: 390, h: 700 }, "contain"), 1);
    assert.equal(computeFitScale({ w: 1000, h: 1000 }, { w: 0, h: 0 }, "contain"), 1);
    assert.ok(computeFitScale({ w: 1000, h: 1000 }, { w: 10, h: 10 }, "contain") >= MIN_ZOOM);
  });
});

describe("pinch gestures", () => {
  test("pinchMetrics computes distance and midpoint", () => {
    const { distance, midpoint } = pinchMetrics({ x: 100, y: 200 }, { x: 130, y: 240 });
    assert.equal(distance, 50);
    assert.deepEqual(midpoint, { x: 115, y: 220 });
  });

  test("computePinchScale zooms out and zooms in proportionally with clamping", () => {
    assert.equal(computePinchScale(1, 200, 100), 0.5);
    assert.equal(computePinchScale(0.5, 100, 300), 1.5);
    assert.equal(computePinchScale(0.1, 200, 1), MIN_ZOOM);
    assert.equal(computePinchScale(10, 50, 500), MAX_ZOOM);
    assert.equal(computePinchScale(0.75, 0, 100), 0.75);
  });
});

describe("doubleTapTargetScale", () => {
  test("returns null to restore fit when manually zoomed", () => {
    assert.equal(doubleTapTargetScale(1.5, true), null);
    assert.equal(doubleTapTargetScale(0.2, true), null);
  });

  test("zooms fitted-down images to 100% and near-full images to 2x", () => {
    assert.equal(doubleTapTargetScale(0.3, false), 1);
    assert.equal(doubleTapTargetScale(1, false), 2);
    assert.equal(doubleTapTargetScale(0.9, false), 1.8);
  });
});

describe("computeAnchoredScroll", () => {
  test("keeps anchored image point stationary under the viewport point after zoom", () => {
    const scroll = computeAnchoredScroll(
      { x: 50, y: 100 },
      { x: 10, y: 20 },
      { x: -40, y: -80 },
      { x: 200, y: 300 },
      { x: 150, y: 200 },
      2,
    );
    // imageOrigin - areaOrigin = (-50, -100)
    // x = 50 + (-50) + 400 - 150 = 250
    // y = 100 + (-100) + 600 - 200 = 400
    assert.deepEqual(scroll, { x: 250, y: 400 });
  });
});

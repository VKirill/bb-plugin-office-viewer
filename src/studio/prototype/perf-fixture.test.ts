import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_WIREFRAME_HISTORY, pruneWireframeHistory } from "../../server/wireframe-history.ts";
import { elementRect, snapRectToPeers } from "./canvas-math.ts";
import { buildPerfPage, PERF_FIXTURE_ELEMENT_COUNT, perfFixtureUsesSpatialIndex } from "./perf-fixture.ts";
import { ElementSpatialIndex } from "./spatial-index.ts";

test("perf fixture builds requested element count", () => {
  const page = buildPerfPage(PERF_FIXTURE_ELEMENT_COUNT);
  assert.equal(page.elements.length, PERF_FIXTURE_ELEMENT_COUNT);
});

test("wireframe history pruning keeps last 50 snapshots", () => {
  const entries = Array.from({ length: 55 }, (_, i) => ({ id: `s${i}`, createdAt: i, reason: "save" as const }));
  assert.equal(pruneWireframeHistory(entries).length, MAX_WIREFRAME_HISTORY);
});

test("reusing the snap index checks only nearby peers on a 500-element page", (t) => {
  const { elements } = buildPerfPage(PERF_FIXTURE_ELEMENT_COUNT);
  assert.ok(perfFixtureUsesSpatialIndex(elements.length));
  const moving = elements[Math.floor(elements.length / 2)]!;
  const rect = elementRect(moving);
  const exclude = new Set([moving.id]);
  const index = new ElementSpatialIndex(elements);
  const query = t.mock.method(index, "query");

  const actual = snapRectToPeers(rect, elements, exclude, 8, index);
  assert.deepEqual(actual, snapRectToPeers(rect, elements, exclude, 8));
  assert.ok(actual.guides.length > 0);
  assert.equal(query.mock.callCount(), 1);
  const candidates = query.mock.calls[0]!.result!;
  assert.ok(candidates.length < elements.length / 4, `checked ${candidates.length} of ${elements.length} peers`);
});

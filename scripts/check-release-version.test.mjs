import assert from "node:assert/strict";
import { test } from "node:test";
import { checkReleaseVersion } from "./check-release-version.mjs";

const published = ["v0.8.21", "v0.9.0", "v0.8.19"];

test("rejects a release that BB Git range installs would skip", () => {
  assert.throws(() => checkReleaseVersion("0.8.21", published), /0\.8\.21 must be newer than v0\.9\.0/);
  assert.throws(() => checkReleaseVersion("0.9.0", published), /0\.9\.0 must be newer than v0\.9\.0/);
});

test("accepts a higher stable release, comparing numeric parts", () => {
  assert.equal(checkReleaseVersion("0.9.1", published), "v0.9.0");
  assert.equal(checkReleaseVersion("0.10.0", ["v0.9.99"]), "v0.9.99");
  assert.throws(() => checkReleaseVersion("0.9.2", ["v0.9.10"]), /v0\.9\.10/);
});

test("ignores prereleases and non-release tags when checking a stable release", () => {
  assert.equal(checkReleaseVersion("0.9.1", [...published, "v2.0.0-rc.1", "docs/v2.0.0", "v01.0.0"]), "v0.9.0");
  assert.equal(checkReleaseVersion("0.1.0", []), null);
  assert.throws(() => checkReleaseVersion("0.9.1-rc.1", published), /stable version/);
});

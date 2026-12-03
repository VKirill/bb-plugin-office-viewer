import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { locate, type LocateSdk } from "./locate.ts";

const sdk: LocateSdk = {
  threads: {
    get: async ({ threadId }) => ({ environmentId: threadId === "thr_a" ? "env_a" : null }),
    storageLocation: async ({ threadId }) => ({ hostId: "host_mini", storageRootPath: `/data/${threadId}` }),
  },
  environments: {
    get: async ({ environmentId }) =>
      environmentId === "env_a" ? { hostId: "host_book", path: "/Users/me/Проект" } : { hostId: null, path: null },
  },
  projects: {
    get: async () => ({
      sources: [
        { hostId: "host_mini", path: "/mini/p", isDefault: true },
        { hostId: "host_book", path: "/book/p", isDefault: false },
      ],
    }),
  },
  system: { config: async () => ({ primaryHostId: "host_mini" }) },
};

const base = { threadId: null, environmentId: null, projectId: null };

test("workspace file uses its environment's machine and folder", async () => {
  assert.deepEqual(await locate(sdk, { ...base, kind: "workspace", environmentId: "env_a" }, "docs/a.md"), {
    hostId: "host_book",
    absPath: "/Users/me/Проект/docs/a.md",
    rootPath: "/Users/me/Проект",
    paths: path.posix,
  });
});

test("workspace file without environment resolves through its thread", async () => {
  const where = await locate(sdk, { ...base, kind: "workspace", threadId: "thr_a" }, "a.md");
  assert.equal(where.hostId, "host_book");
});

test("project source honours explicit host", async () => {
  const where = await locate(sdk, { ...base, kind: "workspace", projectId: "p", hostId: "host_book" }, "x.md");
  assert.deepEqual(where, { hostId: "host_book", absPath: "/book/p/x.md", rootPath: "/book/p", paths: path.posix });
});

test("traversal out of workspace is refused", async () => {
  await assert.rejects(locate(sdk, { ...base, kind: "workspace", environmentId: "env_a" }, "../../etc/passwd"));
});

test("Windows thread storage keeps relative files inside the storage folder", async () => {
  const withWindowsStorage: LocateSdk = {
    ...sdk,
    threads: { ...sdk.threads, storageLocation: async () => ({ hostId: "windows", storageRootPath: "C:\\storage" }) },
  };
  const src = { ...base, kind: "thread-storage" as const, threadId: "thread" };
  assert.equal((await locate(withWindowsStorage, src, "files/photo.png")).absPath, "C:\\storage\\files\\photo.png");
  await assert.rejects(locate(withWindowsStorage, src, "../outside/photo.png"), /Path leaves the folder/);
});

test("Windows changed-file paths use the repository root on the same machine", async () => {
  const existing = new Set(["C:\\repo\\.git", "C:\\repo\\shared\\notes.md"]);
  const withWindowsRepo: LocateSdk = {
    ...sdk,
    environments: { get: async () => ({ hostId: "windows", path: "C:\\repo\\apps\\bot" }) },
    hosts: { pathsExist: async ({ hostId, paths }) => {
      assert.equal(hostId, "windows");
      return { existence: Object.fromEntries(paths.map((path) => [path, existing.has(path)])) };
    } },
  };
  const src = { ...base, kind: "workspace" as const, environmentId: "env" };
  assert.equal((await locate(withWindowsRepo, src, "shared/notes.md")).absPath, "C:\\repo\\shared\\notes.md");
});

test("an absolute Windows workspace file must belong to that workspace", async () => {
  const withWindowsWorkspace: LocateSdk = {
    ...sdk,
    environments: { get: async () => ({ hostId: "windows", path: "C:\\work\\album" }) },
  };
  const src = { ...base, kind: "workspace" as const, environmentId: "env" };
  const picture = await locate(withWindowsWorkspace, src, "C:/work/album/photo.png");
  assert.equal(picture.absPath, "C:\\work\\album\\photo.png");
  assert.equal(picture.paths, path.win32);
  await assert.rejects(locate(withWindowsWorkspace, src, "C:/work/other-album/photo.png"), /Path leaves the folder/);
});

test("host file inherits the thread machine, never another", async () => {
  const where = await locate(sdk, { ...base, kind: "host", threadId: "thr_a" }, "/Users/me/AGENTS.md");
  assert.equal(where.hostId, "host_book");
  await assert.rejects(locate(sdk, { ...base, kind: "host", threadId: "thr_a" }, "relative.md"));
});

test("host file without context falls to the primary host", async () => {
  const where = await locate(sdk, { ...base, kind: "host" }, "/tmp/x.md");
  assert.equal(where.hostId, "host_mini");
});

test("thread storage", async () => {
  const where = await locate(sdk, { ...base, kind: "thread-storage", threadId: "thr_s" }, "artifacts/r.md");
  assert.deepEqual(where, { hostId: "host_mini", absPath: "/data/thr_s/artifacts/r.md", rootPath: "/data/thr_s", paths: path.posix });
});

test("changed-file paths relative to an enclosing Git root resolve there", async () => {
  const existing = new Set(["/repo/.git", "/repo/.agents/notes.md", "/repo/apps/bot/README.md"]);
  const withFs: LocateSdk = {
    ...sdk,
    environments: { get: async () => ({ hostId: "host_ovh", path: "/repo/apps/bot" }) },
    hosts: { pathsExist: async ({ paths }) => ({ existence: Object.fromEntries(paths.map((p) => [p, existing.has(p)])) }) },
  };
  const src = { ...base, kind: "workspace" as const, environmentId: "env_bot" };
  assert.deepEqual(await locate(withFs, src, ".agents/notes.md"), { hostId: "host_ovh", absPath: "/repo/.agents/notes.md", rootPath: "/repo/apps/bot", paths: path.posix });
  assert.equal((await locate(withFs, src, "README.md")).absPath, "/repo/apps/bot/README.md");
  assert.equal((await locate(withFs, src, "missing.md")).absPath, "/repo/apps/bot/missing.md");
});

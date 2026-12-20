import assert from "node:assert/strict";
import { test } from "node:test";
import type { BbPluginApi, PluginRpcHandlers } from "@get-bb/plugin-sdk";
import plugin, { type rpcContract } from "../../server.ts";
import type { OpenerSource } from "./locate.ts";

type Sdk = BbPluginApi["sdk"];
type Handlers = PluginRpcHandlers<typeof rpcContract>;
const hostId = "file-machine";
const host: OpenerSource = { kind: "host", hostId, environmentId: null, projectId: null, threadId: null };
const workspace: OpenerSource = { ...host, kind: "workspace", environmentId: "env" };
const storage: OpenerSource = { ...host, kind: "thread-storage", threadId: "thread" };

function fileOpeners(root: string, entries: string[] = [], existing: string[] = []) {
  const previews: Parameters<Sdk["files"]["createPreview"]>[0][] = [];
  const lists: Parameters<Sdk["files"]["list"]>[0][] = [];
  const writes: Parameters<Sdk["files"]["write"]>[0][] = [];
  let handlers: Handlers | undefined;
  plugin({
    events: { on() {} },
    http: { route() {} },
    log: { info() {} },
    rpc: { register(_contract: typeof rpcContract, implementation: Handlers) { handlers = implementation; } },
    sdk: {
      environments: { get: async () => ({ hostId, path: root }) },
      threads: { storageLocation: async () => ({ hostId, storageRootPath: root }) },
      hosts: {
        get: async () => ({ name: "File machine" }),
        directory: async ({ hostId: requested }: { hostId: string }) => {
          assert.equal(requested, hostId);
          return { directory: root };
        },
        pathsExist: async ({ paths }: { paths: string[] }) => ({
          existence: Object.fromEntries(paths.map((path) => [path, existing.includes(path)])),
        }),
      },
      files: {
        createPreview: async (args: (typeof previews)[number]) => { previews.push(args); return { baseUrl: "/preview/id" }; },
        list: async (args: (typeof lists)[number]) => { lists.push(args); return { files: entries.map((path) => ({ path })) }; },
        write: async (args: (typeof writes)[number]) => { writes.push(args); },
      },
    },
  } as unknown as BbPluginApi);
  assert.ok(handlers);
  return { handlers, previews, lists, writes };
}

for (const { source, root, path, absPath } of [
  { source: host, root: "C:\\", path: "C:/Report 1.pdf", absPath: "C:\\Report 1.pdf" },
  { source: storage, root: "C:\\Chat Files", path: "Отчёт 1.pdf", absPath: "C:\\Chat Files\\Отчёт 1.pdf" },
  { source: workspace, root: "C:\\Pictures", path: "Кадр 1.png", absPath: "C:\\Pictures\\Кадр 1.png" },
  { source: workspace, root: "\\\\server\\share\\Docs", path: "Отчёт 1.pdf", absPath: "\\\\server\\share\\Docs\\Отчёт 1.pdf" },
  { source: host, root: "\\\\fileserver\\shared\\", path: "//fileserver/shared/Отчёт 1.pdf", absPath: "\\\\fileserver\\shared\\Отчёт 1.pdf" },
  { source: host, root: "\\\\fileserver\\shared\\Pics", path: "/\\fileserver/shared\\Pics/Кадр.png", absPath: "\\\\fileserver\\shared\\Pics\\Кадр.png" },
  { source: host, root: "/", path: "/Report 1.pdf", absPath: "/Report 1.pdf" },
  { source: host, root: "/var/tmp", path: "//var/tmp/Report 1.pdf", absPath: "/var/tmp/Report 1.pdf" },
  { source: host, root: "/home/me", path: "/home/me/Some\\name.pdf", absPath: "/home/me/Some\\name.pdf" },
]) {
  test(`open previews only the containing folder (${source.kind}, ${root})`, async () => {
    const { handlers, previews } = fileOpeners(root, [], [absPath]);
    const result = await handlers.open({ path, source });
    assert.equal(result.absPath, absPath);
    assert.equal(result.hostId, hostId);
    assert.deepEqual(previews, [{ hostId, rootPath: root, ttlMs: 600_000 }]);
    const name = absPath.slice(root.length).replace(/^[\\/]/, "");
    assert.equal(result.url, `/preview/id/${encodeURIComponent(name)}`);
  });
}

test("lists only direct neighbours on the owning Windows machine", async () => {
  const root = "C:\\Images";
  const { handlers, lists } = fileOpeners(root, [
    "c:/images/shot10.png", "shot2.png", "Nested\\shot.png", "Nested/other.png", "C:\\Elsewhere\\shot.png",
  ]);
  assert.deepEqual(await handlers.siblings({ source: workspace, path: "shot2.png" }), { names: ["shot2.png", "shot10.png"] });
  assert.deepEqual(lists, [{ hostId, path: root, limit: 5000, includeHidden: false }]);
});

test("saves and overwrites edited images next to the original at a Windows drive root", async () => {
  const root = "C:\\";
  const original = `${root}Кадр.png`;
  const { handlers, writes } = fileOpeners(root, [], [original]);
  const input = { source: host, path: original, name: "Кадр.png", base64: "eA==" };
  assert.deepEqual(await handlers.writeImage({ ...input, overwrite: false }), {
    name: "Кадр-2.png", absPath: `${root}Кадр-2.png`, sizeBytes: 1,
  });
  assert.deepEqual(await handlers.writeImage({ ...input, overwrite: true }), { name: "Кадр.png", absPath: original, sizeBytes: 1 });
  assert.deepEqual(writes.map(({ hostId, path }) => ({ hostId, path })), [
    { hostId, path: `${root}Кадр-2.png` }, { hostId, path: original },
  ]);
});

test("refuses non-filename edits without writing on Windows", async () => {
  const { handlers, writes } = fileOpeners("C:\\Images");
  const input = { source: workspace, path: "shot.png", base64: "eA==", overwrite: true };
  await assert.rejects(async () => handlers.writeImage({ ...input, name: "folder\\shot.png" }), /Invalid file name/);
  await assert.rejects(async () => handlers.writeImage({ ...input, name: "shot.png ", locale: "ru" }), /Некорректное имя файла/);
  assert.deepEqual(writes, []);
});

// Resolves a fileOpener source to a concrete machine and absolute path.
// Every file is read from the machine that owns its thread, environment,
// project source or storage; there is no fallback to another computer.
import path from "node:path";
import { hasWindowsRoot } from "../shared/file-path.ts";

export type OpenerSource = {
  kind: "host" | "thread-storage" | "workspace";
  threadId: string | null;
  environmentId: string | null;
  projectId: string | null;
  hostId?: string | null;
};

export type Location = {
  hostId: string;
  /** Absolute path on `hostId`. */
  absPath: string;
  /** Directory relative links resolve against when they stay inside it. */
  rootPath: string | null;
};

/** Path operations for the owning host, selected once by locate. */
type LocatedFile = Location & { paths: typeof path };

/** The subset of bb.sdk this module needs; kept narrow for tests. */
export type LocateSdk = {
  threads: {
    get(args: { threadId: string }): Promise<{ environmentId?: string | null }>;
    storageLocation(args: { threadId: string }): Promise<{ hostId: string; storageRootPath: string }>;
  };
  environments: {
    get(args: { environmentId: string }): Promise<{ hostId?: string | null; path?: string | null }>;
  };
  projects: {
    get(args: { projectId: string }): Promise<{ sources: { hostId: string; path: string; isDefault: boolean }[] }>;
  };
  system: { config(): Promise<{ primaryHostId?: string | null }> };
  hosts?: {
    pathsExist(args: { hostId: string; paths: string[] }): Promise<{ existence: Record<string, boolean> }>;
    directory?(args: { hostId: string }): Promise<{ directory: string }>;
  };
};

export class LocateError extends Error {}

export type Lang = "en" | "ru";
const say = (lang: Lang, en: string, ru: string) => (lang === "ru" ? ru : en);

async function hostFilePaths(sdk: LocateSdk, hostId: string, hint: string, lang: Lang): Promise<typeof path> {
  if (hasWindowsRoot(hint)) return path.win32;
  // A slash-based UNC path can also spell a valid POSIX path. Disambiguate on the owning host.
  if (!/^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/.test(hint)) return path.posix;
  const listing = await sdk.hosts?.directory?.({ hostId }).catch(() => null);
  if (!listing) throw new LocateError(say(lang, "Couldn't determine the file machine's path format.", "Не удалось определить формат путей на машине файла."));
  return hasWindowsRoot(listing.directory) ? path.win32 : path.posix;
}

export function imageWritePaths(where: LocatedFile, name: string, overwrite: boolean, lang: Lang): [string, ...string[]] {
  const { paths, absPath } = where;
  if (name.startsWith(".") || paths.basename(name) !== name || /[\u0000-\u001f]/.test(name) ||
    (paths === path.win32 && (/[<>:"|?*]|[. ]$/.test(name)))) {
    throw new LocateError(say(lang, "Invalid file name.", "Некорректное имя файла."));
  }
  const dir = paths.dirname(absPath);
  const target = paths.join(dir, name);
  if (overwrite) return [target];
  const { name: stem, ext } = paths.parse(name);
  return [target, ...Array.from({ length: 98 }, (_, i) => paths.join(dir, `${stem}-${i + 2}${ext}`))];
}

export function cleanRelative(input: string, lang: Lang = "en"): string {
  if (/[\u0000-\u001f]/.test(input)) throw new LocateError(say(lang, "Invalid file path.", "Некорректный путь файла."));
  return input;
}

/** Joins `relative` under `root`, refusing lexical escape. */
export function within(root: string, relative: string, lang: Lang = "en", paths = path): string {
  const absolute = paths.resolve(root, relative);
  const rel = paths.relative(root, absolute);
  if (rel === ".." || rel.startsWith(`..${paths.sep}`) || paths.isAbsolute(rel)) {
    throw new LocateError(say(lang, `Path leaves the folder: ${relative}`, `Путь выходит за пределы папки: ${relative}`));
  }
  return absolute;
}

async function environmentRoot(sdk: LocateSdk, environmentId: string, lang: Lang) {
  const env = await sdk.environments.get({ environmentId });
  if (!env.hostId || !env.path) throw new LocateError(say(lang, "The thread environment is unavailable: unknown machine or folder.", "Окружение треда недоступно: неизвестны машина или папка."));
  return { hostId: env.hostId, root: env.path };
}

async function threadRoot(sdk: LocateSdk, threadId: string, lang: Lang) {
  const thread = await sdk.threads.get({ threadId });
  if (!thread.environmentId) throw new LocateError(say(lang, "The thread has no environment; the file's machine is unknown.", "У треда нет окружения, машина файла неизвестна."));
  return environmentRoot(sdk, thread.environmentId, lang);
}

/**
 * BB lists changed files relative to the Git repository root, which can sit
 * above a thread opened in a subfolder (e.g. repo/apps/bot). When the path is
 * missing under the workspace, use the same path under the nearest enclosing
 * repository root on the same machine.
 */
async function preferRepoRoot(sdk: LocateSdk, hostId: string, root: string, target: string, primary: string, lang: Lang, paths: typeof path): Promise<string> {
  if (!sdk.hosts) return primary;
  const ancestors: string[] = [];
  for (let dir = paths.dirname(root); dir !== paths.dirname(dir); dir = paths.dirname(dir)) ancestors.push(dir);
  if (ancestors.length === 0) return primary;
  const probes = [primary, ...ancestors.map((dir) => paths.join(dir, ".git"))];
  const { existence } = await sdk.hosts.pathsExist({ hostId, paths: probes }).catch(() => ({ existence: {} as Record<string, boolean> }));
  if (existence[primary] !== false) return primary;
  const repo = ancestors.find((dir) => existence[paths.join(dir, ".git")]);
  if (!repo) return primary;
  const candidate = within(repo, target, lang, paths);
  const check = await sdk.hosts.pathsExist({ hostId, paths: [candidate] }).catch(() => null);
  return check?.existence[candidate] ? candidate : primary;
}

export async function locate(sdk: LocateSdk, source: OpenerSource, filePath: string, lang: Lang = "en"): Promise<LocatedFile> {
  const target = cleanRelative(filePath, lang);
  switch (source.kind) {
    case "thread-storage": {
      if (!source.threadId) throw new LocateError(say(lang, "A thread is required for a thread-storage file.", "Для файла из хранилища треда нужен тред."));
      const storage = await sdk.threads.storageLocation({ threadId: source.threadId });
      const paths = await hostFilePaths(sdk, storage.hostId, storage.storageRootPath, lang);
      return { hostId: storage.hostId, absPath: within(storage.storageRootPath, target, lang, paths), rootPath: storage.storageRootPath, paths };
    }
    case "workspace": {
      let resolved: { hostId: string; root: string } | null = null;
      if (source.environmentId) resolved = await environmentRoot(sdk, source.environmentId, lang);
      else if (source.threadId) resolved = await threadRoot(sdk, source.threadId, lang);
      else if (source.projectId) {
        const project = await sdk.projects.get({ projectId: source.projectId });
        const match = source.hostId
          ? project.sources.find((s) => s.hostId === source.hostId)
          : project.sources.find((s) => s.isDefault) ?? project.sources[0];
        if (match) resolved = { hostId: match.hostId, root: match.path };
      }
      if (!resolved) throw new LocateError(say(lang, "Couldn't determine the project folder for the file.", "Не удалось определить папку проекта для файла."));
      const { hostId, root } = resolved;
      if (source.hostId && source.hostId !== hostId) {
        throw new LocateError(say(lang, "The selected machine does not own the project folder.", "Папка проекта находится не на выбранной машине."));
      }
      const paths = await hostFilePaths(sdk, hostId, root, lang);
      const primary = within(root, target, lang, paths);
      const absPath = paths.isAbsolute(target)
        ? primary
        : await preferRepoRoot(sdk, hostId, root, target, primary, lang, paths);
      return { hostId, absPath, rootPath: root, paths };
    }
    case "host": {
      let hostId = source.hostId ?? null;
      let rootPath: string | null = null;
      if (source.environmentId) {
        const env = await environmentRoot(sdk, source.environmentId, lang);
        hostId ??= env.hostId;
        if (hostId === env.hostId) rootPath = env.root;
      } else if (source.threadId) {
        const env = await threadRoot(sdk, source.threadId, lang);
        hostId ??= env.hostId;
        if (hostId === env.hostId) rootPath = env.root;
      }
      hostId ??= (await sdk.system.config()).primaryHostId ?? null;
      if (!hostId) throw new LocateError(say(lang, "The file's machine is unknown.", "Машина файла неизвестна."));
      const paths = await hostFilePaths(sdk, hostId, rootPath ?? target, lang);
      const absPath = paths.normalize(target);
      if (!paths.isAbsolute(absPath) || (paths === path.win32 && !hasWindowsRoot(absPath))) {
        throw new LocateError(say(lang, `Expected an absolute path: ${target}`, `Ожидался абсолютный путь: ${target}`));
      }
      return { hostId, absPath, rootPath, paths };
    }
  }
}

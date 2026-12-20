import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parts(version) {
  return typeof version === "string" ? stableVersion.exec(version)?.slice(1).map(BigInt) : undefined;
}

function compare(left, right) {
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

export function checkReleaseVersion(version, tags) {
  const candidate = parts(version);
  if (!candidate) throw new Error("package.json must use a stable version (X.Y.Z).");

  let highest;
  for (const tag of tags) {
    if (!tag.startsWith("v")) continue;
    const tagged = parts(tag.slice(1));
    if (tagged && (!highest || compare(tagged, highest.parts) > 0)) highest = { tag, parts: tagged };
  }

  if (highest && compare(candidate, highest.parts) <= 0) {
    throw new Error(`${version} must be newer than ${highest.tag}, the highest stable tag on origin.`);
  }
  return highest?.tag ?? null;
}

function remoteTags() {
  try {
    const output = execFileSync("git", ["ls-remote", "--tags", "--refs", "origin"], {
      encoding: "utf8",
      timeout: 30_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return output.split(/\r?\n/).flatMap((line) => {
      const match = /\trefs\/tags\/(.+)$/.exec(line);
      return match ? [match[1]] : [];
    });
  } catch {
    throw new Error("Could not read release tags from origin. Check Git access and retry before tagging.");
  }
}

if (import.meta.main) {
  try {
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const previous = checkReleaseVersion(version, remoteTags());
    console.log(`[FIX:10] ${version} passes the release check (${previous ?? "no stable tag on origin"}).`);
  } catch (error) {
    console.error(`[FIX:10] ${error.message}`);
    process.exitCode = 1;
  }
}

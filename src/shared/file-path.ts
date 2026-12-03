/** A drive-qualified path or a UNC share, using either Windows path separator. */
export function hasWindowsRoot(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) || /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/.test(path);
}

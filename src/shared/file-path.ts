/** A drive-qualified path or a UNC share with a native leading delimiter. */
export function hasWindowsRoot(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\/]+[\\/]+[^\\/]+/.test(path);
}

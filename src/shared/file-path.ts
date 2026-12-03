/** A drive-qualified path or native UNC path; a POSIX path may contain backslashes. */
export function hasWindowsRoot(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(path);
}

// Paths of the case file. On Windows one file has several forms: watchFolder reports
// "\\?\C:\dir\run.json", an agent in Git Bash passes "/c/dir/run.json", others "C:\dir\run.json".
// They are brought to one form, "C:/dir/run.json", before they are compared or used.
// On every other platform a path is left exactly as given (a backslash is a legal filename
// character on macOS and Linux), so the mod behaves there as it always has.

export function normalizePath(path, platform) {
  if (platform !== "windows") return path;
  return path
    .replace(/\\/g, "/")
    .replace(/^\/\/\?\/UNC\//i, "//")
    .replace(/^\/\/\?\//, "")
    .replace(/^\/([a-zA-Z])(?=\/|$)/, "$1:")
    .replace(/^([a-z]):/, (_m, drive) => `${drive.toUpperCase()}:`);
}

// Windows file names ignore letter case, so its paths are compared without it.
export function samePath(a, b, platform) {
  if (platform !== "windows") return a === b;
  return normalizePath(a, platform).toLowerCase() === normalizePath(b, platform).toLowerCase();
}

export function folderOf(path) {
  const i = path.lastIndexOf("/");
  const dir = i > 0 ? path.slice(0, i) : "/";
  return /^[A-Za-z]:$/.test(dir) ? `${dir}/` : dir;
}

// Whether a watchFolder report concerns the case file: the file itself, or its folder.
export function touches(changed, file, dir, platform) {
  return changed.some((p) => samePath(p, file, platform) || samePath(p, dir, platform));
}

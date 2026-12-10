import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePath, samePath, folderOf, touches } from "../mods/test-run/paths.js";

// The forms Herdr and shells give for one file on Windows. watchFolder reports the first
// (seen on herdr-app, Windows 11, 2026-12-11); Git Bash's $PWD gives the last.
const WINDOWS_FORMS = [
  "\\\\?\\C:\\Users\\me\\proj\\.test-run\\run.json",
  "C:\\Users\\me\\proj\\.test-run\\run.json",
  "c:/Users/me/proj/.test-run/run.json",
  "C:/Users/me/proj/.test-run/run.json",
  "/c/Users/me/proj/.test-run/run.json",
];

test("on Windows every form of a path becomes one: forward slashes, upper-case drive", () => {
  for (const p of WINDOWS_FORMS) assert.equal(normalizePath(p, "windows"), "C:/Users/me/proj/.test-run/run.json", p);
  assert.equal(normalizePath("\\\\?\\UNC\\server\\share\\run.json", "windows"), "//server/share/run.json");
  assert.equal(normalizePath("\\\\server\\share\\run.json", "windows"), "//server/share/run.json");
  assert.equal(normalizePath("/c", "windows"), "C:");
  // Not a drive: a longer first segment stays as it is.
  assert.equal(normalizePath("/cd/run.json", "windows"), "/cd/run.json");
});

test("on macOS and Linux, and with no platform (herdr-app check), a path is returned untouched", () => {
  const paths = [
    "/Users/me/proj/.test-run/run.json",
    "/Users/me/odd\\name.json", // a backslash is a legal filename character there
    "/c/Users/me/run.json", // a real folder named "c", not a drive
    "\\\\?\\C:\\x",
    "C:\\x",
  ];
  for (const platform of ["macos", "linux", null, undefined]) {
    for (const p of paths) assert.equal(normalizePath(p, platform), p, `${platform}: ${p}`);
  }
});

test("samePath: Windows ignores the form and letter case; elsewhere only identical paths match", () => {
  assert.ok(samePath(WINDOWS_FORMS[0], "/c/users/ME/proj/.test-run/run.json", "windows"));
  assert.ok(!samePath(WINDOWS_FORMS[0], "C:/Users/me/proj/.test-run/other.json", "windows"));
  assert.ok(samePath("/Users/me/run.json", "/Users/me/run.json", "macos"));
  assert.ok(!samePath("/Users/me/Run.json", "/Users/me/run.json", "macos"));
  assert.ok(!samePath("/Users/me\\run.json", "/Users/me/run.json", "macos"));
});

test("folderOf: the folder before the last slash, a drive root kept as a root", () => {
  assert.equal(folderOf("/Users/me/run.json"), "/Users/me");
  assert.equal(folderOf("/run.json"), "/");
  assert.equal(folderOf("C:/Users/me/run.json"), "C:/Users/me");
  assert.equal(folderOf("C:/run.json"), "C:/");
});

test("touches: a change to the file or to its folder (Windows may report only the folder)", () => {
  const file = "C:/Users/me/proj/.test-run/run.json";
  const dir = "C:/Users/me/proj/.test-run";
  assert.ok(touches([WINDOWS_FORMS[0]], file, dir, "windows"));
  assert.ok(touches(["\\\\?\\C:\\Users\\me\\proj\\.test-run"], file, dir, "windows"));
  assert.ok(!touches(["\\\\?\\C:\\Users\\me\\proj\\.test-run\\run.tmp"], file, dir, "windows"));
  // macOS: exactly the comparison the mod made before.
  assert.ok(touches(["/Users/me/.test-run/run.json"], "/Users/me/.test-run/run.json", "/Users/me/.test-run", "macos"));
  assert.ok(touches(["/Users/me/.test-run"], "/Users/me/.test-run/run.json", "/Users/me/.test-run", "macos"));
  assert.ok(!touches(["/Users/me/.test-run/run.tmp"], "/Users/me/.test-run/run.json", "/Users/me/.test-run", "macos"));
});

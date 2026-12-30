// Finding a folder to add as a project: the browser cannot give a page the path of a folder, so the office lists them.

import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

const MAX_FOLDERS = 500;

/** A message fit to show to the user. */
export class FolderError extends Error {}

export interface FolderList {
  path: string;
  /** missing at the top of a drive */
  parent?: string;
  /** `project` marks folders with a git repository in them */
  folders: { name: string; path: string; project: boolean }[];
}

const isFolder = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** Full path of an existing folder, from what a person typed or pasted. */
export function resolveFolder(input: string): string {
  const text = input.trim().replace(/^"(.*)"$/, "$1"); // Windows' "Copy as path" adds quotes
  const path = /^~(?=$|[\\/])/.test(text) ? join(homedir(), text.slice(1)) : text;
  if (!isAbsolute(path)) throw new FolderError("Type the full path of the folder");
  if (!isFolder(path)) throw new FolderError("There is no folder at this path");
  return resolve(path);
}

/** Folders inside a folder, by name. Hidden ones are left out. */
export function listFolders(input?: string): FolderList {
  const path = resolveFolder(input || homedir());
  let entries;
  try {
    entries = readdirSync(path, { withFileTypes: true });
  } catch {
    throw new FolderError("This folder cannot be opened");
  }
  const folders = entries
    .filter((e) => !e.name.startsWith(".") && (e.isDirectory() || (e.isSymbolicLink() && isFolder(join(path, e.name)))))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .slice(0, MAX_FOLDERS)
    .map((name) => ({ name, path: join(path, name), project: existsSync(join(path, name, ".git")) }));
  const parent = dirname(path);
  return { path, parent: parent === path ? undefined : parent, folders };
}

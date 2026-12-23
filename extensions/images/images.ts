// Finds image files named in what the user typed. Pasting an image (Ctrl+V) or dragging one
// into the terminal leaves only its path in the message; the image itself has to be attached.

import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { realPath } from "../shared/paths.ts";

const EXT = "(?:png|jpe?g|gif|webp)";
const END = `(?=$|[\\s,;:!?)\\]]|\\.(?:\\s|$))`;

interface Shapes {
  quoted: RegExp;
  bare: RegExp;
  line: RegExp;
  /** A bare path as the file system names it. */
  plain(raw: string): string;
}

/** Unix: absolute or "~" paths; a backslash escapes the next character (a space in a dragged path). */
const UNIX: Shapes = {
  quoted: new RegExp(`(?<![^\\s(])(['"])((?:~|/)[^'"\\n]*?\\.${EXT})\\1`, "gi"),
  bare: new RegExp(`(?<![^\\s(])(?:~|/)(?:\\\\.|[^\\s\\\\'"])*?\\.${EXT}${END}`, "gi"),
  line: new RegExp(`^(?:~|/).*\\.${EXT}$`, "i"),
  plain: (raw) => raw.replace(/\\(.)/g, "$1"),
};

/** Windows: drive paths (C:\\ or C:/) and "~"; a backslash is a separator, never an escape. */
const START = "(?:[A-Za-z]:[\\\\/]|~[\\\\/])";
const WINDOWS: Shapes = {
  quoted: new RegExp(`(?<![^\\s(])(['"])(${START}[^'"\\n]*?\\.${EXT})\\1`, "gi"),
  bare: new RegExp(`(?<![^\\s(])${START}[^\\s'"]*?\\.${EXT}${END}`, "gi"),
  line: new RegExp(`^${START}.*\\.${EXT}$`, "i"),
  plain: (raw) => raw,
};

/** The file Pi writes in the temp folder when an image is pasted from the clipboard. */
export const CLIPBOARD_FILE = /^pi-clipboard-[0-9a-f-]{36}\.[a-z0-9]+$/i;

/** A file Pi wrote on paste: named like one, and sitting in the temp folder itself. */
export function isPastedFile(path: string): boolean {
  return CLIPBOARD_FILE.test(basename(path)) && realPath(dirname(path)) === realPath(tmpdir());
}

export interface NamedImage {
  /** The text as typed, quotes and escapes included. */
  raw: string;
  path: string;
}

function expand(path: string): string {
  return path === "~" || /^~[\\/]/.test(path) ? join(homedir(), path.slice(1)) : path;
}

/**
 * Image paths in the text, in the order they appear. Only absolute and "~" paths count (on
 * Windows, drive paths): that is
 * what a paste or a drag produces. `exists` decides between readings, since a dragged path may
 * hold spaces (a whole line), be quoted, or have its spaces escaped with a backslash.
 */
export function imagesNamedIn(text: string, exists: (path: string) => boolean, windows = process.platform === "win32"): NamedImage[] {
  const shapes = windows ? WINDOWS : UNIX;
  const found: (NamedImage & { at: number })[] = [];
  const taken = (at: number, length: number) => found.some((f) => at < f.at + f.raw.length && f.at < at + length);
  const add = (at: number, raw: string, path: string) => {
    const full = expand(path);
    if (!taken(at, raw.length) && exists(full)) found.push({ at, raw, path: full });
  };

  let offset = 0;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (shapes.line.test(trimmed)) add(offset + line.indexOf(trimmed), trimmed, trimmed);
    offset += line.length + 1;
  }
  for (const m of text.matchAll(shapes.quoted)) add(m.index, m[0], m[2] ?? "");
  for (const m of text.matchAll(shapes.bare)) add(m.index, m[0], shapes.plain(m[0]));
  return found.sort((a, b) => a.at - b.at).map(({ raw, path }) => ({ raw, path }));
}

/** The image type by its first bytes, or undefined when it is not one a model takes. */
export function imageType(head: Uint8Array): string | undefined {
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
  if (head[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return undefined;
}

/** What the model is told when images arrive with no words. */
export const NO_QUESTION = "The user sent this with no question. Say briefly what it shows, then ask what they want done with it.";

/**
 * The message with each attached path replaced by a short marker. A pasted image's temp path
 * says nothing, so it is dropped; a dragged file keeps its path, which the user may refer to.
 */
export function withMarkers(text: string, attached: readonly NamedImage[], isTemp: (path: string) => boolean): string {
  let out = text;
  attached.forEach((image, i) => {
    out = out.replace(image.raw, isTemp(image.path) ? `[image ${i + 1}]` : `[image ${i + 1}: ${image.path}]`);
  });
  return out;
}

/** Whether anything besides image markers is left: a question, an instruction, any word. */
export function hasWords(text: string): boolean {
  return text.replace(/\[image \d+(: [^\]\n]*)?\]/g, "").trim().length > 0;
}

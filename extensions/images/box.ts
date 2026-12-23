// The input box shows a short marker for a pasted or dragged image instead of its path.
// The box remembers which file each marker stands for until the message is sent.

import { closeSync, openSync, readSync, statSync } from "node:fs";
import { basename } from "node:path";
import { imagesNamedIn, imageType, isPastedFile } from "./images.ts";

/** Larger files are left as a path: Pi resizes what is attached, but the file is read whole first. */
export const MAX_BYTES = 20 * 1024 * 1024;

/** The image type of a file a model can take, by its first bytes; undefined for anything else. */
export function imageFileType(path: string): string | undefined {
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > MAX_BYTES) return undefined;
    const head = new Uint8Array(12);
    const fd = openSync(path, "r");
    try {
      readSync(fd, head, 0, 12, 0);
    } finally {
      closeSync(fd);
    }
    return imageType(head);
  } catch {
    return undefined;
  }
}

const MARKER = /\[image (\d+)(?:: [^\]\n]*)?\]/g;

/** A path written so that `imagesNamedIn` reads it back whole, the way the system's terminals write it. */
export function typedPath(path: string, windows = process.platform === "win32"): string {
  // Windows: a backslash is a separator, so a path with spaces goes in quotes.
  if (windows) return /\s/.test(path) ? `"${path}"` : path;
  return path.replace(/[\s\\'"]/g, "\\$&");
}

export class ImageBox {
  private files = new Map<string, string>();
  private isImage: (path: string) => boolean;

  constructor(isImage: (path: string) => boolean = (path) => imageFileType(path) !== undefined) {
    this.isImage = isImage;
  }

  /**
   * What to put in the box for text that was pasted or dropped: the same text with each image
   * path replaced by a marker, or undefined when it is not made of image paths alone.
   * `current` is what the box holds now; numbering goes on from the markers still in it.
   */
  mark(incoming: string, current: string): string | undefined {
    const named = imagesNamedIn(incoming, this.isImage);
    if (named.length === 0) return undefined;
    let rest = incoming;
    for (const image of named) rest = rest.replace(image.raw, "");
    if (rest.trim().length > 0) return undefined;

    // Markers the user deleted take their images with them.
    let last = 0;
    for (const marker of [...this.files.keys()]) {
      if (!current.includes(marker)) this.files.delete(marker);
      else last = Math.max(last, Number(/\d+/.exec(marker)?.[0] ?? 0));
    }

    let out = incoming;
    for (const image of named) {
      last += 1;
      const name = basename(image.path);
      const marker = isPastedFile(image.path) || /[\]\n]/.test(name) ? `[image ${last}]` : `[image ${last}: ${name}]`;
      this.files.set(marker, image.path);
      out = out.replace(image.raw, marker);
    }
    return out;
  }

  /**
   * The message as it would read without the box: every marker still in it becomes its file's
   * path again. The box is emptied; a marker typed by hand, or left from an older message, stays text.
   */
  expand(text: string): string {
    const files = this.files;
    this.files = new Map();
    // A path must stand apart to be read back: markers typed side by side would run together.
    return text.replace(MARKER, (marker, _n: string, at: number) => {
      const path = files.get(marker);
      if (path === undefined) return marker;
      const before = at > 0 && !/\s/.test(text[at - 1] ?? "") ? " " : "";
      const rest = text.slice(at + marker.length);
      // The next marker brings its own space.
      const after = /^\S/.test(rest) && !/^\[image \d+/.test(rest) ? " " : "";
      return `${before}${typedPath(path)}${after}`;
    });
  }
}

/** The part of an editor this needs; Pi's editor has both. */
export interface EditorBase {
  getText(): string;
  getCursor?(): { line: number; col: number };
  insertTextAtCursor(text: string): void;
  handleInput(data: string): void;
}

const BRACKETED_PASTE = /^\x1b\[200~([\s\S]*)\x1b\[201~$/;

/**
 * An editor class that shows markers. Pi puts a pasted image's path in with insertTextAtCursor;
 * a file dropped on the terminal arrives as a bracketed paste.
 */
export function withImageMarkers<T extends new (...args: any[]) => EditorBase>(Base: T, box: ImageBox): T {
  return class extends Base {
    /** A marker with a space on each side where it would touch other text. */
    private spaced(marked: string): string {
      const cursor = this.getCursor?.();
      if (!cursor) return marked;
      const line = this.getText().split("\n")[cursor.line] ?? "";
      const before = cursor.col > 0 && /\S/.test(line[cursor.col - 1] ?? "") && /^\S/.test(marked) ? " " : "";
      const after = /\S/.test(line[cursor.col] ?? "") && /\S$/.test(marked) ? " " : "";
      return `${before}${marked}${after}`;
    }

    override insertTextAtCursor(text: string): void {
      const marked = box.mark(text, this.getText());
      super.insertTextAtCursor(marked === undefined ? text : this.spaced(marked));
    }

    override handleInput(data: string): void {
      const pasted = BRACKETED_PASTE.exec(data)?.[1];
      const marked = pasted === undefined ? undefined : box.mark(pasted, this.getText());
      if (marked === undefined) super.handleInput(data);
      else super.insertTextAtCursor(this.spaced(marked));
    }
  };
}

// Images: a pasted or dragged image reaches the model as an image, not as a path to open.

import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { realPath } from "../shared/paths.ts";
import { readableRoots } from "../shared/readable.ts";
import { hasWords, imagesNamedIn, imageType, isPastedFile, NO_QUESTION, withMarkers, type NamedImage } from "./images.ts";

/** Larger files are left as a path: Pi resizes what is attached, but the file is read whole first. */
const MAX_BYTES = 20 * 1024 * 1024;

function isFile(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
}

function load(path: string): { type: "image"; data: string; mimeType: string } | undefined {
  try {
    if (statSync(path).size > MAX_BYTES) return undefined;
    const head = new Uint8Array(12);
    const fd = openSync(path, "r");
    try {
      readSync(fd, head, 0, 12, 0);
    } finally {
      closeSync(fd);
    }
    const mimeType = imageType(head);
    return mimeType ? { type: "image", data: readFileSync(path).toString("base64"), mimeType } : undefined;
  } catch {
    return undefined;
  }
}

export default function images(pi: ExtensionAPI): void {
  pi.on("input", (event, ctx) => {
    const named = imagesNamedIn(event.text, isFile);
    // Castaway's own paste files may be read without a question, whatever the server takes.
    // Both spellings: the temp folder is reached through a symlink on macOS.
    for (const image of named) if (isPastedFile(image.path)) readableRoots().add(image.path).add(realPath(image.path));

    const given = event.images ?? [];
    const takesImages = ctx.model?.input.includes("image") === true && process.env.CASTAWAY_NO_IMAGE_ATTACH !== "1";
    if (!takesImages) return { action: "continue" };

    const attached: NamedImage[] = [];
    const loaded = [...given];
    for (const image of named) {
      const content = load(image.path);
      if (!content) continue;
      attached.push(image);
      loaded.push(content);
    }
    if (loaded.length === 0) return { action: "continue" };

    let text = withMarkers(event.text, attached, isPastedFile);
    // An image alone leaves the model guessing what is wanted.
    if (!hasWords(text)) text = [text.trim(), NO_QUESTION].filter((part) => part.length > 0).join("\n");
    if (attached.length === 0 && text === event.text) return { action: "continue" };
    return { action: "transform", text, images: loaded };
  });
}

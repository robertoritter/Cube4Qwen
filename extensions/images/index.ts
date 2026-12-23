// Images: a pasted or dragged image reaches the model as an image, not as a path to open.

import { readFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { realPath } from "../shared/paths.ts";
import { readableRoots } from "../shared/readable.ts";
import { ImageBox, imageFileType, withImageMarkers } from "./box.ts";
import { hasWords, imagesNamedIn, isPastedFile, NO_QUESTION, withMarkers, type NamedImage } from "./images.ts";

function load(path: string): { type: "image"; data: string; mimeType: string } | undefined {
  const mimeType = imageFileType(path);
  if (!mimeType) return undefined;
  try {
    return { type: "image", data: readFileSync(path).toString("base64"), mimeType };
  } catch {
    return undefined;
  }
}

export default function images(pi: ExtensionAPI): void {
  const box = new ImageBox();

  // The input box shows "[image 1]" as soon as an image is pasted or dropped.
  pi.on("session_start", async (_event, ctx) => {
    if (!ctx.hasUI || process.env.CASTAWAY_NO_IMAGE_MARKERS === "1" || ctx.ui.getEditorComponent()) return;
    // Loaded here, not at the top: only an interactive session needs Pi's editor.
    const { CustomEditor } = await import("@earendil-works/pi-coding-agent");
    const Editor = withImageMarkers(CustomEditor, box);
    ctx.ui.setEditorComponent((tui, theme, keybindings) => new Editor(tui, theme, keybindings, { embedWorkingStatus: true }));
  });

  pi.on("input", (event, ctx) => {
    // Markers still in the message become their paths again; from here on it is as if typed.
    const typed = box.expand(event.text);
    const named = imagesNamedIn(typed, (path) => imageFileType(path) !== undefined);
    // Castaway's own paste files may be read without a question, whatever the server takes.
    // Both spellings: the temp folder is reached through a symlink on macOS.
    for (const image of named) if (isPastedFile(image.path)) readableRoots().add(image.path).add(realPath(image.path));

    const given = event.images ?? [];
    const takesImages = ctx.model?.input.includes("image") === true && process.env.CASTAWAY_NO_IMAGE_ATTACH !== "1";
    const unchanged = typed === event.text ? ({ action: "continue" } as const) : ({ action: "transform", text: typed, images: event.images } as const);
    if (!takesImages) return unchanged;

    const attached: NamedImage[] = [];
    const loaded = [...given];
    for (const image of named) {
      const content = load(image.path);
      if (!content) continue;
      attached.push(image);
      loaded.push(content);
    }
    if (loaded.length === 0) return unchanged;

    let text = withMarkers(typed, attached, isPastedFile);
    // An image alone leaves the model guessing what is wanted.
    if (!hasWords(text)) text = [text.trim(), NO_QUESTION].filter((part) => part.length > 0).join("\n");
    if (attached.length === 0 && text === event.text) return { action: "continue" };
    return { action: "transform", text, images: loaded };
  });
}

// Small fixes to edit and write calls before they run, for mistakes local models make often.
// Each fix only applies when the call would otherwise fail or leave an unusual file.

type Edit = { oldText?: unknown; newText?: unknown };

const toLF = (text: string): string => text.replace(/\r\n/g, "\n");

/**
 * A file written without a final newline makes later edits fail: the model's oldText
 * usually ends with "\n". When the text is not found but matches the end of the file
 * without its trailing newlines, trim those newlines from oldText.
 * Returns how many edits were changed.
 */
export function repairEdits(fileContent: string, edits: Edit[]): number {
  const content = toLF(fileContent);
  let changed = 0;
  for (const edit of edits) {
    if (typeof edit.oldText !== "string") continue;
    const oldText = toLF(edit.oldText);
    if (oldText === "" || content.includes(oldText)) continue;
    const trimmed = oldText.replace(/\n+$/, "");
    if (trimmed !== oldText && trimmed !== "" && content.endsWith(trimmed) && content.split(trimmed).length === 2) {
      edit.oldText = trimmed;
      changed++;
    }
  }
  return changed;
}

/** New files get a final newline, as editors and most tools expect. */
export function repairWrite(input: { content?: unknown }): boolean {
  const c = input.content;
  if (typeof c !== "string" || c === "" || c.endsWith("\n")) return false;
  input.content = `${c}\n`;
  return true;
}

/** The edit list in either shape Pi accepts: edits[] or a single oldText/newText. */
export function editsOf(input: Record<string, unknown>): Edit[] {
  if (Array.isArray(input.edits)) return input.edits.filter((e): e is Edit => typeof e === "object" && e !== null);
  if (typeof input.oldText === "string") return [input as Edit];
  return [];
}

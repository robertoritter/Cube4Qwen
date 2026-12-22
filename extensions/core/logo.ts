// Block-letter wordmark for the startup header: "cube" and "qwen" in purple, "4" in gray.
// Each glyph is drawn on an 8-row pixel grid and packed two pixel rows per text line
// with half-block characters, so the logo is 4 lines tall.

const GLYPHS: Record<string, string[]> = {
  c: ["....", "....", "####", "#...", "#...", "#...", "####", "...."],
  u: ["....", "....", "#..#", "#..#", "#..#", "#..#", "####", "...."],
  b: ["#...", "#...", "####", "#..#", "#..#", "#..#", "####", "...."],
  e: ["....", "....", "####", "#..#", "####", "#...", "####", "...."],
  "4": ["#..#", "#..#", "#..#", "####", "...#", "...#", "...#", "...."],
  q: ["....", "....", "####", "#..#", "#..#", "#..#", "####", "...#"],
  w: [".....", ".....", "#...#", "#...#", "#.#.#", "#.#.#", "#####", "....."],
  n: ["....", "....", "####", "#..#", "#..#", "#..#", "#..#", "...."],
};

export interface LogoColors {
  purple: string;
  gray: string;
  reset: string;
}

/** Packs an 8-row bitmap into 4 lines of half-block characters. */
export function packGlyph(rows: string[]): string[] {
  const lines: string[] = [];
  for (let r = 0; r < rows.length; r += 2) {
    const top = rows[r] ?? "";
    const bottom = rows[r + 1] ?? "";
    let line = "";
    for (let c = 0; c < Math.max(top.length, bottom.length); c++) {
      const t = top[c] === "#";
      const b = bottom[c] === "#";
      line += t && b ? "█" : t ? "▀" : b ? "▄" : " ";
    }
    lines.push(line);
  }
  return lines;
}

/** Renders a word as 4 lines, one space between letters, all in one color. */
export function renderWord(word: string, color: string, reset: string): string[] {
  const glyphs = [...word].map((ch) => {
    const rows = GLYPHS[ch];
    if (!rows) throw new Error(`No glyph for "${ch}"`);
    return packGlyph(rows);
  });
  const height = glyphs[0]?.length ?? 0;
  return Array.from({ length: height }, (_, i) => color + glyphs.map((g) => g[i] ?? "").join(" ") + reset);
}

export function renderLogo(colors: LogoColors): string[] {
  const parts = [
    renderWord("cube", colors.purple, colors.reset),
    renderWord("4", colors.gray, colors.reset),
    renderWord("qwen", colors.purple, colors.reset),
  ];
  const height = parts[0]?.length ?? 0;
  return Array.from({ length: height }, (_, i) => parts.map((p) => p[i] ?? "").join(" "));
}

function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** ANSI colors: true color when the terminal says it supports it, 256 colors otherwise. */
export function ansiColors(env: NodeJS.ProcessEnv = process.env): LogoColors {
  const trueColor = /truecolor|24bit/i.test(env.COLORTERM ?? "");
  const fg = (hex: string, fallback: number) => {
    if (!trueColor) return `\x1b[38;5;${fallback}m`;
    const [r, g, b] = hexToRgb(hex);
    return `\x1b[38;2;${r};${g};${b}m`;
  };
  return {
    purple: fg(BRAND_PURPLE, 135),
    gray: fg(BRAND_GRAY, 245),
    reset: "\x1b[39m",
  };
}

export const BRAND_PURPLE = "#8B5CF6";
export const BRAND_GRAY = "#9CA3AF";

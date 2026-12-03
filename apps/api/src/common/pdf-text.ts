import type { PDFFont } from 'pdf-lib';

/**
 * Text helpers shared by every pdf-lib document the API builds (the seed's specimen documents and the table exports).
 * The standard Helvetica font only covers WinAnsi, so a character outside it must be replaced before `drawText` or pdf-lib throws.
 */

const REPLACEMENTS: Record<string, string> = {
  '≈': '~',
  '−': '-',
  '→': '->',
  '≥': '>=',
  '≤': '<=',
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '…': '...',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
};

/** The text with every character the font cannot encode replaced (a known symbol by its ASCII form, anything else by `?`). Newlines are kept. */
export function pdfSafeText(font: PDFFont, text: string): string {
  const set = font.getCharacterSet();
  let out = '';
  for (const ch of text.replace(/\r/g, '')) {
    const c = REPLACEMENTS[ch] ?? ch;
    for (const cc of c) out += set.includes(cc.codePointAt(0)!) || cc === '\n' ? cc : '?';
  }
  return out;
}

/** Breaks one word that is wider than `maxWidth` into pieces that fit (a long reference, e-mail address or URL has no spaces to break at). */
function breakWord(font: PDFFont, word: string, size: number, maxWidth: number): string[] {
  const pieces: string[] = [];
  let piece = '';
  for (const ch of word) {
    if (piece && font.widthOfTextAtSize(piece + ch, size) > maxWidth) {
      pieces.push(piece);
      piece = ch;
    } else piece += ch;
  }
  if (piece) pieces.push(piece);
  return pieces;
}

/** Wraps `text` to lines no wider than `maxWidth` at `size` (words first, an over-long word is broken by characters). Always returns at least one line. */
export function pdfWrapText(font: PDFFont, text: string, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of pdfSafeText(font, text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = '';
    for (const w of words) {
      const trial = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(trial, size) <= maxWidth) {
        line = trial;
        continue;
      }
      if (line) lines.push(line);
      if (font.widthOfTextAtSize(w, size) <= maxWidth) line = w;
      else {
        const pieces = breakWord(font, w, size, maxWidth);
        lines.push(...pieces.slice(0, -1));
        line = pieces[pieces.length - 1] ?? '';
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Thai text inside this English page is marked, so that a screen reader reads it with a Thai voice (WCAG 3.1.2). */
export function langOf(text: string | null | undefined): "th" | undefined {
  return text && /[\u0e00-\u0e7f]/.test(text) ? "th" : undefined;
}

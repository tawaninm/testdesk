import rawTokens from "../../../design/tokens.json";

type TokenValue = string | number | TokenTree;
interface TokenTree {
  [key: string]: TokenValue;
}

function collectVariables(tree: TokenTree, prefix: string, out: [string, string][]): void {
  for (const [key, value] of Object.entries(tree)) {
    if (key.startsWith("$")) continue;
    const name = prefix ? `${prefix}-${key}` : key;
    if (typeof value === "object" && value !== null) {
      collectVariables(value, name, out);
    } else {
      out.push([`--${name}`, String(value)]);
    }
  }
}

export function applyDesignTokens(root: HTMLElement = document.documentElement): void {
  const entries: [string, string][] = [];
  collectVariables(rawTokens as TokenTree, "", entries);
  for (const [prop, val] of entries) {
    root.style.setProperty(prop, val);
  }
}

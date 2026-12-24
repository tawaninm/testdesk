// docs/guide.md and docs/connect-ai.md are the one source of the docs: the pages /docs and /docs/ai render them, and the files an AI reads are copies.
import { readFileSync } from "node:fs";
import { Marked, type Token } from "marked";
import type { Plugin } from "vite";

const APP = "https://testdesk-five.vercel.app";
const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function render(source: string, file: string) {
  const markdown = read(source);
  const headings: { id: string; text: string }[] = [];
  let title = "";
  const marked = new Marked({
    renderer: {
      heading({ depth, text }) {
        if (depth === 1) {
          title = text; // the page has its own h1
          return "";
        }
        headings.push({ id: slug(text), text });
        return `<h${depth} id="${slug(text)}" class="stop-line">${text}</h${depth}>\n`;
      },
      link(token) {
        if (token.href.startsWith(`${APP}/docs`)) token.href = token.href.slice(APP.length); // stays on this copy of the app
        return false;
      },
    },
  });
  const parts: ({ html: string } | { code: string; label: string })[] = [];
  let text: Token[] = [];
  const endText = () => {
    if (text.length > 0) parts.push({ html: marked.parser(text) });
    text = [];
  };
  for (const token of marked.lexer(markdown)) {
    if (token.type !== "code") {
      text.push(token);
      continue;
    }
    endText();
    // ```sh What it does: the words after the language name the block for a screen reader
    parts.push({ code: String(token.text), label: String(token.lang ?? "").replace(/^\S*\s*/, "") || "Example" });
  }
  endText();
  return { title, file, headings, parts, markdown };
}

const llms = `# testdesk

> A test case and bug tracker for small QA teams: test cases, test runs with a result per case, and bug reports.

## Docs

- [Guide](${APP}/docs.md): how to use the app, the words it uses, and how to call the API
- [Connect an AI assistant](${APP}/connect-ai.md): commands for Claude Code, agy and others, and what to do when it does not work
- [Skill](${APP}/skill.md): how an assistant tests with it, step by step
- [OpenAPI contract](${APP}/openapi.yaml): every request, field and limit of the JSON API

## Optional

- [Source code](https://github.com/tawaninm/testdesk): Vue 3, Express 5, PostgreSQL, MIT license
`;

export function guide(): Plugin {
  return {
    name: "testdesk-guide",
    resolveId: (id) => (id === "virtual:guide" ? "\0guide" : undefined),
    load: (id) => (id === "\0guide" ? `export default ${JSON.stringify({ guide: render("docs/guide.md", "/docs.md"), ai: render("docs/connect-ai.md", "/connect-ai.md") })}` : undefined),
    generateBundle() {
      for (const [fileName, source] of [
        ["docs.md", read("docs/guide.md")], ["connect-ai.md", read("docs/connect-ai.md")], ["skill.md", read("skills/testdesk/SKILL.md")],
        ["openapi.yaml", read("contract/openapi.yaml")], ["llms.txt", llms],
      ] as const) this.emitFile({ type: "asset", fileName, source });
    },
  };
}

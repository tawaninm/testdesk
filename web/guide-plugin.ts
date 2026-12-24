// docs/guide.md is the one source of the docs: the page /docs renders it, and the files an AI reads are copies of it.
import { readFileSync } from "node:fs";
import { Marked } from "marked";
import type { Plugin } from "vite";

const APP = "https://testdesk-five.vercel.app";
const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function render(markdown: string) {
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
      // Long lines scroll inside the block, so the keyboard has to reach it
      code: ({ text }) => `<pre tabindex="0" role="region" aria-label="Example"><code>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</code></pre>\n`,
    },
  });
  const html = marked.parse(markdown, { async: false });
  return { title, headings, html, markdown };
}

const llms = `# testdesk

> A test case and bug tracker for small QA teams: test cases, test runs with a result per case, and bug reports.

## Docs

- [Guide](${APP}/docs.md): how to use the app, the words it uses, and how to call the API
- [Skill](${APP}/skill.md): how an assistant tests with it, step by step
- [OpenAPI contract](${APP}/openapi.yaml): every request, field and limit of the JSON API

## Optional

- [Source code](https://github.com/tawaninm/testdesk): Vue 3, Express 5, PostgreSQL, MIT license
`;

export function guide(): Plugin {
  return {
    name: "testdesk-guide",
    resolveId: (id) => (id === "virtual:guide" ? "\0guide" : undefined),
    load: (id) => (id === "\0guide" ? `export default ${JSON.stringify(render(read("docs/guide.md")))}` : undefined),
    generateBundle() {
      for (const [fileName, source] of [
        ["docs.md", read("docs/guide.md")], ["skill.md", read("skills/testdesk/SKILL.md")],
        ["openapi.yaml", read("contract/openapi.yaml")], ["llms.txt", llms],
      ] as const) this.emitFile({ type: "asset", fileName, source });
    },
  };
}

/** docs/guide.md and docs/connect-ai.md, rendered at build time by web/guide-plugin.ts. */
declare module "virtual:guide" {
  interface DocsPage {
    title: string;
    /** The same text without layout. */
    file: string;
    headings: { id: string; text: string }[];
    /** The text in order: rendered HTML, or something to copy. */
    parts: ({ html: string } | { code: string; label: string })[];
    markdown: string;
  }
  const pages: { guide: DocsPage; ai: DocsPage };
  export default pages;
}

/** docs/guide.md, rendered at build time by web/guide-plugin.ts. */
declare module "virtual:guide" {
  const guide: {
    title: string;
    headings: { id: string; text: string }[];
    html: string;
    markdown: string;
  };
  export default guide;
}

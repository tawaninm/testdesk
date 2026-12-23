import tokens from "../../../design/tokens.json";

const COLOURS = Object.values(tokens.color.line);

/**
 * The line colour of a project. It comes from the id, so everyone in the project sees the same one and it is known
 * before anything has loaded.
 * ponytail: two projects can share a colour (6 colours); the name is always next to it. Store a colour on the project
 * if people start telling projects apart by colour alone.
 */
export function projectLine(projectId: string): string {
  const n = Number.parseInt(projectId.slice(-6), 16);
  return COLOURS[Number.isNaN(n) ? 0 : n % COLOURS.length]!;
}

const CODE_SEGMENT_RE = /(```[\s\S]*?```|`[^`\n]+`)/g;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/;

function parseTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes("|") && parseTableRow(trimmed).length >= 2;
}

function convertMarkdownTables(segment: string): string {
  const lines = segment.split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    if (i + 1 < lines.length && isTableRow(lines[i]) && TABLE_SEP_RE.test(lines[i + 1])) {
      const headers = parseTableRow(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i]) && !TABLE_SEP_RE.test(lines[i])) {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      if (rows.length === 0) {
        out.push(`• ${headers.filter(Boolean).join(" · ")}`);
        continue;
      }
      for (const cells of rows) {
        const first = cells[0] ?? "";
        const rest = cells
          .slice(1)
          .map((value, idx) => {
            if (!value) return "";
            const header = headers[idx + 1];
            return header ? `${header}: ${value}` : value;
          })
          .filter(Boolean);
        if (first && rest.length === 0) {
          out.push(`• *${first}*`);
        } else if (first && cells.length === 2 && rest.length === 1) {
          out.push(`• *${first}*: ${cells[1]}`);
        } else if (first) {
          out.push(`• *${first}* — ${rest.join(" · ")}`);
        } else if (rest.length > 0) {
          out.push(`• ${rest.join(" · ")}`);
        }
      }
      continue;
    }
    out.push(lines[i]);
    i += 1;
  }

  return out.join("\n");
}

function formatPlainSegment(segment: string, appBaseUrl?: string): string {
  const base = appBaseUrl?.replace(/\/+$/, "");
  return convertMarkdownTables(segment)
    // Markdown headings -> Bale bold line
    .replace(/^#{1,6}\s+(.+?)\s*#*$/gm, "*$1*")
    // Leading asterisk bullets -> Unicode bullet so Bale does not treat them as bold openers
    .replace(/^([ \t]*)\*\s+/gm, "$1• ")
    // Standard Markdown bold/bold-italic -> Bale single-asterisk bold
    .replace(/\*\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*\*/g, "*$1*")
    .replace(/\*\*([^\n*](?:[^\n]*?[^\n*])?)\*\*/g, "*$1*")
    .replace(/__([^\n_](?:[^\n]*?[^\n_])?)__/g, "*$1*")
    // Standard Markdown external links -> plain text + auto-linked URL
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label: string, url: string) =>
      label.trim() === url.trim() ? url : `${label} (${url})`,
    )
    // Internal web-app relative links -> full URL when appBaseUrl is configured, else plain label
    .replace(/\[([^\]\n]+)\]\((\/[^\s)]*)\)/g, (_, label: string, path: string) =>
      base ? `${label} (${base}${path})` : label,
    );
}

/**
 * Converts standard Markdown emitted by the LLM (tables, `**bold**`, `### heading`, links)
 * into Bale-friendly formatting (`*bold*`, bullet lists, full URLs) while preserving code blocks and inline code.
 */
export function formatMarkdownForBale(text: string, appBaseUrl?: string): string {
  if (!text) return text;
  return text
    .split(CODE_SEGMENT_RE)
    .map((part, index) => (index % 2 === 1 ? part : formatPlainSegment(part, appBaseUrl)))
    .join("");
}

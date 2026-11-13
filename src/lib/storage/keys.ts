/** Builds a private object key: `<workspace>/<yyyy>/<mm>/<id>-<safe-name>.<ext>`. */
export function objectKeyFor(input: { workspaceId: string; id: string; fileName: string; now?: Date }) {
  const now = input.now ?? new Date();
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");

  const baseName = input.fileName.split(/[\\/]/).pop() ?? "";
  const dot = baseName.lastIndexOf(".");
  const stem = dot > 0 ? baseName.slice(0, dot) : baseName;
  const ext = dot > 0 ? baseName.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "") : "";

  const safeStem = stem
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");

  const name = [input.id, safeStem].filter(Boolean).join("-");
  return `${input.workspaceId}/${year}/${month}/${name}${ext ? `.${ext}` : ""}`;
}

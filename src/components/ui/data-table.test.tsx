import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DataTable, type DataTableColumn, type DataTableRow } from "./data-table";
import {
  bigintSortValue,
  parsePersistedTableState,
  sanitizeHiddenIds,
  sanitizeSortState,
  serializeTableState,
  sortDataTableRows,
} from "./data-table-utils";

const sampleColumns: DataTableColumn[] = [
  { id: "symbol", label: "نماد" },
  { id: "qty", label: "تعداد", align: "end" },
  { id: "pnl", label: "سود و زیان", align: "end" },
  { id: "note", label: "یادداشت", defaultHidden: true },
  { id: "actions", label: "", sortable: false, hideable: false, align: "end" },
];

const sampleRows: DataTableRow[] = [
  {
    id: "r1",
    cells: { symbol: "فولاد", qty: "۱٬۰۰۰", pnl: "۵۰٬۰۰۰", note: "خرید اول", actions: "عملیات" },
    sortValues: { symbol: "فولاد", qty: 1000, pnl: bigintSortValue(500_000n), note: "خرید اول" },
  },
  {
    id: "r2",
    cells: { symbol: "شستا", qty: "۵۰۰", pnl: "—", note: "", actions: "عملیات" },
    sortValues: { symbol: "شستا", qty: 500, pnl: bigintSortValue(null), note: "" },
  },
  {
    id: "r3",
    cells: { symbol: "خساپا", qty: "۲٬۵۰۰", pnl: "−۲۰٬۰۰۰", note: "نگهداری", actions: "عملیات" },
    sortValues: { symbol: "خساپا", qty: 2500, pnl: bigintSortValue(-200_000n), note: "نگهداری" },
  },
];

describe("DataTable sorting utilities", () => {
  it("sorts numbers and bigints accurately while keeping empty/null values at the bottom", () => {
    const ascBigint = sortDataTableRows(sampleRows, { id: "pnl", direction: "asc" }).map((r) => r.id);
    expect(ascBigint).toEqual(["r3", "r1", "r2"]);

    const descBigint = sortDataTableRows(sampleRows, { id: "pnl", direction: "desc" }).map((r) => r.id);
    expect(descBigint).toEqual(["r1", "r3", "r2"]);

    const ascQty = sortDataTableRows(sampleRows, { id: "qty", direction: "asc" }).map((r) => r.id);
    expect(ascQty).toEqual(["r2", "r1", "r3"]);

    const descQty = sortDataTableRows(sampleRows, { id: "qty", direction: "desc" }).map((r) => r.id);
    expect(descQty).toEqual(["r3", "r1", "r2"]);
  });

  it("sorts large bigints beyond Number.MAX_SAFE_INTEGER without precision loss", () => {
    const rows = [
      { id: "a", sortValues: { v: bigintSortValue(9007199254740993n) } },
      { id: "b", sortValues: { v: bigintSortValue(9007199254740992n) } },
      { id: "c", sortValues: { v: bigintSortValue(9007199254740994n) } },
    ];
    expect(sortDataTableRows(rows, { id: "v", direction: "asc" }).map((r) => r.id)).toEqual(["b", "a", "c"]);
  });

  it("sorts Persian text with fa-IR collator and keeps empty strings last", () => {
    const ascSymbol = sortDataTableRows(sampleRows, { id: "symbol", direction: "asc" }).map((r) => r.id);
    expect(ascSymbol).toEqual(["r3", "r2", "r1"]);

    const descNote = sortDataTableRows(sampleRows, { id: "note", direction: "desc" }).map((r) => r.id);
    expect(descNote).toEqual(["r3", "r1", "r2"]);
  });

  it("preserves original row order when sort is null or values tie", () => {
    expect(sortDataTableRows(sampleRows, null).map((r) => r.id)).toEqual(["r1", "r2", "r3"]);
    const tied = [
      { id: "first", sortValues: { v: 10 } },
      { id: "second", sortValues: { v: 10 } },
    ];
    expect(sortDataTableRows(tied, { id: "v", direction: "asc" }).map((r) => r.id)).toEqual(["first", "second"]);
  });
});

describe("DataTable persistence utilities", () => {
  it("sanitizes hidden columns, ignoring unknown/non-hideable ids and keeping at least one column visible", () => {
    expect(sanitizeHiddenIds(["unknown", "actions", "qty"], sampleColumns)).toEqual(["qty"]);
    const allHideable = ["symbol", "qty", "pnl", "note"];
    const sanitized = sanitizeHiddenIds(allHideable, sampleColumns);
    expect(sanitized.length).toBe(allHideable.length - 1);
  });

  it("sanitizes sort state against sortable columns", () => {
    expect(sanitizeSortState({ id: "qty", direction: "desc" }, sampleColumns)).toEqual({ id: "qty", direction: "desc" });
    expect(sanitizeSortState({ id: "actions", direction: "asc" }, sampleColumns)).toBeNull();
    expect(sanitizeSortState({ id: "missing", direction: "asc" }, sampleColumns)).toBeNull();
  });

  it("round-trips persisted state and recovers from corrupted JSON", () => {
    const raw = serializeTableState(["pnl"], { id: "symbol", direction: "asc" });
    expect(parsePersistedTableState(raw, sampleColumns, ["note"], null)).toEqual({
      hidden: ["pnl"],
      sort: { id: "symbol", direction: "asc" },
    });

    expect(parsePersistedTableState("{bad-json", sampleColumns, ["note"], { id: "qty", direction: "desc" })).toEqual({
      hidden: ["note"],
      sort: { id: "qty", direction: "desc" },
    });
  });
});

describe("DataTable SSR rendering", () => {
  it("renders RTL header controls, View button, defaultHidden, and semantic aria-sort attributes", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <DataTable
          storageKey="test-holdings"
          caption="دارایی‌ها"
          columns={sampleColumns}
          rows={sampleRows}
          defaultSort={{ id: "qty", direction: "desc" }}
        />
      </div>,
    );

    expect(markup).toContain("نمایش");
    expect(markup).toContain('aria-label="نمایش ستون‌های دارایی‌ها"');
    expect(markup).toContain('scope="col"');
    expect(markup).toContain('aria-sort="descending"');
    expect(markup).not.toContain('aria-sort="none"');
    expect(markup).toContain('role="status"');
    // Default-hidden column is omitted from initial SSR markup.
    expect(markup).not.toContain("یادداشت");
    // Default sort (qty desc): خساپا (2500) appears before فولاد (1000) and شستا (500).
    expect(markup.indexOf("خساپا")).toBeLessThan(markup.indexOf("فولاد"));
    expect(markup.indexOf("فولاد")).toBeLessThan(markup.indexOf("شستا"));
  });

  it("omits aria-sort on all headers when unsorted", () => {
    const markup = renderToStaticMarkup(
      <div dir="rtl">
        <DataTable storageKey="test-unsorted" columns={sampleColumns} rows={sampleRows} />
      </div>,
    );

    expect(markup).not.toContain("aria-sort=");
  });
});

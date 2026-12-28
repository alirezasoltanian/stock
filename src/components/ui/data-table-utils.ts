export type SortDirection = "asc" | "desc";

export type SortState = {
  id: string;
  direction: SortDirection;
} | null;

export type DataTableBigIntSort = {
  readonly kind: "bigint";
  readonly value: string;
};

export type DataTableSortValue = string | number | boolean | DataTableBigIntSort | null | undefined;

export type DataTableColumn = {
  id: string;
  label: string;
  sortable?: boolean;
  hideable?: boolean;
  defaultHidden?: boolean;
  align?: "start" | "end";
  headerClassName?: string;
  cellClassName?: string;
  cellDir?: "ltr" | "rtl";
};

export type DataTableRow = {
  id: string;
  className?: string;
  cells: Record<string, React.ReactNode>;
  sortValues?: Record<string, DataTableSortValue>;
};

export const DATA_TABLE_STORAGE_PREFIX = "stock:datatable:v1:";

export type PersistedDataTableState = {
  hidden?: string[];
  sort?: SortState;
};

const persianCollator = new Intl.Collator("fa-IR", {
  numeric: true,
  sensitivity: "base",
});

export function bigintSortValue(value: bigint | null | undefined): DataTableBigIntSort | null {
  if (value === null || value === undefined) return null;
  return { kind: "bigint", value: value.toString() };
}

function isBigIntSort(value: DataTableSortValue): value is DataTableBigIntSort {
  return typeof value === "object" && value !== null && value.kind === "bigint";
}

function isEmptySortValue(value: DataTableSortValue): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "number") return Number.isNaN(value);
  if (typeof value === "string") return value.trim() === "";
  return false;
}

export function compareSortValues(
  a: DataTableSortValue,
  b: DataTableSortValue,
  direction: SortDirection,
): number {
  const aEmpty = isEmptySortValue(a);
  const bEmpty = isEmptySortValue(b);
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  let result = 0;
  if (isBigIntSort(a) && isBigIntSort(b)) {
    const av = BigInt(a.value);
    const bv = BigInt(b.value);
    result = av < bv ? -1 : av > bv ? 1 : 0;
  } else if (typeof a === "number" && typeof b === "number") {
    result = a - b;
  } else if (isBigIntSort(a) && typeof b === "number") {
    result = Number(a.value) - b;
  } else if (typeof a === "number" && isBigIntSort(b)) {
    result = a - Number(b.value);
  } else if (typeof a === "boolean" && typeof b === "boolean") {
    result = Number(a) - Number(b);
  } else {
    result = persianCollator.compare(String(a), String(b));
  }

  return direction === "asc" ? result : -result;
}

export function sortDataTableRows<T extends { sortValues?: Record<string, DataTableSortValue> }>(
  rows: readonly T[],
  sort: SortState,
): T[] {
  if (!sort) return [...rows];
  return [...rows].sort((a, b) =>
    compareSortValues(a.sortValues?.[sort.id], b.sortValues?.[sort.id], sort.direction),
  );
}

export function isColumnHideable(column: DataTableColumn): boolean {
  return column.hideable ?? column.label.trim().length > 0;
}

export function isColumnSortable(column: DataTableColumn): boolean {
  return column.sortable ?? column.label.trim().length > 0;
}

export function getDefaultHiddenIds(columns: readonly DataTableColumn[]): string[] {
  const hideable = columns.filter(isColumnHideable);
  const defaults = hideable.filter((column) => column.defaultHidden).map((column) => column.id);
  if (defaults.length >= hideable.length && hideable.length > 0) {
    return defaults.slice(0, hideable.length - 1);
  }
  return defaults;
}

export function sanitizeHiddenIds(
  candidateIds: readonly string[],
  columns: readonly DataTableColumn[],
): string[] {
  const hideable = columns.filter(isColumnHideable);
  const hideableIds = new Set(hideable.map((column) => column.id));
  const unique = [...new Set(candidateIds.filter((id) => hideableIds.has(id)))];
  if (unique.length >= hideable.length && hideable.length > 0) {
    return unique.slice(0, hideable.length - 1);
  }
  return unique;
}

export function sanitizeSortState(
  candidate: unknown,
  columns: readonly DataTableColumn[],
): SortState {
  if (!candidate || typeof candidate !== "object") return null;
  const record = candidate as { id?: unknown; direction?: unknown };
  if (typeof record.id !== "string") return null;
  if (record.direction !== "asc" && record.direction !== "desc") return null;
  const target = columns.find((column) => column.id === record.id);
  if (!target || !isColumnSortable(target)) return null;
  return { id: record.id, direction: record.direction };
}

export function parsePersistedTableState(
  raw: string | null,
  columns: readonly DataTableColumn[],
  defaultHidden: readonly string[],
  defaultSort: SortState,
): { hidden: string[]; sort: SortState } {
  if (!raw) {
    return {
      hidden: sanitizeHiddenIds(defaultHidden, columns),
      sort: sanitizeSortState(defaultSort, columns),
    };
  }

  try {
    const parsed = JSON.parse(raw) as PersistedDataTableState;
    const hidden = Array.isArray(parsed.hidden)
      ? sanitizeHiddenIds(
          parsed.hidden.filter((item): item is string => typeof item === "string"),
          columns,
        )
      : sanitizeHiddenIds(defaultHidden, columns);
    const sort = "sort" in parsed ? sanitizeSortState(parsed.sort, columns) : sanitizeSortState(defaultSort, columns);
    return { hidden, sort };
  } catch {
    return {
      hidden: sanitizeHiddenIds(defaultHidden, columns),
      sort: sanitizeSortState(defaultSort, columns),
    };
  }
}

export function serializeTableState(hidden: readonly string[], sort: SortState): string {
  const payload: PersistedDataTableState = {
    hidden: [...hidden],
    sort,
  };
  return JSON.stringify(payload);
}

export function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function sortStatesEqual(a: SortState, b: SortState): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.id === b.id && a.direction === b.direction;
}

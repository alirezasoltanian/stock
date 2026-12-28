"use client";

import * as React from "react";
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  CheckIcon,
  ChevronsUpDown,
  EyeOffIcon,
  RotateCcwIcon,
  Settings2Icon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

import {
  arraysEqual,
  DATA_TABLE_STORAGE_PREFIX,
  getDefaultHiddenIds,
  isColumnHideable,
  isColumnSortable,
  parsePersistedTableState,
  sanitizeHiddenIds,
  sanitizeSortState,
  serializeTableState,
  sortDataTableRows,
  sortStatesEqual,
  type DataTableColumn,
  type DataTableRow,
  type SortState,
} from "./data-table-utils";

export type { DataTableColumn, DataTableRow, DataTableSortValue, SortDirection, SortState } from "./data-table-utils";

type DataTableProps = {
  storageKey: string;
  columns: readonly DataTableColumn[];
  rows: readonly DataTableRow[];
  defaultSort?: SortState;
  caption?: string;
  className?: string;
  showViewOptions?: boolean;
};

const STORAGE_SYNC_EVENT = "stock:datatable-sync";

function readStoredRaw(fullKey: string): string | null {
  try {
    return window.localStorage.getItem(fullKey);
  } catch {
    return null;
  }
}

function writeStoredRaw(fullKey: string, value: string | null) {
  try {
    if (value === null) {
      window.localStorage.removeItem(fullKey);
    } else {
      window.localStorage.setItem(fullKey, value);
    }
    window.dispatchEvent(new CustomEvent(STORAGE_SYNC_EVENT, { detail: { key: fullKey } }));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function DataTable({
  storageKey,
  columns,
  rows,
  defaultSort = null,
  caption,
  className,
  showViewOptions = true,
}: DataTableProps) {
  const fullStorageKey = `${DATA_TABLE_STORAGE_PREFIX}${storageKey}`;
  const columnsSignature = columns
    .map((column) => `${column.id}:${column.sortable ?? ""}:${column.hideable ?? ""}:${column.defaultHidden ?? ""}`)
    .join("|");
  const columnsRef = React.useRef(columns);
  columnsRef.current = columns;

  const defaultHidden = React.useMemo(() => getDefaultHiddenIds(columnsRef.current), [columnsSignature]);
  const sanitizedDefaultSort = React.useMemo(
    () => sanitizeSortState(defaultSort, columnsRef.current),
    [columnsSignature, defaultSort?.id, defaultSort?.direction],
  );

  const [hiddenIds, setHiddenIds] = React.useState<string[]>(defaultHidden);
  const [sort, setSort] = React.useState<SortState>(sanitizedDefaultSort);
  const [statusMessage, setStatusMessage] = React.useState("");

  React.useEffect(() => {
    const syncFromStorage = () => {
      const next = parsePersistedTableState(
        readStoredRaw(fullStorageKey),
        columnsRef.current,
        defaultHidden,
        sanitizedDefaultSort,
      );
      setHiddenIds((prev) => (arraysEqual(prev, next.hidden) ? prev : next.hidden));
      setSort((prev) => (sortStatesEqual(prev, next.sort) ? prev : next.sort));
    };

    syncFromStorage();

    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === fullStorageKey) {
        syncFromStorage();
      }
    };
    const handleLocalSync = (event: Event) => {
      const custom = event as CustomEvent<{ key?: string }>;
      if (custom.detail?.key === fullStorageKey) {
        syncFromStorage();
      }
    };

    window.addEventListener("storage", handleStorage);
    window.addEventListener(STORAGE_SYNC_EVENT, handleLocalSync);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(STORAGE_SYNC_EVENT, handleLocalSync);
    };
  }, [columnsSignature, defaultHidden, fullStorageKey, sanitizedDefaultSort]);

  const persistState = React.useCallback(
    (nextHidden: string[], nextSort: SortState) => {
      const isDefault = arraysEqual(nextHidden, defaultHidden) && sortStatesEqual(nextSort, sanitizedDefaultSort);
      writeStoredRaw(fullStorageKey, isDefault ? null : serializeTableState(nextHidden, nextSort));
    },
    [defaultHidden, fullStorageKey, sanitizedDefaultSort],
  );

  const hideableColumns = React.useMemo(() => columns.filter(isColumnHideable), [columns]);
  const hiddenSet = React.useMemo(() => new Set(hiddenIds), [hiddenIds]);
  const visibleColumns = React.useMemo(
    () => columns.filter((column) => !hiddenSet.has(column.id)),
    [columns, hiddenSet],
  );
  const visibleHideableCount = React.useMemo(
    () => hideableColumns.filter((column) => !hiddenSet.has(column.id)).length,
    [hideableColumns, hiddenSet],
  );
  const hiddenCount = hideableColumns.length - visibleHideableCount;

  const sortedRows = React.useMemo(() => sortDataTableRows(rows, sort), [rows, sort]);

  const isModified = !arraysEqual(hiddenIds, defaultHidden) || !sortStatesEqual(sort, sanitizedDefaultSort);

  const updateSort = React.useCallback(
    (nextSort: SortState, columnLabel?: string) => {
      setSort(nextSort);
      persistState(hiddenIds, nextSort);
      if (nextSort && columnLabel) {
        const directionLabel = nextSort.direction === "asc" ? "صعودی" : "نزولی";
        setStatusMessage(`مرتب‌شده بر اساس ${columnLabel} (${directionLabel})، ${rows.length} ردیف`);
      } else {
        setStatusMessage("مرتب‌سازی به ترتیب پیش‌فرض بازگشت.");
      }
    },
    [hiddenIds, persistState, rows.length],
  );

  const hideColumn = React.useCallback(
    (columnId: string, columnLabel: string) => {
      if (visibleHideableCount <= 1) return;
      const nextHidden = sanitizeHiddenIds([...hiddenIds, columnId], columns);
      setHiddenIds(nextHidden);
      persistState(nextHidden, sort);
      setStatusMessage(`ستون ${columnLabel} مخفی شد.`);
    },
    [columns, hiddenIds, persistState, sort, visibleHideableCount],
  );

  const toggleColumn = React.useCallback(
    (columnId: string) => {
      const isCurrentlyHidden = hiddenSet.has(columnId);
      if (!isCurrentlyHidden && visibleHideableCount <= 1) return;
      const nextRaw = isCurrentlyHidden
        ? hiddenIds.filter((id) => id !== columnId)
        : [...hiddenIds, columnId];
      const nextHidden = sanitizeHiddenIds(nextRaw, columns);
      setHiddenIds(nextHidden);
      persistState(nextHidden, sort);
    },
    [columns, hiddenIds, hiddenSet, persistState, sort, visibleHideableCount],
  );

  const showAllColumns = React.useCallback(() => {
    setHiddenIds([]);
    persistState([], sort);
    setStatusMessage("همه ستون‌ها نمایش داده شدند.");
  }, [persistState, sort]);

  const resetAll = React.useCallback(() => {
    setHiddenIds(defaultHidden);
    setSort(sanitizedDefaultSort);
    writeStoredRaw(fullStorageKey, null);
    setStatusMessage("تنظیمات جدول بازنشانی شد.");
  }, [defaultHidden, fullStorageKey, sanitizedDefaultSort]);

  return (
    <div data-slot="data-table" className={cn("grid gap-2", className)}>
      <div role="status" className="sr-only">
        {statusMessage}
      </div>

      {showViewOptions && hideableColumns.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {isModified && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 text-xs text-muted-foreground"
              onClick={resetAll}
              aria-label={caption ? `بازنشانی تنظیمات جدول ${caption}` : "بازنشانی تنظیمات جدول"}
            >
              <RotateCcwIcon className="size-3.5" aria-hidden="true" />
              <span>بازنشانی</span>
            </Button>
          )}

          <Popover>
            <PopoverTrigger
              render={
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5"
                  aria-label={caption ? `نمایش ستون‌های ${caption}` : "نمایش ستون‌ها"}
                />
              }
            >
              <Settings2Icon className="size-3.5" aria-hidden="true" />
              <span>نمایش</span>
              <ChevronsUpDown className="size-3.5 opacity-50" aria-hidden="true" />
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-0">
              <Command
                onAction={(value) => {
                  if (value === "__show_all__") {
                    showAllColumns();
                    return;
                  }
                  toggleColumn(value);
                }}
              >
                <CommandInput placeholder="جست‌وجوی ستون‌ها..." aria-label="جست‌وجوی ستون‌ها" />
                <CommandEmpty className="py-0 text-xs text-muted-foreground data-empty:py-4">ستونی پیدا نشد.</CommandEmpty>
                <CommandList>
                  <CommandGroup>
                    {hideableColumns.map((column) => {
                      const isVisible = !hiddenSet.has(column.id);
                      const disableHide = isVisible && visibleHideableCount <= 1;
                      return (
                        <CommandItem
                          key={column.id}
                          value={column.id}
                          label={column.label}
                          data-checked={isVisible ? "true" : "false"}
                          disabled={disableHide}
                        >
                          <span className="truncate">{column.label}</span>
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                  {hiddenCount > 0 && (
                    <>
                      <CommandSeparator />
                      <CommandGroup>
                        <CommandItem
                          value="__show_all__"
                          label="نمایش همه ستون‌ها"
                          className="text-xs text-muted-foreground [&>svg:last-child]:hidden"
                        >
                          <RotateCcwIcon className="size-3.5" aria-hidden="true" />
                          <span>نمایش همه ستون‌ها</span>
                        </CommandItem>
                      </CommandGroup>
                    </>
                  )}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>
      )}

      <Table>
        {caption && <TableCaption className="sr-only">{caption}</TableCaption>}
        <TableHeader>
          <TableRow>
            {visibleColumns.map((column) => {
              const sortable = isColumnSortable(column);
              const hideable = isColumnHideable(column);
              const activeDirection = sort?.id === column.id ? sort.direction : null;
              const ariaSort =
                activeDirection === "asc"
                  ? "ascending"
                  : activeDirection === "desc"
                    ? "descending"
                    : undefined;

              if (!sortable && !hideable) {
                return (
                  <TableHead
                    key={column.id}
                    scope="col"
                    className={cn(column.align === "end" && "text-end", column.headerClassName)}
                  >
                    {column.label}
                  </TableHead>
                );
              }

              return (
                <TableHead
                  key={column.id}
                  scope="col"
                  aria-sort={ariaSort}
                  className={cn(column.align === "end" && "text-end", column.headerClassName)}
                >
                  <div className={cn("flex items-center", column.align === "end" && "justify-end")}>
                    <DropdownMenu
                      onAction={(value) => {
                        if (value === "asc") {
                          updateSort({ id: column.id, direction: "asc" }, column.label);
                        } else if (value === "desc") {
                          updateSort({ id: column.id, direction: "desc" }, column.label);
                        } else if (value === "clear") {
                          updateSort(null);
                        } else if (value === "hide") {
                          hideColumn(column.id, column.label);
                        }
                      }}
                    >
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-description={sortable ? "قابل مرتب‌سازی" : undefined}
                            className={cn(
                              "h-8 gap-1.5 px-2 font-medium text-foreground hover:bg-accent/70 data-open:bg-accent",
                              column.align === "end" ? "-me-2" : "-ms-2",
                            )}
                          />
                        }
                      >
                        <span>{column.label}</span>
                        {activeDirection === "asc" ? (
                          <ArrowUpNarrowWide className="size-3.5 text-foreground" aria-hidden="true" />
                        ) : activeDirection === "desc" ? (
                          <ArrowDownWideNarrow className="size-3.5 text-foreground" aria-hidden="true" />
                        ) : (
                          <ChevronsUpDown className="size-3.5 text-muted-foreground/70" aria-hidden="true" />
                        )}
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align={column.align === "end" ? "end" : "start"} className="w-auto min-w-36">
                        {sortable && (
                          <>
                            <DropdownMenuItem value="asc">
                              <ArrowUpNarrowWide className="size-3.5 text-muted-foreground" aria-hidden="true" />
                              <span>صعودی</span>
                              {activeDirection === "asc" && (
                                <CheckIcon className="ms-auto size-3.5 text-foreground" aria-hidden="true" />
                              )}
                            </DropdownMenuItem>
                            <DropdownMenuItem value="desc">
                              <ArrowDownWideNarrow className="size-3.5 text-muted-foreground" aria-hidden="true" />
                              <span>نزولی</span>
                              {activeDirection === "desc" && (
                                <CheckIcon className="ms-auto size-3.5 text-foreground" aria-hidden="true" />
                              )}
                            </DropdownMenuItem>
                            {activeDirection !== null && (
                              <DropdownMenuItem value="clear">
                                <RotateCcwIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                                <span>ترتیب پیش‌فرض</span>
                              </DropdownMenuItem>
                            )}
                          </>
                        )}
                        {sortable && hideable && <DropdownMenuSeparator />}
                        {hideable && (
                          <DropdownMenuItem value="hide" disabled={visibleHideableCount <= 1}>
                            <EyeOffIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                            <span>مخفی</span>
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedRows.map((row) => (
            <TableRow key={row.id} className={row.className}>
              {visibleColumns.map((column) => (
                <TableCell
                  key={column.id}
                  dir={column.cellDir}
                  className={cn(column.align === "end" && "text-end", column.cellClassName)}
                >
                  {row.cells[column.id]}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

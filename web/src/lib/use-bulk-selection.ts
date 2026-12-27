"use client";

import { useCallback, useMemo, useState } from "react";

/**
 * Reusable bulk-selection state hook supporting opt-in selection mode,
 * cross-pagination selection retention, page select/deselect, and select-all-matching.
 */
export function useBulkSelection(visibleIds: string[]) {
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [selectAllMatching, setSelectAllMatching] = useState(false);

  const toggle = useCallback((id: string) => {
    setSelectAllMatching(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectPage = useCallback(() => {
    setSelectAllMatching(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of visibleIds) next.add(id);
      return next;
    });
  }, [visibleIds]);

  const deselectPage = useCallback(() => {
    setSelectAllMatching(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of visibleIds) next.delete(id);
      return next;
    });
  }, [visibleIds]);

  const allPageSelected = useMemo(
    () => visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id)),
    [visibleIds, selectedIds],
  );

  const somePageSelected = useMemo(
    () => visibleIds.some((id) => selectedIds.has(id)),
    [visibleIds, selectedIds],
  );

  const togglePage = useCallback(() => {
    if (allPageSelected) deselectPage();
    else selectPage();
  }, [allPageSelected, deselectPage, selectPage]);

  const selectAllFiltered = useCallback(() => {
    setSelectAllMatching(true);
    setSelectedIds(new Set(visibleIds));
  }, [visibleIds]);

  const clear = useCallback(() => {
    setSelectedIds(new Set());
    setSelectAllMatching(false);
  }, []);

  const exitMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
    setSelectAllMatching(false);
  }, []);

  const toggleMode = useCallback(() => {
    setSelectionMode((prev) => {
      if (prev) {
        setSelectedIds(new Set());
        setSelectAllMatching(false);
      }
      return !prev;
    });
  }, []);

  return {
    selectionMode,
    setSelectionMode,
    toggleMode,
    exitMode,
    selectedIds,
    idsArray: useMemo(() => Array.from(selectedIds), [selectedIds]),
    count: selectedIds.size,
    selectAllMatching,
    allPageSelected,
    somePageSelected,
    toggle,
    selectPage,
    deselectPage,
    togglePage,
    selectAllFiltered,
    clear,
  };
}

import { useEffect, useMemo, useState } from 'react';

export interface UsePaginationOptions {
  initialPageSize?: number;
  resetKey?: unknown;
}

export interface PaginationResult<T> {
  pageItems: T[];
  currentPage: number;
  setCurrentPage: React.Dispatch<React.SetStateAction<number>>;
  pageSize: number;
  setPageSize: React.Dispatch<React.SetStateAction<number>>;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
}

export function usePagination<T>(
  items: readonly T[],
  options: UsePaginationOptions = {}
): PaginationResult<T> {
  const { initialPageSize = 10, resetKey } = options;
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(Math.max(1, initialPageSize));

  useEffect(() => {
    setCurrentPage(1);
  }, [resetKey]);

  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  useEffect(() => {
    if (currentPage !== safePage) {
      setCurrentPage(safePage);
    }
  }, [currentPage, safePage]);

  const startIndex = totalItems === 0 ? 0 : (safePage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, totalItems);

  const pageItems = useMemo(
    () => items.slice(startIndex, endIndex),
    [items, startIndex, endIndex]
  );

  return {
    pageItems,
    currentPage: safePage,
    setCurrentPage,
    pageSize,
    setPageSize: (next) => {
      setPageSize(next);
      setCurrentPage(1);
    },
    totalItems,
    totalPages,
    startIndex,
    endIndex,
  };
}

export const DEFAULT_PAGE_SIZE = 10;
export const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

export interface PaginationResult<T> {
  items: T[];
  currentPage: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startItem: number;
  endItem: number;
  hasPrevious: boolean;
  hasNext: boolean;
}

export function getTotalPages(totalItems: number, pageSize: number): number {
  const safeSize = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : DEFAULT_PAGE_SIZE;
  const safeTotal = Number.isFinite(totalItems) && totalItems > 0 ? Math.floor(totalItems) : 0;
  return Math.max(1, Math.ceil(safeTotal / safeSize));
}

export function clampPage(page: number, totalItems: number, pageSize: number): number {
  const totalPages = getTotalPages(totalItems, pageSize);
  const safePage = Number.isFinite(page) ? Math.floor(page) : 1;
  return Math.min(Math.max(1, safePage), totalPages);
}

export function paginateItems<T>(
  items: readonly T[],
  page: number,
  pageSize: number
): PaginationResult<T> {
  const safeSize = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : DEFAULT_PAGE_SIZE;
  const totalItems = items.length;
  const totalPages = getTotalPages(totalItems, safeSize);
  const currentPage = clampPage(page, totalItems, safeSize);
  const startIndex = (currentPage - 1) * safeSize;
  const endIndex = Math.min(startIndex + safeSize, totalItems);

  return {
    items: items.slice(startIndex, endIndex),
    currentPage,
    pageSize: safeSize,
    totalItems,
    totalPages,
    startItem: totalItems === 0 ? 0 : startIndex + 1,
    endItem: endIndex,
    hasPrevious: currentPage > 1,
    hasNext: currentPage < totalPages && totalItems > 0,
  };
}

export type PageNavigationToken = number | 'ellipsis';

export function getVisiblePageNumbers(
  currentPage: number,
  totalPages: number,
  maxVisible = 7
): PageNavigationToken[] {
  const safeTotal = Math.max(1, Math.floor(totalPages));
  const safeCurrent = Math.min(Math.max(1, Math.floor(currentPage)), safeTotal);

  if (safeTotal <= maxVisible) {
    return Array.from({ length: safeTotal }, (_, i) => i + 1);
  }

  const tokens: PageNavigationToken[] = [1];
  let windowStart = Math.max(2, safeCurrent - 1);
  let windowEnd = Math.min(safeTotal - 1, safeCurrent + 1);

  if (safeCurrent <= 3) {
    windowStart = 2;
    windowEnd = Math.min(safeTotal - 1, 4);
  } else if (safeCurrent >= safeTotal - 2) {
    windowStart = Math.max(2, safeTotal - 3);
    windowEnd = safeTotal - 1;
  }

  if (windowStart > 2) {
    if (windowStart === 3) {
      tokens.push(2);
    } else {
      tokens.push('ellipsis');
    }
  }

  for (let p = windowStart; p <= windowEnd; p += 1) {
    tokens.push(p);
  }

  if (windowEnd < safeTotal - 1) {
    if (windowEnd === safeTotal - 2) {
      tokens.push(safeTotal - 1);
    } else {
      tokens.push('ellipsis');
    }
  }

  tokens.push(safeTotal);
  return tokens;
}

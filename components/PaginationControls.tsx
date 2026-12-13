'use client';

import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  getVisiblePageNumbers,
  PAGE_SIZE_OPTIONS,
} from '@/lib/pagination';

export interface PaginationControlsProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  startItem: number;
  endItem: number;
  pageSize: number;
  pageSizeOptions?: readonly number[];
  itemLabelSingular: string;
  itemLabelPlural: string;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  ariaLabel?: string;
}

export function PaginationControls({
  currentPage,
  totalPages,
  totalItems,
  startItem,
  endItem,
  pageSize,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  itemLabelSingular,
  itemLabelPlural,
  onPageChange,
  onPageSizeChange,
  ariaLabel = 'Table pagination',
}: PaginationControlsProps) {
  const pageTokens = getVisiblePageNumbers(currentPage, totalPages);
  const label = totalItems === 1 ? itemLabelSingular : itemLabelPlural;
  const hasPrevious = currentPage > 1 && totalItems > 0;
  const hasNext = currentPage < totalPages && totalItems > 0;

  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
        <span className="tabular-nums">
          {totalItems === 0
            ? `Showing 0 of 0 ${itemLabelPlural}`
            : `Showing ${startItem}\u2013${endItem} of ${totalItems} ${label}`}
        </span>

        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Rows per page</span>
          <Select
            value={String(pageSize)}
            onValueChange={(value) => {
              const parsed = Number(value);
              if (Number.isFinite(parsed) && parsed > 0) {
                onPageSizeChange(parsed);
              }
            }}
          >
            <SelectTrigger
              aria-label={`${ariaLabel} rows per page`}
              className="h-9 w-20 text-xs tabular-nums"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {pageSizeOptions.map((option) => (
                <SelectItem key={option} value={String(option)} className="tabular-nums">
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <nav aria-label={ariaLabel} className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasPrevious}
          onClick={() => onPageChange(currentPage - 1)}
          className="h-9 px-2.5 text-xs sm:text-sm"
        >
          <ChevronLeft className="h-4 w-4" />
          <span>Previous</span>
        </Button>

        {pageTokens.map((token, index) =>
          token === 'ellipsis' ? (
            <span
              key={`ellipsis-${index}`}
              aria-hidden="true"
              className="px-1.5 text-sm text-slate-400 select-none"
            >
              &hellip;
            </span>
          ) : (
            <Button
              key={token}
              type="button"
              variant={token === currentPage ? 'default' : 'outline'}
              size="sm"
              aria-label={`Page ${token}`}
              aria-current={token === currentPage ? 'page' : undefined}
              onClick={() => onPageChange(token)}
              className="h-9 min-w-9 px-2.5 text-xs tabular-nums sm:text-sm"
            >
              {token}
            </Button>
          )
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasNext}
          onClick={() => onPageChange(currentPage + 1)}
          className="h-9 px-2.5 text-xs sm:text-sm"
        >
          <span>Next</span>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </nav>
    </div>
  );
}

import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationBarProps {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  startIndex: number;
  endIndex: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
  compact?: boolean;
  className?: string;
}

function buildPageTokens(currentPage: number, totalPages: number): Array<number | 'ellipsis-left' | 'ellipsis-right'> {
  if (totalPages <= 5) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const tokens: Array<number | 'ellipsis-left' | 'ellipsis-right'> = [1];
  const left = Math.max(2, currentPage - 1);
  const right = Math.min(totalPages - 1, currentPage + 1);

  if (left > 2) tokens.push('ellipsis-left');
  for (let p = left; p <= right; p += 1) {
    tokens.push(p);
  }
  if (right < totalPages - 1) tokens.push('ellipsis-right');
  tokens.push(totalPages);
  return tokens;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  startIndex,
  endIndex,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions,
  itemLabel = 'items',
  compact = false,
  className = '',
}) => {
  const minOption = pageSizeOptions && pageSizeOptions.length > 0 ? Math.min(...pageSizeOptions) : pageSize;
  const shouldRender = totalItems > Math.min(pageSize, minOption);
  if (!shouldRender) return null;

  const tokens = buildPageTokens(currentPage, totalPages);

  return (
    <nav
      aria-label={`Pagination for ${itemLabel}`}
      className={`flex flex-wrap items-center justify-between gap-2.5 px-3 sm:px-4 py-2.5 border-t border-[#E9EBF5] dark:border-[#2D2D55] bg-[#F8F9FD]/80 dark:bg-[#14142E]/70 text-xs tabular-nums min-w-0 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
        <span>
          Showing <strong className="font-mono text-[#1D1B3A] dark:text-[#F2F2FA]">{startIndex + 1}</strong>
          –
          <strong className="font-mono text-[#1D1B3A] dark:text-[#F2F2FA]">{endIndex}</strong> of{' '}
          <strong className="font-mono text-[#1D1B3A] dark:text-[#F2F2FA]">{totalItems}</strong> {itemLabel}
        </span>

        {onPageSizeChange && pageSizeOptions && pageSizeOptions.length > 1 && !compact && (
          <label className="inline-flex items-center gap-1.5 ml-1">
            <span className="hidden sm:inline">Rows:</span>
            <select
              aria-label={`Items per page for ${itemLabel}`}
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="min-h-[28px] px-1.5 py-0.5 rounded-lg bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2] cursor-pointer"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt} / page
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-1 max-w-full">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(currentPage - 1)}
            aria-label="Previous page"
            className="min-h-[32px] min-w-[32px] px-2 py-1 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/60 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1 text-[11px] font-semibold transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
            {!compact && <span className="hidden sm:inline">Prev</span>}
          </button>

          {compact ? (
            <span className="px-2 text-[11px] font-mono font-bold text-[#1D1B3A] dark:text-[#F2F2FA] whitespace-nowrap">
              {currentPage} / {totalPages}
            </span>
          ) : (
            <div className="flex items-center gap-1">
              {tokens.map((token) =>
                typeof token === 'string' ? (
                  <span
                    key={token}
                    className="px-1 text-[11px] text-[#666A86] dark:text-[#A9ACC8] select-none"
                  >
                    …
                  </span>
                ) : (
                  <button
                    key={token}
                    type="button"
                    onClick={() => onPageChange(token)}
                    aria-label={`Page ${token}`}
                    aria-current={token === currentPage ? 'page' : undefined}
                    className={`min-h-[32px] min-w-[30px] px-2 py-1 rounded-lg text-[11px] font-mono font-bold transition-colors cursor-pointer ${
                      token === currentPage
                        ? 'bg-[#6D5CF2] text-white shadow-2xs'
                        : 'border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/60'
                    }`}
                  >
                    {token}
                  </button>
                )
              )}
            </div>
          )}

          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(currentPage + 1)}
            aria-label="Next page"
            className="min-h-[32px] min-w-[32px] px-2 py-1 rounded-lg border border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] hover:border-[#6D5CF2]/60 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1 text-[11px] font-semibold transition-colors cursor-pointer"
          >
            {!compact && <span className="hidden sm:inline">Next</span>}
            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          </button>
        </div>
      )}
    </nav>
  );
};

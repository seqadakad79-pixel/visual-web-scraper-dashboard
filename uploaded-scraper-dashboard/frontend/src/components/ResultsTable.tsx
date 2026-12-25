import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { errMessage, useToast } from '../lib/toast';
import type { ExportColumn, ResultRow } from '../types';
import { formatDate } from '../lib/utils';

const PAGE_SIZE = 25;

export default function ResultsTable({
  jobId,
  columns,
  refreshKey,
}: {
  jobId: string;
  columns: ExportColumn[];
  refreshKey?: number;
}) {
  const toast = useToast();
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<{ rowId: string; field: string; value: string } | null>(null);
  const debounceRef = useRef<number | undefined>(undefined);

  const visibleColumns = columns.filter((c) => c.visible);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getResults(jobId, {
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
        search: debouncedSearch || undefined,
      });
      setRows(res.rows);
      setTotal(res.total);
    } catch (err) {
      toast.error(`Failed to load results: ${errMessage(err)}`);
    } finally {
      setLoading(false);
    }
  }, [jobId, page, debouncedSearch, toast]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  // Debounce search input (300ms), reset to first page on new search.
  useEffect(() => {
    window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(0);
    }, 300);
    return () => window.clearTimeout(debounceRef.current);
  }, [search]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const saveEdit = async () => {
    if (!editing) return;
    const { rowId, field, value } = editing;
    try {
      await api.updateResult(jobId, rowId, { [field]: value });
      setRows((rs) =>
        rs.map((r) => (r.id === rowId ? { ...r, fields: { ...r.fields, [field]: value } } : r)),
      );
      toast.success('Cell updated');
    } catch (err) {
      toast.error(`Failed to save: ${errMessage(err)}`);
    } finally {
      setEditing(null);
    }
  };

  const deleteRow = async (rowId: string) => {
    if (!window.confirm('Delete this result row?')) return;
    try {
      await api.deleteResult(jobId, rowId);
      setRows((rs) => rs.filter((r) => r.id !== rowId));
      setTotal((t) => Math.max(0, t - 1));
      toast.success('Row deleted');
    } catch (err) {
      toast.error(`Failed to delete row: ${errMessage(err)}`);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search results…"
          className="flex-1 min-w-[200px]"
          aria-label="Search results"
        />
        <span className="text-sm text-zinc-400">
          {total} row{total === 1 ? '' : 's'}
        </span>
      </div>

      {loading && rows.length === 0 ? (
        <p className="text-sm text-zinc-500 py-6 text-center">Loading results…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-zinc-500 py-6 text-center border border-dashed border-zinc-800 rounded-lg">
          No results yet{debouncedSearch ? ` for “${debouncedSearch}”` : ' — results appear here once the crawl extracts rows'}.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-zinc-800">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-zinc-900 text-left text-zinc-400">
                <th className="px-3 py-2 font-medium">URL</th>
                {visibleColumns.map((c) => (
                  <th key={c.field} className="px-3 py-2 font-medium whitespace-nowrap">
                    {c.label || c.field}
                  </th>
                ))}
                <th className="px-3 py-2 font-medium">Extracted</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-zinc-800 hover:bg-zinc-900/50">
                  <td className="px-3 py-2 max-w-[220px] truncate" title={row.url}>
                    <a href={row.url} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline">
                      {row.url}
                    </a>
                  </td>
                  {visibleColumns.map((c) => {
                    const isEditing = editing?.rowId === row.id && editing?.field === c.field;
                    const value = row.fields[c.field] ?? '';
                    return (
                      <td key={c.field} className="px-3 py-2 max-w-[220px]">
                        {isEditing ? (
                          <input
                            autoFocus
                            value={editing.value}
                            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void saveEdit();
                              if (e.key === 'Escape') setEditing(null);
                            }}
                            onBlur={() => void saveEdit()}
                            className="w-full px-2 py-1"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => setEditing({ rowId: row.id, field: c.field, value })}
                            title="Click to edit"
                            className="group flex items-center gap-1 text-left w-full"
                          >
                            <span className="truncate block">{value || <span className="text-zinc-600">—</span>}</span>
                            <Pencil size={11} className="text-zinc-600 opacity-0 group-hover:opacity-100 shrink-0" />
                          </button>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 whitespace-nowrap text-zinc-400">{formatDate(row.extractedAt)}</td>
                  <td className="px-3 py-2">
                    <button
                      onClick={() => void deleteRow(row.id)}
                      aria-label="Delete row"
                      className="rounded-md border border-zinc-700 p-1.5 text-red-400 hover:bg-zinc-800"
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {total > 0 && (
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <button
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0}
            className="inline-flex items-center gap-1 rounded-md bg-zinc-800 border border-zinc-700 px-3 py-1.5 text-sm disabled:opacity-40"
          >
            <ChevronLeft size={14} /> Prev
          </button>
          {Array.from({ length: totalPages }, (_, i) => i)
            .filter((i) => i === 0 || i === totalPages - 1 || Math.abs(i - page) <= 2)
            .map((i, idx, arr) => (
              <span key={i} className="flex items-center gap-2">
                {idx > 0 && arr[idx - 1] !== i - 1 && <span className="text-zinc-500">…</span>}
                <button
                  onClick={() => setPage(i)}
                  className={`rounded-md px-3 py-1.5 text-sm ${
                    i === page ? 'bg-emerald-500 text-emerald-950 font-medium' : 'bg-zinc-800 border border-zinc-700'
                  }`}
                >
                  {i + 1}
                </button>
              </span>
            ))}
          <button
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            disabled={page >= totalPages - 1}
            className="inline-flex items-center gap-1 rounded-md bg-zinc-800 border border-zinc-700 px-3 py-1.5 text-sm disabled:opacity-40"
          >
            Next <ChevronRight size={14} />
          </button>
          <span className="ml-auto text-xs text-zinc-500">
            Page {page + 1} of {totalPages}
          </span>
        </div>
      )}
    </div>
  );
}

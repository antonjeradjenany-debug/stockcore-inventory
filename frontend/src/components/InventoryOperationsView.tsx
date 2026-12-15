import { FormEvent, useCallback, useEffect, useState } from 'react';
import type { ProductItem } from './ProductsStockView';

interface InventoryTransactionItem {
  id: string;
  product_id: string;
  product_name: string;
  product_sku: string;
  adjustment_type: string;
  quantity_delta: number;
  previous_quantity: number;
  new_quantity: number;
  reason: string;
  performed_by_name?: string | null;
  performed_by_email?: string | null;
  created_at: string;
}

interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface InventoryOperationsViewProps {
  token: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'STAFF';
  onUnauthorized: () => void;
  onStockUpdated?: () => void;
}

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000';

export function InventoryOperationsView({
  token,
  role,
  onUnauthorized,
  onStockUpdated,
}: InventoryOperationsViewProps) {
  const canOperate = role === 'SUPER_ADMIN' || role === 'ADMIN';

  const [products, setProducts] = useState<ProductItem[]>([]);
  const [transactions, setTransactions] = useState<InventoryTransactionItem[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });

  // Form state
  const [selectedProductId, setSelectedProductId] = useState('');
  const [adjustmentType, setAdjustmentType] = useState<
    'IN' | 'OUT' | 'ADJUSTMENT'
  >('IN');
  const [quantity, setQuantity] = useState('10');
  const [reason, setReason] = useState('Bakery batch restock');

  // Confirmation prompt state
  const [pendingConfirm, setPendingConfirm] = useState(false);

  // Ledger query filters
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const headers = { Authorization: `Bearer ${token}` };

      const params = new URLSearchParams({
        page: String(page),
        limit: '10',
        sortBy: 'created_at',
        sortOrder,
      });
      if (searchTerm.trim()) params.set('search', searchTerm.trim());
      if (filterType) params.set('adjustmentType', filterType);

      const [prodRes, txRes] = await Promise.all([
        fetch(`${API_BASE}/api/products`, { headers }),
        fetch(`${API_BASE}/api/stock-adjustments?${params.toString()}`, {
          headers,
        }),
      ]);

      if (prodRes.status === 401 || txRes.status === 401) {
        onUnauthorized();
        return;
      }

      const prodData = await prodRes.json();
      if (!prodRes.ok) {
        setError(prodData.message || 'Failed to load products.');
        return;
      }

      const list: ProductItem[] = Array.isArray(prodData.products)
        ? prodData.products
        : [];
      setProducts(list);

      if (list.length > 0) {
        setSelectedProductId((prev) =>
          prev && list.some((item) => item.id === prev) ? prev : list[0].id
        );
      }

      if (txRes.ok) {
        const txData = await txRes.json();
        const rows = Array.isArray(txData.adjustments)
          ? txData.adjustments
          : Array.isArray(txData.transactions)
            ? txData.transactions
            : [];
        setTransactions(rows);
        if (txData.pagination) {
          setPagination(txData.pagination);
        }
      }
    } catch {
      setError('Unable to reach server while loading inventory operations.');
    } finally {
      setLoading(false);
    }
  }, [token, page, searchTerm, filterType, sortOrder, onUnauthorized]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedProduct = products.find((p) => p.id === selectedProductId);

  const validateForm = (): string | null => {
    const qty = Number(quantity);
    if (!selectedProductId) {
      return 'Please select a product.';
    }
    if (!Number.isInteger(qty) || qty < 1) {
      return 'Quantity must be a whole number of at least 1.';
    }
    if (reason.trim().length < 3) {
      return 'Reason must be at least 3 characters long.';
    }
    if (
      adjustmentType === 'OUT' &&
      selectedProduct &&
      qty > selectedProduct.stock_quantity
    ) {
      return `Insufficient stock. Current stock is ${selectedProduct.stock_quantity}.`;
    }
    return null;
  };

  const executeStockAdjustment = async () => {
    if (!canOperate) return;

    setPendingConfirm(false);
    setSubmitting(true);
    setError('');
    setNotice('');

    try {
      const res = await fetch(`${API_BASE}/api/stock-adjustments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          productId: selectedProductId,
          adjustmentType,
          quantity: Number(quantity),
          reason: reason.trim(),
        }),
      });

      if (res.status === 401) {
        onUnauthorized();
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Failed to record inventory transaction.');
        return;
      }

      setNotice(data.message || 'Stock updated successfully.');
      setPage(1);
      await loadData();
      onStockUpdated?.();
    } catch {
      setError('Network error while recording inventory transaction.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canOperate) return;

    setError('');
    setNotice('');

    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    setPendingConfirm(true);
  };

  if (!canOperate) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <div className="bg-white border border-slate-200/90 rounded-xl p-6 text-xs text-slate-600">
          Inventory Operations are restricted to <strong>ADMIN</strong> and{' '}
          <strong>SUPER_ADMIN</strong> roles.
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Section header */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5">
        <h2 className="text-base font-semibold text-slate-900">
          Inventory Operations
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Record stock arrivals (IN), deductions/wastage (OUT), or physical count adjustments and inspect transaction history.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-700">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Stock adjustment execution form */}
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4 text-xs self-start"
        >
          <h3 className="text-sm font-semibold text-slate-900">
            Execute Stock Operation
          </h3>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Product
            </label>
            <select
              value={selectedProductId}
              onChange={(e) => {
                setSelectedProductId(e.target.value);
                setPendingConfirm(false);
              }}
              disabled={loading || submitting || products.length === 0}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku}) — Stock: {p.stock_quantity}
                </option>
              ))}
            </select>
            {selectedProduct && (
              <p className="text-[11px] text-slate-500 mt-1">
                Current stock: <strong>{selectedProduct.stock_quantity}</strong>{' '}
                | Low-stock threshold:{' '}
                <strong>{selectedProduct.low_stock_threshold}</strong>
              </p>
            )}
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Adjustment Type
            </label>
            <select
              value={adjustmentType}
              onChange={(e) => {
                setAdjustmentType(
                  e.target.value as 'IN' | 'OUT' | 'ADJUSTMENT'
                );
                setPendingConfirm(false);
              }}
              disabled={submitting}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
            >
              <option value="IN">IN — Stock Replenishment (+)</option>
              <option value="OUT">OUT — Stock Deduction / Spoilage (-)</option>
              <option value="ADJUSTMENT">
                ADJUSTMENT — Set Physical Stock Count
              </option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              {adjustmentType === 'ADJUSTMENT'
                ? 'New Physical Stock Quantity'
                : 'Quantity'}
            </label>
            <input
              type="number"
              step="1"
              min={1}
              required
              value={quantity}
              onChange={(e) => {
                setQuantity(e.target.value);
                setPendingConfirm(false);
              }}
              disabled={submitting}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Reason / Notes
            </label>
            <input
              type="text"
              required
              minLength={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setPendingConfirm(false);
              }}
              disabled={submitting}
              placeholder="e.g. Morning bakery batch, damaged item..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
            />
          </div>

          {pendingConfirm ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2.5 text-amber-950">
              <p className="font-semibold text-xs">
                Confirm {adjustmentType} operation?
              </p>
              <p className="text-[11px] text-amber-900 leading-relaxed">
                Product: <strong>{selectedProduct?.name || 'Selected item'}</strong>
                <br />
                Type: <strong>{adjustmentType}</strong> | Quantity:{' '}
                <strong>{Number(quantity)}</strong>
                <br />
                Reason: <strong>{reason.trim()}</strong>
              </p>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={executeStockAdjustment}
                  className="flex-1 py-1.5 px-3 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800 disabled:opacity-60 transition cursor-pointer"
                >
                  {submitting ? 'Applying...' : 'Confirm & Apply'}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setPendingConfirm(false)}
                  className="py-1.5 px-3 rounded-lg border border-amber-300 bg-white text-amber-900 font-medium hover:bg-amber-100/60 disabled:opacity-60 transition cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="submit"
              disabled={submitting || loading || !selectedProductId}
              className="w-full py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800 disabled:opacity-60 transition cursor-pointer"
            >
              {submitting ? 'Applying...' : 'Submit Operation'}
            </button>
          )}
        </form>

        {/* Recent stock movement history table with search, filters, and pagination */}
        <div className="lg:col-span-2 bg-white border border-slate-200/90 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Inventory Transaction History ({pagination.total})
              </h3>
              <button
                type="button"
                onClick={loadData}
                className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Refresh
              </button>
            </div>

            {/* Search, Type Filter & Sort controls */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setPage(1);
                }}
                placeholder="Search product, SKU, reason, user..."
                className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg border border-slate-300 text-slate-900"
              />
              <select
                value={filterType}
                onChange={(e) => {
                  setFilterType(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900"
              >
                <option value="">All Types</option>
                <option value="IN">IN</option>
                <option value="OUT">OUT</option>
                <option value="ADJUSTMENT">ADJUSTMENT</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))
                }
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Date: {sortOrder === 'desc' ? 'Newest' : 'Oldest'}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Delta</th>
                  <th className="py-3 px-4">Transition</th>
                  <th className="py-3 px-4">Reason &amp; Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-8 px-4 text-center text-slate-500"
                    >
                      Loading transactions...
                    </td>
                  </tr>
                ) : transactions.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-8 px-4 text-center text-slate-500"
                    >
                      No inventory transactions match the current filter.
                    </td>
                  </tr>
                ) : (
                  transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/60">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">
                          {tx.product_name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {tx.product_sku}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-800">
                          {tx.adjustment_type}
                        </span>
                      </td>
                      <td
                        className={`py-3 px-4 font-semibold ${
                          tx.quantity_delta >= 0
                            ? 'text-emerald-700'
                            : 'text-red-700'
                        }`}
                      >
                        {tx.quantity_delta >= 0
                          ? `+${tx.quantity_delta}`
                          : tx.quantity_delta}
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        {tx.previous_quantity} →{' '}
                        <strong>{tx.new_quantity}</strong>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        <div>{tx.reason}</div>
                        <div className="text-[11px] text-slate-400">
                          {tx.performed_by_name || tx.performed_by_email || 'System'} •{' '}
                          {new Date(tx.created_at).toLocaleString()}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination footer */}
          <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>
              Page <strong>{pagination.page}</strong> of{' '}
              <strong>{pagination.totalPages}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded border border-slate-300 bg-white disabled:opacity-50 cursor-pointer"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages || loading}
                onClick={() =>
                  setPage((p) => Math.min(pagination.totalPages, p + 1))
                }
                className="px-3 py-1 rounded border border-slate-300 bg-white disabled:opacity-50 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
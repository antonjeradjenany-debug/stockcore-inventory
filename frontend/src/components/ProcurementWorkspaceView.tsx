import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  PurchaseOrder,
  PurchaseOrderStatus,
  PurchaseOrderSummaryResponse,
  ProductOption,
  Supplier,
  createPurchaseOrder,
  createSupplier,
  fetchProductsForPo,
  fetchPurchaseOrderById,
  fetchPurchaseOrderSummary,
  fetchPurchaseOrders,
  fetchSuppliers,
  receivePurchaseOrderGoods,
  updatePurchaseOrderStatus,
  updateSupplier,
} from '../services/procurementApi';

interface ProcurementWorkspaceViewProps {
  token: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'STAFF';
  onUnauthorized: () => void;
}

type SubTab = 'orders' | 'suppliers';

interface DraftLineItem {
  productId: string;
  orderedQuantity: number;
  unitPrice: number;
}

const STATUS_BADGE: Record<PurchaseOrderStatus, string> = {
  DRAFT: 'bg-slate-100 text-slate-700 border-slate-200',
  SUBMITTED: 'bg-sky-50 text-sky-700 border-sky-200',
  PARTIALLY_RECEIVED: 'bg-amber-50 text-amber-700 border-amber-200',
  RECEIVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  CANCELLED: 'bg-rose-50 text-rose-700 border-rose-200',
};

function formatLkr(value: string | number | undefined | null): string {
  const num = Number(value ?? 0);
  if (Number.isNaN(num)) return 'LKR 0.00';
  return `LKR ${num.toLocaleString('en-LK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function ProcurementWorkspaceView({
  token,
  role,
  onUnauthorized,
}: ProcurementWorkspaceViewProps) {
  const canManage = role === 'SUPER_ADMIN' || role === 'ADMIN';

  const [subTab, setSubTab] = useState<SubTab>('orders');
  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  // Dashboard & Purchase Orders state
  const [summary, setSummary] = useState<PurchaseOrderSummaryResponse | null>(
    null
  );
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [search, setSearch] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<PurchaseOrderStatus | 'ALL'>(
    'ALL'
  );
  const [page, setPage] = useState<number>(1);
  const [totalPages, setTotalPages] = useState<number>(1);

  // Suppliers & Products state
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierSearch, setSupplierSearch] = useState<string>('');
  const [products, setProducts] = useState<ProductOption[]>([]);

  // Modals / Drawers
  const [selectedOrder, setSelectedOrder] = useState<PurchaseOrder | null>(null);
  const [receiveOrderTarget, setReceiveOrderTarget] =
    useState<PurchaseOrder | null>(null);
  const [receiveQuantities, setReceiveQuantities] = useState<
    Record<string, number>
  >({});
  const [receiveNotes, setReceiveNotes] = useState<string>('');

  const [showCreatePoModal, setShowCreatePoModal] = useState<boolean>(false);
  const [poSupplierId, setPoSupplierId] = useState<string>('');
  const [poExpectedDate, setPoExpectedDate] = useState<string>('');
  const [poNotes, setPoNotes] = useState<string>('');
  const [poItems, setPoItems] = useState<DraftLineItem[]>([
    { productId: '', orderedQuantity: 1, unitPrice: 0 },
  ]);

  const [showSupplierModal, setShowSupplierModal] = useState<boolean>(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [supplierForm, setSupplierForm] = useState({
    name: '',
    contact_number: '',
    email: '',
    address: '',
    is_active: true,
  });

  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const notifySuccess = (msg: string) => {
    setErrorMsg('');
    setSuccessMsg(msg);
  };

  const notifyError = (err: unknown, fallback = 'Operation failed') => {
    setSuccessMsg('');
    setErrorMsg(err instanceof Error ? err.message : fallback);
  };

  const loadOrdersAndSummary = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [summaryRes, ordersRes] = await Promise.all([
        fetchPurchaseOrderSummary(token, onUnauthorized),
        fetchPurchaseOrders(
          token,
          {
            search,
            status: statusFilter,
            page,
            limit: 8,
          },
          onUnauthorized
        ),
      ]);
      setSummary(summaryRes);
      setOrders(ordersRes.purchaseOrders);
      setTotalPages(ordersRes.pagination?.totalPages ?? 1);
    } catch (err) {
      notifyError(err, 'Failed to load purchase orders');
    } finally {
      setLoading(false);
    }
  }, [token, search, statusFilter, page, onUnauthorized]);

  const loadSuppliersAndProducts = useCallback(async () => {
    try {
      const [supList, prodList] = await Promise.all([
        fetchSuppliers(token, { search: supplierSearch }, onUnauthorized),
        fetchProductsForPo(token, onUnauthorized),
      ]);
      setSuppliers(supList);
      setProducts(prodList);
    } catch (err) {
      notifyError(err, 'Failed to load suppliers or products');
    }
  }, [token, supplierSearch, onUnauthorized]);

  useEffect(() => {
    loadOrdersAndSummary();
  }, [loadOrdersAndSummary]);

  useEffect(() => {
    loadSuppliersAndProducts();
  }, [loadSuppliersAndProducts]);

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => s.is_active),
    [suppliers]
  );

  const draftPoTotal = useMemo(
    () =>
      poItems.reduce(
        (sum, item) =>
          sum +
          Math.max(0, Number(item.orderedQuantity) || 0) *
            Math.max(0, Number(item.unitPrice) || 0),
        0
      ),
    [poItems]
  );

  // --- Handlers ---

  const openCreatePo = () => {
    setPoSupplierId(activeSuppliers[0]?.id ?? '');
    setPoExpectedDate('');
    setPoNotes('');
    const firstProd = products[0];
    setPoItems([
      {
        productId: firstProd?.id ?? '',
        orderedQuantity: 10,
        unitPrice: Number(firstProd?.unit_price) || 0,
      },
    ]);
    setShowCreatePoModal(true);
  };

  const handleCreatePoSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!poSupplierId) {
      notifyError(new Error('Please select an active supplier.'));
      return;
    }
    const validItems = poItems.filter(
      (i) => i.productId && i.orderedQuantity > 0 && i.unitPrice > 0
    );
    if (validItems.length === 0) {
      notifyError(
        new Error('Add at least one valid product with quantity and unit price.')
      );
      return;
    }

    setSubmitting(true);
    try {
      const created = await createPurchaseOrder(
        token,
        {
          supplierId: poSupplierId,
          expectedDeliveryDate: poExpectedDate
            ? new Date(poExpectedDate).toISOString()
            : undefined,
          notes: poNotes.trim() || undefined,
          items: validItems,
        },
        onUnauthorized
      );
      setShowCreatePoModal(false);
      notifySuccess(`Purchase Order ${created.po_number} created in DRAFT.`);
      await loadOrdersAndSummary();
    } catch (err) {
      notifyError(err, 'Failed to create purchase order');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (
    order: PurchaseOrder,
    nextStatus: PurchaseOrderStatus
  ) => {
    setSubmitting(true);
    try {
      const updated = await updatePurchaseOrderStatus(
        token,
        order.id,
        nextStatus,
        onUnauthorized
      );
      notifySuccess(`${updated.po_number} updated to ${nextStatus}.`);
      if (selectedOrder?.id === order.id) {
        setSelectedOrder(updated);
      }
      await loadOrdersAndSummary();
    } catch (err) {
      notifyError(err, 'Failed to update status');
    } finally {
      setSubmitting(false);
    }
  };

  const openReceiveModal = async (order: PurchaseOrder) => {
    setSubmitting(true);
    try {
      const fullOrder = await fetchPurchaseOrderById(
        token,
        order.id,
        onUnauthorized
      );
      const initialMap: Record<string, number> = {};
      for (const item of fullOrder.items ?? []) {
        initialMap[item.product_id] = item.remaining_quantity > 0 ? item.remaining_quantity : 0;
      }
      setReceiveOrderTarget(fullOrder);
      setReceiveQuantities(initialMap);
      setReceiveNotes('');
    } catch (err) {
      notifyError(err, 'Failed to load PO items for receiving');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReceiveSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!receiveOrderTarget) return;

    const payloadItems = (receiveOrderTarget.items ?? [])
      .map((item) => ({
        productId: item.product_id,
        receiveQuantity: Number(receiveQuantities[item.product_id] ?? 0),
      }))
      .filter((i) => i.receiveQuantity > 0);

    if (payloadItems.length === 0) {
      notifyError(new Error('Enter a receive quantity (> 0) for at least one item.'));
      return;
    }

    for (const item of receiveOrderTarget.items ?? []) {
      const qty = Number(receiveQuantities[item.product_id] ?? 0);
      if (qty < 0) {
        notifyError(new Error('Receive quantity cannot be negative.'));
        return;
      }
      if (qty > item.remaining_quantity) {
        notifyError(
          new Error(
            `Cannot receive ${qty} for ${item.product_name || item.product_id}; only ${item.remaining_quantity} remaining.`
          )
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      const updated = await receivePurchaseOrderGoods(
        token,
        receiveOrderTarget.id,
        {
          notes: receiveNotes.trim() || undefined,
          items: payloadItems,
        },
        onUnauthorized
      );
      setReceiveOrderTarget(null);
      if (selectedOrder?.id === updated.id) {
        setSelectedOrder(updated);
      }
      notifySuccess(
        `Goods received for ${updated.po_number} — Status: ${updated.status}.`
      );
      await Promise.all([loadOrdersAndSummary(), loadSuppliersAndProducts()]);
    } catch (err) {
      notifyError(err, 'Goods receiving failed');
    } finally {
      setSubmitting(false);
    }
  };

  const openSupplierForm = (supplier?: Supplier) => {
    if (supplier) {
      setEditingSupplier(supplier);
      setSupplierForm({
        name: supplier.name,
        contact_number: supplier.contact_number ?? '',
        email: supplier.email ?? '',
        address: supplier.address ?? '',
        is_active: supplier.is_active,
      });
    } else {
      setEditingSupplier(null);
      setSupplierForm({
        name: '',
        contact_number: '',
        email: '',
        address: '',
        is_active: true,
      });
    }
    setShowSupplierModal(true);
  };

  const handleSupplierSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supplierForm.name.trim()) {
      notifyError(new Error('Supplier name is required.'));
      return;
    }

    setSubmitting(true);
    try {
      if (editingSupplier) {
        await updateSupplier(
          token,
          editingSupplier.id,
          {
            name: supplierForm.name.trim(),
            contact_number: supplierForm.contact_number.trim() || undefined,
            email: supplierForm.email.trim() || undefined,
            address: supplierForm.address.trim() || undefined,
            is_active: supplierForm.is_active,
          },
          onUnauthorized
        );
        notifySuccess(`Supplier "${supplierForm.name.trim()}" updated.`);
      } else {
        await createSupplier(
          token,
          {
            name: supplierForm.name.trim(),
            contact_number: supplierForm.contact_number.trim() || undefined,
            email: supplierForm.email.trim() || undefined,
            address: supplierForm.address.trim() || undefined,
            is_active: supplierForm.is_active,
          },
          onUnauthorized
        );
        notifySuccess(`Supplier "${supplierForm.name.trim()}" added.`);
      }
      setShowSupplierModal(false);
      await loadSuppliersAndProducts();
    } catch (err) {
      notifyError(err, 'Failed to save supplier');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleSupplierActive = (supplier: Supplier) => {
    const nextActive = !supplier.is_active;
    setConfirmAction({
      title: nextActive ? 'Activate Supplier' : 'Deactivate Supplier',
      description: `${
        nextActive ? 'Activate' : 'Deactivate'
      } "${supplier.name}"? ${
        !nextActive
          ? 'Inactive suppliers cannot be used for new purchase orders.'
          : ''
      }`,
      onConfirm: async () => {
        setSubmitting(true);
        try {
          await updateSupplier(
            token,
            supplier.id,
            { is_active: nextActive },
            onUnauthorized
          );
          notifySuccess(
            `"${supplier.name}" marked as ${nextActive ? 'Active' : 'Inactive'}.`
          );
          await loadSuppliersAndProducts();
        } catch (err) {
          notifyError(err, 'Failed to update supplier status');
        } finally {
          setSubmitting(false);
          setConfirmAction(null);
        }
      },
    });
  };

  const handleCancelOrderConfirm = (order: PurchaseOrder) => {
    setConfirmAction({
      title: 'Cancel Purchase Order',
      description: `Cancel ${order.po_number}? This action cannot be undone.`,
      onConfirm: async () => {
        await handleStatusChange(order, 'CANCELLED');
        setConfirmAction(null);
      },
    });
  };

  const overview = summary?.overview;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header & Primary Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">
            Suppliers & Purchase Orders
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage suppliers, create purchase orders, and receive stock in LKR.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setSubTab('orders')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition cursor-pointer ${
                subTab === 'orders'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Purchase Orders
            </button>
            <button
              type="button"
              onClick={() => setSubTab('suppliers')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition cursor-pointer ${
                subTab === 'suppliers'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Suppliers ({suppliers.length})
            </button>
          </div>

          {canManage && subTab === 'orders' && (
            <button
              type="button"
              onClick={openCreatePo}
              className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition cursor-pointer"
            >
              + Create PO
            </button>
          )}

          {canManage && subTab === 'suppliers' && (
            <button
              type="button"
              onClick={() => openSupplierForm()}
              className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition cursor-pointer"
            >
              + Add Supplier
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banners */}
      {successMsg && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          <span>{successMsg}</span>
          <button
            type="button"
            onClick={() => setSuccessMsg('')}
            className="font-semibold hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            className="font-semibold hover:underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {subTab === 'orders' ? (
        <>
          {/* Purchase Dashboard KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium text-slate-500">
                Total Orders
              </p>
              <p className="text-xl font-semibold text-slate-900 mt-1">
                {overview?.total_orders ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium text-slate-500">
                Pending Orders
              </p>
              <p className="text-xl font-semibold text-sky-700 mt-1">
                {overview?.pending_orders ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium text-slate-500">
                Partially Received
              </p>
              <p className="text-xl font-semibold text-amber-700 mt-1">
                {overview?.partially_received_orders ?? 0}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium text-slate-500">
                Completed Orders
              </p>
              <p className="text-xl font-semibold text-emerald-700 mt-1">
                {overview?.completed_orders ?? 0}
              </p>
            </div>
            <div className="col-span-2 md:col-span-1 rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-[11px] font-medium text-slate-500">
                Total Purchase Spend
              </p>
              <p className="text-base font-semibold text-slate-900 mt-1.5">
                {formatLkr(overview?.total_purchase_amount_lkr)}
              </p>
            </div>
          </div>

          {/* Search & Status Filter Bar */}
          <div className="flex flex-col sm:flex-row gap-3 bg-white border border-slate-200 rounded-xl p-3">
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Search PO number, supplier, or notes..."
              className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:border-slate-900"
            />
            <select
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value as PurchaseOrderStatus | 'ALL');
              }}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs bg-white focus:outline-none focus:border-slate-900"
            >
              <option value="ALL">All Statuses</option>
              <option value="DRAFT">DRAFT</option>
              <option value="SUBMITTED">SUBMITTED</option>
              <option value="PARTIALLY_RECEIVED">PARTIALLY_RECEIVED</option>
              <option value="RECEIVED">RECEIVED</option>
              <option value="CANCELLED">CANCELLED</option>
            </select>
          </div>

          {/* Purchase History Table */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Loading purchase orders...
              </div>
            ) : orders.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No purchase orders match your current filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                      <th className="py-2.5 px-4">PO Number</th>
                      <th className="py-2.5 px-4">Supplier</th>
                      <th className="py-2.5 px-4">Items</th>
                      <th className="py-2.5 px-4">Order / Expected</th>
                      <th className="py-2.5 px-4">Received</th>
                      <th className="py-2.5 px-4">Total (LKR)</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {orders.map((po) => (
                      <tr key={po.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                          {po.po_number}
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          {po.supplier_name || '—'}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {po.items?.length ?? 0} item(s)
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          <div>{formatDate(po.order_date)}</div>
                          <div className="text-[11px] text-slate-400">
                            Exp: {formatDate(po.expected_delivery_date)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {formatDate(po.received_date)}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                          {formatLkr(po.total_amount)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                              STATUS_BADGE[po.status]
                            }`}
                          >
                            {po.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const detail = await fetchPurchaseOrderById(
                                  token,
                                  po.id,
                                  onUnauthorized
                                );
                                setSelectedOrder(detail);
                              } catch (err) {
                                notifyError(err, 'Failed to load PO details');
                              }
                            }}
                            className="px-2.5 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            Details
                          </button>

                          {canManage && po.status === 'DRAFT' && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => handleStatusChange(po, 'SUBMITTED')}
                              className="px-2.5 py-1 rounded-md bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
                            >
                              Submit
                            </button>
                          )}

                          {canManage &&
                            (po.status === 'SUBMITTED' ||
                              po.status === 'PARTIALLY_RECEIVED') && (
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => openReceiveModal(po)}
                                className="px-2.5 py-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                              >
                                Receive
                              </button>
                            )}

                          {canManage &&
                            (po.status === 'DRAFT' ||
                              po.status === 'SUBMITTED') && (
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => handleCancelOrderConfirm(po)}
                                className="px-2.5 py-1 rounded-md border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-50 cursor-pointer"
                              >
                                Cancel
                              </button>
                            )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer */}
            <div className="flex items-center justify-between px-4 py-2.5 border-t border-slate-200 bg-slate-50 text-xs text-slate-600">
              <span>
                Page {page} of {totalPages}
              </span>
              <div className="space-x-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded border border-slate-300 bg-white disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </div>

          {/* Recent Purchase Activities */}
          {summary?.recent_activities && summary.recent_activities.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="text-xs font-semibold text-slate-800 mb-3">
                Recent Purchase Activities
              </h2>
              <div className="divide-y divide-slate-100 text-xs">
                {summary.recent_activities.map((act) => (
                  <div
                    key={act.id}
                    className="py-2 flex items-center justify-between gap-4"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">
                        {act.po_number}
                      </span>{' '}
                      <span className="text-slate-600">
                        — {act.supplier_name}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-medium text-slate-800">
                        {formatLkr(act.total_amount)}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                          STATUS_BADGE[act.status]
                        }`}
                      >
                        {act.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        /* Suppliers Management Tab */
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-3">
            <input
              type="text"
              value={supplierSearch}
              onChange={(e) => setSupplierSearch(e.target.value)}
              placeholder="Search supplier name, email, or phone..."
              className="w-full sm:w-80 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:border-slate-900"
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-4">Supplier Name</th>
                    <th className="py-2.5 px-4">Contact</th>
                    <th className="py-2.5 px-4">Email</th>
                    <th className="py-2.5 px-4">Address</th>
                    <th className="py-2.5 px-4">Status</th>
                    {canManage && (
                      <th className="py-2.5 px-4 text-right">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {suppliers.length === 0 ? (
                    <tr>
                      <td
                        colSpan={canManage ? 6 : 5}
                        className="py-8 text-center text-slate-500"
                      >
                        No suppliers found.
                      </td>
                    </tr>
                  ) : (
                    suppliers.map((sup) => (
                      <tr key={sup.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-semibold text-slate-900">
                          {sup.name}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {sup.contact_number || '—'}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {sup.email || '—'}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {sup.address || '—'}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                              sup.is_active
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {sup.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        {canManage && (
                          <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openSupplierForm(sup)}
                              className="px-2.5 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => handleToggleSupplierActive(sup)}
                              className="px-2.5 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                            >
                              {sup.is_active ? 'Deactivate' : 'Activate'}
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Create Purchase Order Modal */}
      {showCreatePoModal && (
        <div className="fixed inset-0 z-40 bg-slate-950/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreatePoSubmit}
            className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Create Purchase Order
              </h3>
              <button
                type="button"
                onClick={() => setShowCreatePoModal(false)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Active Supplier *
                </label>
                <select
                  value={poSupplierId}
                  onChange={(e) => setPoSupplierId(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  <option value="">Select supplier</option>
                  {activeSuppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Expected Delivery Date
                </label>
                <input
                  type="date"
                  value={poExpectedDate}
                  onChange={(e) => setPoExpectedDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-700">
                  Line Items (LKR)
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPoItems((prev) => [
                      ...prev,
                      {
                        productId: products[0]?.id ?? '',
                        orderedQuantity: 1,
                        unitPrice: Number(products[0]?.unit_price) || 0,
                      },
                    ])
                  }
                  className="text-xs font-medium text-sky-700 hover:underline cursor-pointer"
                >
                  + Add Line
                </button>
              </div>

              {poItems.map((line, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-12 gap-2 items-center bg-slate-50 p-2 rounded-lg border border-slate-200/80"
                >
                  <select
                    value={line.productId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const prod = products.find((p) => p.id === nextId);
                      setPoItems((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? {
                                ...item,
                                productId: nextId,
                                unitPrice:
                                  item.unitPrice > 0
                                    ? item.unitPrice
                                    : Number(prod?.unit_price) || 0,
                              }
                            : item
                        )
                      );
                    }}
                    className="col-span-5 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    <option value="">Product</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku || 'SKU'})
                      </option>
                    ))}
                  </select>

                  <input
                    type="number"
                    min={1}
                    value={line.orderedQuantity}
                    onChange={(e) =>
                      setPoItems((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? { ...item, orderedQuantity: Number(e.target.value) }
                            : item
                        )
                      )
                    }
                    placeholder="Qty"
                    className="col-span-2 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  />

                  <input
                    type="number"
                    min={0.01}
                    step="0.01"
                    value={line.unitPrice}
                    onChange={(e) =>
                      setPoItems((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? { ...item, unitPrice: Number(e.target.value) }
                            : item
                        )
                      )
                    }
                    placeholder="Unit LKR"
                    className="col-span-3 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  />

                  <div className="col-span-2 flex items-center justify-between text-[11px] font-medium text-slate-700">
                    <span>
                      {(
                        (Number(line.orderedQuantity) || 0) *
                        (Number(line.unitPrice) || 0)
                      ).toFixed(0)}
                    </span>
                    {poItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setPoItems((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-rose-600 hover:underline cursor-pointer"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Notes
              </label>
              <input
                type="text"
                value={poNotes}
                onChange={(e) => setPoNotes(e.target.value)}
                placeholder="Optional restock note..."
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-200">
              <div className="text-xs font-semibold text-slate-900">
                Estimated Total: {formatLkr(draftPoTotal)}
              </div>
              <div className="space-x-2">
                <button
                  type="button"
                  onClick={() => setShowCreatePoModal(false)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Saving...' : 'Create Draft PO'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Goods Receiving Modal */}
      {receiveOrderTarget && (
        <div className="fixed inset-0 z-40 bg-slate-950/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleReceiveSubmit}
            className="bg-white rounded-xl border border-slate-200 max-w-xl w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Receive Goods — {receiveOrderTarget.po_number}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Supplier: {receiveOrderTarget.supplier_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiveOrderTarget(null)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {(receiveOrderTarget.items ?? []).map((item) => {
                const maxQty = item.remaining_quantity;
                return (
                  <div
                    key={item.id}
                    className="p-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-900">
                        {item.product_name || item.product_id}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Ordered: {item.ordered_quantity} | Received:{' '}
                        {item.received_quantity} | Remaining:{' '}
                        <span className="font-semibold text-slate-800">
                          {maxQty}
                        </span>
                      </div>
                    </div>

                    <input
                      type="number"
                      min={0}
                      max={maxQty}
                      disabled={maxQty <= 0}
                      value={receiveQuantities[item.product_id] ?? 0}
                      onChange={(e) =>
                        setReceiveQuantities((prev) => ({
                          ...prev,
                          [item.product_id]: Number(e.target.value),
                        }))
                      }
                      className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-right disabled:bg-slate-100"
                    />
                  </div>
                );
              })}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Delivery Notes
              </label>
              <input
                type="text"
                value={receiveNotes}
                onChange={(e) => setReceiveNotes(e.target.value)}
                placeholder="e.g., Batch 1 partial delivery"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setReceiveOrderTarget(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Receiving...' : 'Confirm Goods Receipt'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Purchase Order Details Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-40 bg-slate-950/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-2xl w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {selectedOrder.po_number}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {selectedOrder.supplier_name} • Status:{' '}
                  <span className="font-semibold">{selectedOrder.status}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200/80">
              <div>
                <span className="text-[10px] text-slate-500 block">
                  Order Date
                </span>
                <span className="font-medium">
                  {formatDate(selectedOrder.order_date)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 block">
                  Expected
                </span>
                <span className="font-medium">
                  {formatDate(selectedOrder.expected_delivery_date)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 block">
                  Received Date
                </span>
                <span className="font-medium">
                  {formatDate(selectedOrder.received_date)}
                </span>
              </div>
              <div>
                <span className="text-[10px] text-slate-500 block">
                  Total Amount
                </span>
                <span className="font-semibold text-slate-900">
                  {formatLkr(selectedOrder.total_amount)}
                </span>
              </div>
            </div>

            {selectedOrder.notes && (
              <p className="text-xs text-slate-600">
                <span className="font-medium text-slate-800">Notes:</span>{' '}
                {selectedOrder.notes}
              </p>
            )}

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                    <th className="py-2 px-3">Product</th>
                    <th className="py-2 px-3 text-right">Ordered</th>
                    <th className="py-2 px-3 text-right">Received</th>
                    <th className="py-2 px-3 text-right">Remaining</th>
                    <th className="py-2 px-3 text-right">Unit (LKR)</th>
                    <th className="py-2 px-3 text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(selectedOrder.items ?? []).map((item) => (
                    <tr key={item.id}>
                      <td className="py-2 px-3 font-medium text-slate-900">
                        {item.product_name || item.product_id}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {item.ordered_quantity}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {item.received_quantity}
                      </td>
                      <td className="py-2 px-3 text-right font-semibold">
                        {item.remaining_quantity}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {formatLkr(item.unit_price)}
                      </td>
                      <td className="py-2 px-3 text-right font-medium">
                        {formatLkr(item.line_total)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Supplier Modal */}
      {showSupplierModal && (
        <div className="fixed inset-0 z-40 bg-slate-950/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSupplierSubmit}
            className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-5 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              {editingSupplier ? 'Edit Supplier' : 'Add Supplier'}
            </h3>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Name *
              </label>
              <input
                type="text"
                required
                value={supplierForm.name}
                onChange={(e) =>
                  setSupplierForm((f) => ({ ...f, name: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Contact Number
              </label>
              <input
                type="text"
                value={supplierForm.contact_number}
                onChange={(e) =>
                  setSupplierForm((f) => ({
                    ...f,
                    contact_number: e.target.value,
                  }))
                }
                placeholder="+94 11 284 9120"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Email
              </label>
              <input
                type="email"
                value={supplierForm.email}
                onChange={(e) =>
                  setSupplierForm((f) => ({ ...f, email: e.target.value }))
                }
                placeholder="orders@supplier.lk"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Address
              </label>
              <input
                type="text"
                value={supplierForm.address}
                onChange={(e) =>
                  setSupplierForm((f) => ({ ...f, address: e.target.value }))
                }
                placeholder="Street, City"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
              <input
                type="checkbox"
                checked={supplierForm.is_active}
                onChange={(e) =>
                  setSupplierForm((f) => ({
                    ...f,
                    is_active: e.target.checked,
                  }))
                }
              />
              Active Supplier
            </label>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowSupplierModal(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Saving...' : 'Save Supplier'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 max-w-sm w-full p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {confirmAction.title}
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                {confirmAction.description}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={confirmAction.onConfirm}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Processing...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
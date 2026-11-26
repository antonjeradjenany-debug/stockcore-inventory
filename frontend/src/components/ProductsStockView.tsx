import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';

// Product catalog record returned by the products API
export interface ProductItem {
  id: string;
  name: string;
  sku: string;
  category_id: number;
  category_name?: string;
  description?: string;
  unit_price: number | string;
  stock_quantity: number;
  low_stock_threshold: number;
  is_low_stock?: boolean;
}

// Category option used to populate category filters and product creation/edit selectors
export interface CategoryOption {
  id: number;
  name: string;
}

// Props required to authenticate catalog requests and enforce RBAC permissions
interface ProductsStockViewProps {
  token: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'STAFF';
  onUnauthorized: () => void;
}

// Base URL for StockCore backend API endpoints
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000';

// Format numeric or string amounts as Sri Lankan Rupees (LKR)
function formatLkr(value: number | string): string {
  const num = Number(value || 0);
  return `LKR ${num.toLocaleString('en-LK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Product catalog and stock-status table supporting search, category filtering,
 * low-stock filtering, and role-gated product creation, editing, and deletion.
 */
export function ProductsStockView({
  token,
  role,
  onUnauthorized,
}: ProductsStockViewProps) {
  const isSuperAdmin = role === 'SUPER_ADMIN';
  const canManage = role === 'SUPER_ADMIN' || role === 'ADMIN';

  const [products, setProducts] = useState<ProductItem[]>([]);
  const [apiCategories, setApiCategories] = useState<CategoryOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('ALL');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  // Add / Edit Product modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductItem | null>(null);
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('1');
  const [description, setDescription] = useState('');
  const [unitPrice, setUnitPrice] = useState('0');
  const [stockQuantity, setStockQuantity] = useState('0');
  const [lowStockThreshold, setLowStockThreshold] = useState('10');
  const [saving, setSaving] = useState(false);

  // Prefer API-supplied categories and fall back to deriving distinct categories from products
  const categories = useMemo<CategoryOption[]>(() => {
    if (apiCategories.length > 0) return apiCategories;

    const map = new Map<number, string>();
    for (const p of products) {
      if (p.category_id && !map.has(p.category_id)) {
        map.set(p.category_id, p.category_name || `Category #${p.category_id}`);
      }
    }
    return Array.from(map.entries()).map(([id, catName]) => ({
      id,
      name: catName,
    }));
  }, [apiCategories, products]);

  // Default the modal category selector to the first available category when not editing
  useEffect(() => {
    if (categories.length > 0 && !editingProduct && !formOpen) {
      setSelectedCategoryId(String(categories[0].id));
    }
  }, [categories, editingProduct, formOpen]);

  // Fetch filtered products and available categories from the backend
  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (categoryId !== 'ALL') params.set('categoryId', categoryId);
      if (lowStockOnly) params.set('lowStock', 'true');

      const queryString = params.toString();
      const url = queryString
        ? `${API_BASE}/api/products?${queryString}`
        : `${API_BASE}/api/products`;

      const res = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (res.status === 401) {
        onUnauthorized();
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Failed to load products.');
        return;
      }

      setProducts(Array.isArray(data.products) ? data.products : []);
      if (Array.isArray(data.categories)) {
        setApiCategories(data.categories);
      }
    } catch {
      setError('Unable to reach server while loading products.');
    } finally {
      setLoading(false);
    }
  }, [token, search, categoryId, lowStockOnly, onUnauthorized]);

  // Reload product catalog whenever query filters or authentication context change
  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  // Reset modal fields for creating a new product
  const openCreateModal = () => {
    setEditingProduct(null);
    setName('');
    setSku('');
    setSelectedCategoryId(categories[0] ? String(categories[0].id) : '1');
    setDescription('');
    setUnitPrice('0');
    setStockQuantity('0');
    setLowStockThreshold('10');
    setFormOpen(true);
  };

  // Populate modal fields with an existing product's values for editing
  const openEditModal = (item: ProductItem) => {
    setEditingProduct(item);
    setName(item.name);
    setSku(item.sku);
    setSelectedCategoryId(String(item.category_id));
    setDescription(item.description || '');
    setUnitPrice(String(item.unit_price));
    setStockQuantity(String(item.stock_quantity));
    setLowStockThreshold(String(item.low_stock_threshold));
    setFormOpen(true);
  };

  // Create or update a product via POST or PATCH and refresh the catalog
  const handleSaveProduct = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');

    try {
      const url = editingProduct
        ? `${API_BASE}/api/products/${editingProduct.id}`
        : `${API_BASE}/api/products`;
      const method = editingProduct ? 'PATCH' : 'POST';

      const payload: Record<string, unknown> = {
        name: name.trim(),
        sku: sku.trim().toUpperCase(),
        categoryId: Number(selectedCategoryId),
        description: description.trim(),
        unitPrice: Number(unitPrice),
        reorderLevel: Number(lowStockThreshold),
      };

      // Include initial stock only when creating a new product
      if (!editingProduct) {
        payload.stockQuantity = Number(stockQuantity);
      }

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      if (res.status === 401) {
        onUnauthorized();
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        // Flatten field-level validation messages when present
        const fieldErrors =
          data.errors && typeof data.errors === 'object'
            ? Object.values(data.errors as Record<string, string[]>)
                .flat()
                .filter(Boolean)
                .join(' • ')
            : '';
        setError(fieldErrors || data.message || 'Unable to save product.');
        return;
      }

      setFormOpen(false);
      setNotice(
        data.message ||
          (editingProduct
            ? 'Product updated successfully.'
            : 'New product added to inventory.')
      );
      await loadProducts();
    } catch {
      setError('Network error while saving product.');
    } finally {
      setSaving(false);
    }
  };

  // Delete a product record and refresh the catalog
  const handleDeleteProduct = async (item: ProductItem) => {
    setError('');
    setNotice('');

    try {
      const res = await fetch(`${API_BASE}/api/products/${item.id}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (res.status === 401) {
        onUnauthorized();
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Unable to delete product.');
        return;
      }

      setNotice(data.message || `Deleted "${item.name}".`);
      await loadProducts();
    } catch {
      setError('Network error while deleting product.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Header banner with role-appropriate description and create action */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Products &amp; Stock Catalog
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isSuperAdmin
              ? 'Full catalog access: view, add, edit, and delete products across inventory.'
              : canManage
              ? 'Inventory manager access: search/filter products, add new items, and edit product details.'
              : 'Staff view: search products by name or SKU, inspect stock levels, and spot low-stock items.'}
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openCreateModal}
            className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition cursor-pointer self-start sm:self-auto"
          >
            + Add Product
          </button>
        )}
      </div>

      {/* Search, category, and low-stock filter controls */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-4 flex flex-col md:flex-row gap-3 md:items-center md:justify-between">
        <div className="flex flex-col sm:flex-row gap-3 flex-1">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by product name or SKU..."
            className="w-full sm:w-72 px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900"
          />

          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-900 bg-white focus:outline-none focus:border-slate-900"
          >
            <option value="ALL">All Categories</option>
            {categories.map((cat) => (
              <option key={cat.id} value={String(cat.id)}>
                {cat.name}
              </option>
            ))}
          </select>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={lowStockOnly}
            onChange={(e) => setLowStockOnly(e.target.checked)}
            className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
          />
          Low stock only
        </label>
      </div>

      {/* Error and confirmation feedback banners */}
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

      {/* Product catalog table */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Product</th>
                <th className="py-3 px-4">SKU</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Unit Price</th>
                <th className="py-3 px-4">Stock</th>
                <th className="py-3 px-4">Status</th>
                {canManage && <th className="py-3 px-4 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td
                    colSpan={canManage ? 7 : 6}
                    className="py-8 px-4 text-center text-slate-500"
                  >
                    Loading products...
                  </td>
                </tr>
              ) : products.length === 0 ? (
                <tr>
                  <td
                    colSpan={canManage ? 7 : 6}
                    className="py-8 px-4 text-center text-slate-500"
                  >
                    No matching products found.
                  </td>
                </tr>
              ) : (
                products.map((item) => {
                  const low =
                    item.is_low_stock ??
                    item.stock_quantity <= item.low_stock_threshold;

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/60">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">
                          {item.name}
                        </div>
                        {item.description && (
                          <div className="text-[11px] text-slate-500 line-clamp-1">
                            {item.description}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-700">
                        {item.sku}
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        {item.category_name || `Category #${item.category_id}`}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">
                        {formatLkr(item.unit_price)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900">
                        {item.stock_quantity}{' '}
                        <span className="text-[11px] font-normal text-slate-400">
                          / min {item.low_stock_threshold}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {low ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
                            Low Stock
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Healthy
                          </span>
                        )}
                      </td>
                      {canManage && (
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            className="px-2.5 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteProduct(item)}
                            className="px-2.5 py-1 rounded border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 cursor-pointer"
                          >
                            Delete
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Product modal dialog */}
      {formOpen && canManage && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProduct}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-5 space-y-4 shadow-lg"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              {editingProduct ? 'Edit Product' : 'Add New Product'}
            </h3>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    SKU
                  </label>
                  <input
                    type="text"
                    required
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 uppercase"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Category ID
                  </label>
                  {categories.length > 0 ? (
                    <select
                      value={selectedCategoryId}
                      onChange={(e) => setSelectedCategoryId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={String(c.id)}>
                          {c.name} (#{c.id})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="number"
                      min="1"
                      step="1"
                      required
                      value={selectedCategoryId}
                      onChange={(e) => setSelectedCategoryId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Unit Price (LKR)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Low-Stock Threshold
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={lowStockThreshold}
                    onChange={(e) => setLowStockThreshold(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              </div>

              {!editingProduct && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Initial Stock Quantity
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={stockQuantity}
                    onChange={(e) => setStockQuantity(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
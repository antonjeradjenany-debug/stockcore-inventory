export type PurchaseOrderStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED'
  | 'CANCELLED';

export interface Supplier {
  id: string;
  name: string;
  contact_number?: string | null;
  email?: string | null;
  address?: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface PurchaseOrderItem {
  id: string;
  product_id: string;
  product_name?: string;
  product_sku?: string;
  currency?: string;
  current_stock?: number;
  ordered_quantity: number;
  received_quantity: number;
  remaining_quantity: number;
  unit_price: string | number;
  line_total: string | number;
}

export interface PurchaseOrder {
  id: string;
  po_number: string;
  supplier_id: string;
  supplier_name?: string;
  supplier_contact?: string | null;
  supplier_email?: string | null;
  status: PurchaseOrderStatus;
  currency?: string;
  order_date: string;
  expected_delivery_date?: string | null;
  received_date?: string | null;
  total_amount: string | number;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
  items: PurchaseOrderItem[];
}

export interface PurchaseOrderSummaryResponse {
  overview: {
    currency?: string;
    total_orders: number;
    pending_orders: number;
    partially_received_orders: number;
    completed_orders: number;
    total_purchase_amount_lkr: number;
  };
  recent_activities: Array<{
    id: string;
    po_number: string;
    supplier_name: string;
    status: PurchaseOrderStatus;
    currency?: string;
    total_amount: string | number;
    updated_at: string;
  }>;
}

export interface ProductOption {
  id: string;
  name: string;
  sku?: string;
  category_name?: string;
  unit_price?: string | number;
  stock_quantity?: number;
  currency?: string;
}

export interface CreateSupplierPayload {
  name: string;
  contact_number?: string;
  email?: string;
  address?: string;
  is_active?: boolean;
}

export type UpdateSupplierPayload = Partial<CreateSupplierPayload>;

export interface CreatePurchaseOrderPayload {
  supplierId: string;
  expectedDeliveryDate?: string;
  notes?: string;
  items: Array<{
    productId: string;
    orderedQuantity: number;
    unitPrice: number;
  }>;
}

export interface ReceivePurchaseOrderPayload {
  notes?: string;
  items: Array<{
    productId: string;
    receiveQuantity: number;
  }>;
}

const API_BASE_URL =
  import.meta.env.VITE_API_URL?.replace(/\/$/, '') || 'http://localhost:5000';

async function requestJson<T>(
  path: string,
  token: string,
  options: RequestInit = {},
  onUnauthorized?: () => void
): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });

  if (res.status === 401) {
    onUnauthorized?.();
    throw new Error('Session expired. Please sign in again.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Request failed (${res.status})`);
  }

  return data as T;
}

// --- Suppliers API ---

export async function fetchSuppliers(
  token: string,
  params?: { search?: string; isActive?: 'all' | 'true' | 'false' },
  onUnauthorized?: () => void
): Promise<Supplier[]> {
  const qs = new URLSearchParams();
  if (params?.search?.trim()) qs.set('search', params.search.trim());
  if (params?.isActive && params.isActive !== 'all') {
    qs.set('isActive', params.isActive);
  }
  const queryStr = qs.toString() ? `?${qs.toString()}` : '';
  const data = await requestJson<Supplier[] | { suppliers?: Supplier[] }>(
    `/api/suppliers${queryStr}`,
    token,
    { method: 'GET' },
    onUnauthorized
  );
  return Array.isArray(data) ? data : data.suppliers ?? [];
}

export async function createSupplier(
  token: string,
  payload: CreateSupplierPayload,
  onUnauthorized?: () => void
): Promise<Supplier> {
  const data = await requestJson<Supplier | { supplier?: Supplier }>(
    '/api/suppliers',
    token,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    onUnauthorized
  );
  return 'supplier' in data && data.supplier ? data.supplier : (data as Supplier);
}

export async function updateSupplier(
  token: string,
  id: string,
  payload: UpdateSupplierPayload,
  onUnauthorized?: () => void
): Promise<Supplier> {
  const data = await requestJson<Supplier | { supplier?: Supplier }>(
    `/api/suppliers/${id}`,
    token,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
    onUnauthorized
  );
  return 'supplier' in data && data.supplier ? data.supplier : (data as Supplier);
}

// --- Purchase Orders API ---

export async function fetchPurchaseOrders(
  token: string,
  params?: {
    search?: string;
    status?: PurchaseOrderStatus | 'ALL';
    supplierId?: string;
    page?: number;
    limit?: number;
  },
  onUnauthorized?: () => void
): Promise<{
  purchaseOrders: PurchaseOrder[];
  pagination?: { page: number; limit: number; total: number; totalPages: number };
}> {
  const qs = new URLSearchParams();
  if (params?.search?.trim()) qs.set('search', params.search.trim());
  if (params?.status && params.status !== 'ALL') qs.set('status', params.status);
  if (params?.supplierId) qs.set('supplierId', params.supplierId);
  if (params?.page) qs.set('page', String(params.page));
  if (params?.limit) qs.set('limit', String(params.limit));

  const queryStr = qs.toString() ? `?${qs.toString()}` : '';
  const data = await requestJson<
    | PurchaseOrder[]
    | {
        purchaseOrders?: PurchaseOrder[];
        pagination?: { page: number; limit: number; total: number; totalPages: number };
      }
  >(`/api/purchase-orders${queryStr}`, token, { method: 'GET' }, onUnauthorized);

  if (Array.isArray(data)) {
    return { purchaseOrders: data };
  }
  return {
    purchaseOrders: data.purchaseOrders ?? [],
    pagination: data.pagination,
  };
}

export async function fetchPurchaseOrderById(
  token: string,
  id: string,
  onUnauthorized?: () => void
): Promise<PurchaseOrder> {
  const data = await requestJson<PurchaseOrder | { purchaseOrder?: PurchaseOrder }>(
    `/api/purchase-orders/${id}`,
    token,
    { method: 'GET' },
    onUnauthorized
  );
  return 'purchaseOrder' in data && data.purchaseOrder
    ? data.purchaseOrder
    : (data as PurchaseOrder);
}

export async function fetchPurchaseOrderSummary(
  token: string,
  onUnauthorized?: () => void
): Promise<PurchaseOrderSummaryResponse> {
  return requestJson<PurchaseOrderSummaryResponse>(
    '/api/purchase-orders/summary',
    token,
    { method: 'GET' },
    onUnauthorized
  );
}

export async function createPurchaseOrder(
  token: string,
  payload: CreatePurchaseOrderPayload,
  onUnauthorized?: () => void
): Promise<PurchaseOrder> {
  const data = await requestJson<PurchaseOrder | { purchaseOrder?: PurchaseOrder }>(
    '/api/purchase-orders',
    token,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    onUnauthorized
  );
  return 'purchaseOrder' in data && data.purchaseOrder
    ? data.purchaseOrder
    : (data as PurchaseOrder);
}

export async function updatePurchaseOrderStatus(
  token: string,
  id: string,
  status: PurchaseOrderStatus,
  onUnauthorized?: () => void
): Promise<PurchaseOrder> {
  const data = await requestJson<PurchaseOrder | { purchaseOrder?: PurchaseOrder }>(
    `/api/purchase-orders/${id}/status`,
    token,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    },
    onUnauthorized
  );
  return 'purchaseOrder' in data && data.purchaseOrder
    ? data.purchaseOrder
    : (data as PurchaseOrder);
}

export async function receivePurchaseOrderGoods(
  token: string,
  id: string,
  payload: ReceivePurchaseOrderPayload,
  onUnauthorized?: () => void
): Promise<PurchaseOrder> {
  const data = await requestJson<PurchaseOrder | { purchaseOrder?: PurchaseOrder }>(
    `/api/purchase-orders/${id}/receive`,
    token,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    onUnauthorized
  );
  return 'purchaseOrder' in data && data.purchaseOrder
    ? data.purchaseOrder
    : (data as PurchaseOrder);
}

// --- Products Helper for Create PO Line Items ---

export async function fetchProductsForPo(
  token: string,
  onUnauthorized?: () => void
): Promise<ProductOption[]> {
  const data = await requestJson<
    ProductOption[] | { products?: ProductOption[]; items?: ProductOption[] }
  >('/api/products?limit=100', token, { method: 'GET' }, onUnauthorized);

  if (Array.isArray(data)) return data;
  return data.products ?? data.items ?? [];
}
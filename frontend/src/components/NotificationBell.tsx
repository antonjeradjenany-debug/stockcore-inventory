import { useCallback, useEffect, useRef, useState } from 'react';

// Known notification categories emitted across inventory and account workflows
export type AppNotificationType =
  | 'LOW_STOCK'
  | 'OUT_OF_STOCK'
  | 'PRODUCT_CREATED'
  | 'PRODUCT_UPDATED'
  | 'STOCK_ADJUSTED'
  | 'ACCOUNT_ADMIN';

// Notification record returned by the REST API or streamed over SSE
export interface AppNotification {
  id: string;
  recipient_user_id?: string | null;
  type: AppNotificationType | string;
  title: string;
  message: string;
  entity_type?: string | null;
  entity_id?: string | null;
  is_read: boolean;
  read_at?: string | null;
  created_at: string;
}

// Props required to authenticate notification requests and handle expired sessions
interface NotificationBellProps {
  token: string;
  onUnauthorized: () => void;
}

// Base URL for StockCore backend API and SSE stream endpoints
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000';

// Format ISO timestamps as relative durations for recent events or locale date-time otherwise
function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;

  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;

  return date.toLocaleString('en-LK', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

// Return Tailwind badge styles matching the severity or domain of each notification type
function getTypeBadgeClass(type: string): string {
  switch (type) {
    case 'OUT_OF_STOCK':
      return 'bg-red-50 text-red-700 border-red-200';
    case 'LOW_STOCK':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'PRODUCT_CREATED':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'PRODUCT_UPDATED':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'STOCK_ADJUSTED':
      return 'bg-slate-100 text-slate-800 border-slate-200';
    case 'ACCOUNT_ADMIN':
    default:
      return 'bg-purple-50 text-purple-700 border-purple-200';
  }
}

// Convert raw notification type codes into concise human-readable labels
function formatTypeLabel(type: string): string {
  switch (type) {
    case 'LOW_STOCK':
      return 'Low Stock';
    case 'OUT_OF_STOCK':
      return 'Out of Stock';
    case 'PRODUCT_CREATED':
      return 'New Product';
    case 'PRODUCT_UPDATED':
      return 'Product Updated';
    case 'STOCK_ADJUSTED':
      return 'Stock Adjusted';
    case 'ACCOUNT_ADMIN':
      return 'Account / Admin';
    default:
      return type;
  }
}

/**
 * Header notification bell component that combines initial/periodic REST fetching,
 * real-time Server-Sent Events (SSE) updates, read-state mutations, and a
 * dropdown notification feed.
 */
export function NotificationBell({
  token,
  onUnauthorized,
}: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState('');

  const containerRef = useRef<HTMLDivElement | null>(null);

  // Load recent notifications and unread count from the REST endpoint
  const fetchNotifications = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');

    try {
      const res = await fetch(`${API_BASE}/api/notifications?limit=30`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.status === 401) {
        onUnauthorized();
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Failed to load notifications.');
        return;
      }

      const list: AppNotification[] = Array.isArray(data.notifications)
        ? data.notifications
        : [];
      setNotifications(list);
      setUnreadCount(
        typeof data.unreadCount === 'number'
          ? data.unreadCount
          : list.filter((n) => !n.is_read).length
      );
    } catch {
      setError('Unable to reach server for notifications.');
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized]);

  // Hydrate notifications, start periodic polling fallback, and subscribe to the SSE stream
  useEffect(() => {
    if (!token) return;

    fetchNotifications();
    const interval = window.setInterval(fetchNotifications, 30000);

    const streamUrl = `${API_BASE}/api/notifications/stream?token=${encodeURIComponent(
      token
    )}`;
    const source = new EventSource(streamUrl);

    // Prepend deduplicated incoming SSE notifications and increment unread badge if unread
    source.addEventListener('notification', (event) => {
      try {
        const incoming = JSON.parse(
          (event as MessageEvent).data
        ) as AppNotification;

        setNotifications((prev) => {
          if (prev.some((item) => item.id === incoming.id)) return prev;
          return [incoming, ...prev].slice(0, 30);
        });

        if (!incoming.is_read) {
          setUnreadCount((prev) => prev + 1);
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });

    source.onerror = () => {
      // Browser auto-reconnects; 30s polling remains active fallback
    };

    return () => {
      window.clearInterval(interval);
      source.close();
    };
  }, [token, fetchNotifications]);

  // Close the dropdown when clicking outside the bell container
  useEffect(() => {
    if (!open) return;

    const handleOutsideClick = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [open]);

  // Toggle dropdown visibility and refresh feed when opened
  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      fetchNotifications();
    }
  };

  // Mark a single notification as read on the backend and update local unread state
  const handleMarkAsRead = async (id: string) => {
    try {
      const res = await fetch(`${API_BASE}/api/notifications/${id}/read`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.status === 401) {
        onUnauthorized();
        return;
      }

      if (res.ok) {
        setNotifications((prev) =>
          prev.map((n) => (n.id === id ? { ...n, is_read: true } : n))
        );
        setUnreadCount((prev) => Math.max(0, prev - 1));
      }
    } catch {
      // Ignore transient error
    }
  };

  // Mark all unread notifications as read in a single batch request
  const handleMarkAllAsRead = async () => {
    if (unreadCount === 0) return;
    setMarkingAll(true);

    try {
      const res = await fetch(`${API_BASE}/api/notifications/read-all`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.status === 401) {
        onUnauthorized();
        return;
      }

      if (res.ok) {
        setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
        setUnreadCount(0);
      }
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      {/* Bell trigger button with unread count badge */}
      <button
        type="button"
        onClick={handleToggle}
        aria-label="Notifications"
        className="relative p-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition cursor-pointer"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>

        {unreadCount > 0 && (
          <span className="-top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-semibold flex items-center justify-center absolute">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown popover listing recent notifications */}
      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-lg z-30 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-900">
                Notifications
              </span>
              {unreadCount > 0 && (
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">
                  {unreadCount} unread
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={unreadCount === 0 || markingAll}
              onClick={handleMarkAllAsRead}
              className="text-[11px] font-medium text-slate-700 hover:text-slate-900 disabled:opacity-40 cursor-pointer"
            >
              {markingAll ? 'Marking...' : 'Mark all as read'}
            </button>
          </div>

          {error && (
            <div className="px-4 py-2.5 text-xs text-red-700 bg-red-50 border-b border-red-100">
              {error}
            </div>
          )}

          {/* Scrollable list of notification items */}
          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
            {loading && notifications.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-slate-500">
                Loading notifications...
              </div>
            ) : notifications.length === 0 ? (
              <div className="py-10 px-4 text-center">
                <p className="text-xs font-medium text-slate-700">
                  No notifications yet
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Stock alerts, product updates, and account notices will appear here.
                </p>
              </div>
            ) : (
              notifications.map((item) => (
                <div
                  key={item.id}
                  className={`px-4 py-3 text-xs transition ${
                    item.is_read ? 'bg-white' : 'bg-sky-50/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${getTypeBadgeClass(
                        item.type
                      )}`}
                    >
                      {formatTypeLabel(item.type)}
                    </span>
                    <span className="text-[11px] text-slate-400 shrink-0">
                      {formatTimestamp(item.created_at)}
                    </span>
                  </div>

                  <p className="font-semibold text-slate-900 mt-1.5">
                    {item.title}
                  </p>
                  <p className="text-slate-600 mt-0.5 leading-relaxed">
                    {item.message}
                  </p>

                  {!item.is_read && (
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={() => handleMarkAsRead(item.id)}
                        className="text-[11px] font-medium text-sky-700 hover:text-sky-900 cursor-pointer"
                      >
                        Mark as read
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
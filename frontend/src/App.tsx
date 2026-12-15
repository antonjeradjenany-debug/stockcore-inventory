import { useMemo, useState } from 'react';
import { AuthPage } from './components/AuthPage';
import { DashboardSummaryView } from './components/DashboardSummaryView';
import { InventoryOperationsView } from './components/InventoryOperationsView';
import { NotificationBell } from './components/NotificationBell';
import { ProcurementWorkspaceView } from './components/ProcurementWorkspaceView';
import { ProductsStockView } from './components/ProductsStockView';
import { UsersGovernanceView } from './components/UsersGovernanceView';
import { AuthResponse, AuthUser, logoutUser } from './services/authApi';

// Storage keys for persisting session credentials and user profile data
const TOKEN_KEY = 'inventory_access_token';
const REFRESH_KEY = 'inventory_refresh_token';
const USER_KEY = 'inventory_auth_user';

// Available workspace views rendered inside the authenticated shell
type WorkspaceTab =
  | 'overview'
  | 'products'
  | 'procurement'
  | 'operations'
  | 'governance';

// Navigation tab definition paired with allowed RBAC roles
interface NavTabItem {
  id: WorkspaceTab;
  label: string;
  roles: Array<'SUPER_ADMIN' | 'ADMIN' | 'STAFF'>;
}

// Ordered workspace navigation tabs filtered dynamically by user role
const NAV_TABS: NavTabItem[] = [
  { id: 'overview', label: 'Overview', roles: ['SUPER_ADMIN', 'ADMIN', 'STAFF'] },
  { id: 'products', label: 'Products & Stock', roles: ['SUPER_ADMIN', 'ADMIN', 'STAFF'] },
  {
    id: 'procurement',
    label: 'Suppliers & POs',
    roles: ['SUPER_ADMIN', 'ADMIN', 'STAFF'],
  },
  { id: 'operations', label: 'Inventory Operations', roles: ['SUPER_ADMIN', 'ADMIN'] },
  { id: 'governance', label: 'Users & Governance', roles: ['SUPER_ADMIN'] },
];

// Read a persisted value from localStorage first, falling back to sessionStorage
function readStorage(key: string): string {
  return localStorage.getItem(key) || sessionStorage.getItem(key) || '';
}

// Hydrate and parse the stored AuthUser object if present
function loadUser(): AuthUser | null {
  const raw = readStorage(USER_KEY);
  if (!raw) return null;

  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

// Normalize arbitrary role strings into the three canonical RBAC tiers
function normalizeRole(role?: string): 'SUPER_ADMIN' | 'ADMIN' | 'STAFF' {
  const upper = (role || '').toUpperCase();
  if (upper === 'SUPER_ADMIN') return 'SUPER_ADMIN';
  if (upper === 'ADMIN') return 'ADMIN';
  return 'STAFF';
}

// Map the normalized role to a descriptive workspace title in the top bar
function getRoleDestination(role?: string): string {
  switch (normalizeRole(role)) {
    case 'SUPER_ADMIN':
      return 'System & Role Governance Console';
    case 'ADMIN':
      return 'Store & Inventory Operations Overview';
    case 'STAFF':
    default:
      return 'Staff Stock & Summary Workspace';
  }
}

// Return Tailwind badge classes styled for each RBAC role tier
function getRoleBadgeClass(role?: string): string {
  switch (normalizeRole(role)) {
    case 'SUPER_ADMIN':
      return 'bg-purple-50 text-purple-700 border-purple-200';
    case 'ADMIN':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'STAFF':
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

// Derive up to two uppercase initials from a display name or email fallback
function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
- Root StockCore application shell managing authentication persistence, RBAC
- tab visibility, top-level navigation, real-time notifications, and active
- workspace views.
 */
export default function App() {
  const [token, setToken] = useState<string>(() => readStorage(TOKEN_KEY));
  const [refreshToken, setRefreshToken] = useState<string>(() =>
    readStorage(REFRESH_KEY)
  );
  const [user, setUser] = useState<AuthUser | null>(() => loadUser());
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');

  const normalizedRole = normalizeRole(user?.role);

  // Filter navigation tabs to match the current user's role permissions
  const visibleTabs = useMemo(
    () => NAV_TABS.filter((tab) => tab.roles.includes(normalizedRole)),
    [normalizedRole]
  );

  // Guard against stale tab selection when role changes or restricted tabs are hidden
  const currentTab: WorkspaceTab = visibleTabs.some((t) => t.id === activeTab)
    ? activeTab
    : 'overview';

  // Persist session credentials in localStorage (rememberMe) or sessionStorage and reset to overview
  const handleAuthSuccess = (auth: AuthResponse, rememberMe: boolean) => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(USER_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(USER_KEY);

    const storage = rememberMe ? localStorage : sessionStorage;
    storage.setItem(TOKEN_KEY, auth.token);
    if (auth.refreshToken) {
      storage.setItem(REFRESH_KEY, auth.refreshToken);
    }
    if (auth.user) {
      storage.setItem(USER_KEY, JSON.stringify(auth.user));
    }

    setToken(auth.token);
    setRefreshToken(auth.refreshToken || '');
    setUser(auth.user ?? null);
    setActiveTab('overview');
  };

  // Revoke the refresh token on the server when possible and always clear client session state
  const handleLogout = async () => {
    try {
      await logoutUser(refreshToken || undefined);
    } catch {
      // Ignore network/token errors during logout and always clear local session
    } finally {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(REFRESH_KEY);
      localStorage.removeItem(USER_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(REFRESH_KEY);
      sessionStorage.removeItem(USER_KEY);
      setToken('');
      setRefreshToken('');
      setUser(null);
      setActiveTab('overview');
    }
  };

  // Render the standalone authentication screen when no access token is present
  if (!token) {
    return <AuthPage onSuccess={handleAuthSuccess} />;
  }

  const displayName =
    user?.fullName || user?.full_name || user?.email || 'User';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Sticky application header with workspace title, role badge, user info, notifications, and logout */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200/90 px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-slate-900 text-sky-400 flex items-center justify-center shrink-0">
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
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
              <line x1="12" y1="22.08" x2="12" y2="12" />
            </svg>
          </div>

          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-sm font-semibold text-slate-900 truncate">
              {getRoleDestination(user?.role)}
            </span>
            {user?.role && (
              <span
                className={`hidden sm:inline-flex items-center text-[11px] font-semibold px-2.5 py-0.5 rounded-full border shrink-0 ${getRoleBadgeClass(
                  user.role
                )}`}
              >
                {normalizedRole}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden md:flex items-center gap-2 pr-1">
            <span className="w-7 h-7 rounded-full bg-slate-900 text-white text-[11px] font-semibold flex items-center justify-center">
              {getInitials(displayName)}
            </span>
            <span className="text-xs font-medium text-slate-700 max-w-[180px] truncate">
              {displayName}
            </span>
          </div>

          <NotificationBell token={token} onUnauthorized={handleLogout} />

          <button
            type="button"
            onClick={handleLogout}
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 active:bg-slate-100 transition cursor-pointer"
          >
            Logout
          </button>
        </div>
      </header>

      {/* Role-filtered workspace tab bar */}
      <nav
        aria-label="Workspace navigation"
        className="bg-white border-b border-slate-200/80 px-4 sm:px-6"
      >
        <div className="max-w-7xl mx-auto flex items-center gap-1 overflow-x-auto">
          {visibleTabs.map((tab) => {
            const isActive = currentTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2.5 text-xs font-medium border-b-2 whitespace-nowrap transition cursor-pointer ${
                  isActive
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800 hover:border-slate-300'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Active workspace view container */}
      <main className="flex-1">
        {currentTab === 'overview' ? (
          <DashboardSummaryView token={token} onUnauthorized={handleLogout} />
        ) : currentTab === 'products' ? (
          <ProductsStockView
            token={token}
            role={normalizedRole}
            onUnauthorized={handleLogout}
          />
        ) : currentTab === 'procurement' ? (
          <ProcurementWorkspaceView
            token={token}
            role={normalizedRole}
            onUnauthorized={handleLogout}
          />
        ) : currentTab === 'operations' ? (
          <InventoryOperationsView
            token={token}
            role={normalizedRole}
            onUnauthorized={handleLogout}
          />
        ) : (
          <UsersGovernanceView
            token={token}
            role={normalizedRole}
            currentUserId={user?.id}
            onUnauthorized={handleLogout}
          />
        )}
      </main>
    </div>
  );
}
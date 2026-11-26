import { FormEvent, useCallback, useEffect, useState } from 'react';

// User account record returned by the governance users endpoint
interface ManagedUser {
  id: string;
  full_name: string;
  email: string;
  auth_provider?: string;
  role_id: number;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'STAFF';
  is_active: boolean;
  last_login_at?: string | null;
  created_at: string;
}

// Audit trail record representing an administrative or system action
interface AuditLogEntry {
  id: string;
  actor_user_id: string | null;
  actor_name?: string | null;
  actor_email?: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  created_at: string;
}

// Props required to enforce SUPER_ADMIN access and handle expired sessions
interface UsersGovernanceViewProps {
  token: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'STAFF';
  currentUserId?: string;
  onUnauthorized: () => void;
}

// Base URL for StockCore backend API endpoints
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000';

// Format ISO timestamps in en-LK locale, falling back to 'Never' when absent
function formatTimestamp(iso?: string | null): string {
  if (!iso) return 'Never';

  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;

  return d.toLocaleString('en-LK', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

/**
 * Super-admin governance console for provisioning user accounts, changing RBAC
 * roles, activating or deactivating users, and reviewing system audit logs.
 */
export function UsersGovernanceView({
  token,
  role,
  currentUserId,
  onUnauthorized,
}: UsersGovernanceViewProps) {
  // Restrict governance operations exclusively to SUPER_ADMIN users
  const isSuperAdmin = role === 'SUPER_ADMIN';

  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // New user provisioning form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newRole, setNewRole] = useState<'SUPER_ADMIN' | 'ADMIN' | 'STAFF'>('ADMIN');
  const [creating, setCreating] = useState(false);

  // Fetch user accounts and recent audit log entries in parallel
  const loadGovernanceData = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError('');

    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [usersRes, logsRes] = await Promise.all([
        fetch(`${API_BASE}/api/governance/users`, { headers }),
        fetch(`${API_BASE}/api/governance/audit-logs?limit=30`, { headers }),
      ]);

      if (usersRes.status === 401 || logsRes.status === 401) {
        onUnauthorized();
        return;
      }

      const usersData = await usersRes.json();
      if (!usersRes.ok) {
        setError(usersData.message || 'Failed to load users.');
        return;
      }
      setUsers(Array.isArray(usersData.users) ? usersData.users : []);

      if (logsRes.ok) {
        const logsData = await logsRes.json();
        setAuditLogs(Array.isArray(logsData.logs) ? logsData.logs : []);
      }
    } catch {
      setError('Unable to reach server while loading governance data.');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, token, onUnauthorized]);

  // Load governance data on mount and when authentication or role context changes
  useEffect(() => {
    loadGovernanceData();
  }, [loadGovernanceData]);

  // Provision a new user account with the selected RBAC role and refresh records
  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError('');
    setNotice('');

    try {
      const res = await fetch(`${API_BASE}/api/governance/users`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim(),
          password,
          role: newRole,
        }),
      });

      if (res.status === 401) {
        onUnauthorized();
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Failed to create user.');
        return;
      }

      // Reset create form inputs and collapse panel after successful creation
      setFullName('');
      setEmail('');
      setPassword('');
      setNewRole('ADMIN');
      setShowCreateForm(false);
      setNotice(data.message || 'User account created.');
      await loadGovernanceData();
    } catch {
      setError('Network error while creating user.');
    } finally {
      setCreating(false);
    }
  };

  // Update a user's RBAC role assignment and refresh governance state
  const handleRoleChange = async (
    userId: string,
    nextRole: 'SUPER_ADMIN' | 'ADMIN' | 'STAFF'
  ) => {
    setError('');
    setNotice('');

    try {
      const res = await fetch(`${API_BASE}/api/governance/users/${userId}/role`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ role: nextRole }),
      });

      if (res.status === 401) {
        onUnauthorized();
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Failed to update role.');
        return;
      }

      setNotice(data.message || 'User role updated.');
      await loadGovernanceData();
    } catch {
      setError('Network error while updating role.');
    }
  };

  // Toggle whether a user account is active or deactivated
  const handleToggleActive = async (target: ManagedUser) => {
    setError('');
    setNotice('');

    try {
      const res = await fetch(
        `${API_BASE}/api/governance/users/${target.id}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ isActive: !target.is_active }),
        }
      );

      if (res.status === 401) {
        onUnauthorized();
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Failed to update account status.');
        return;
      }

      setNotice(data.message || 'User status updated.');
      await loadGovernanceData();
    } catch {
      setError('Network error while updating user status.');
    }
  };

  // Render an access-restricted notice when viewed by non-SUPER_ADMIN roles
  if (!isSuperAdmin) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <div className="bg-white border border-slate-200/90 rounded-xl p-6 text-xs text-slate-600">
          Users &amp; Governance is restricted exclusively to{' '}
          <strong>SUPER_ADMIN</strong>.
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Header bar with create-user toggle */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Users &amp; Governance Console
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Provision accounts, manage RBAC roles, toggle account status, and review system audit logs.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((prev) => !prev)}
          className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition cursor-pointer self-start sm:self-auto"
        >
          {showCreateForm ? 'Close Form' : '+ Create User'}
        </button>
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

      {/* Collapsible form for creating new user accounts */}
      {showCreateForm && (
        <form
          onSubmit={handleCreateUser}
          className="bg-white border border-slate-200/90 rounded-xl p-5 grid grid-cols-1 md:grid-cols-4 gap-3 items-end text-xs"
        >
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Full Name
            </label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Nimal Perera"
              className="w-full px-3 py-2 rounded-lg border border-slate-300"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Email
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin2@store.com"
              className="w-full px-3 py-2 rounded-lg border border-slate-300"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Password (min 8 chars)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3 py-2 rounded-lg border border-slate-300"
            />
          </div>

          <div className="flex gap-2">
            <div className="flex-1">
              <label className="block font-medium text-slate-700 mb-1">
                Role
              </label>
              <select
                value={newRole}
                onChange={(e) =>
                  setNewRole(e.target.value as 'SUPER_ADMIN' | 'ADMIN' | 'STAFF')
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
              >
                <option value="STAFF">STAFF</option>
                <option value="ADMIN">ADMIN</option>
                <option value="SUPER_ADMIN">SUPER_ADMIN</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {creating ? 'Creating...' : 'Save'}
            </button>
          </div>
        </form>
      )}

      {/* User accounts management table */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            User Accounts ({users.length})
          </h3>
          <button
            type="button"
            onClick={loadGovernanceData}
            className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            Refresh
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">User</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Last Login</th>
                <th className="py-3 px-4 text-right">Account Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-8 px-4 text-center text-slate-500">
                    Loading users...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 px-4 text-center text-slate-500">
                    No users found.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  // Prevent an active user from deactivating their own account
                  const isSelf = Boolean(currentUserId && currentUserId === u.id);

                  return (
                    <tr key={u.id} className="hover:bg-slate-50/60">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">
                          {u.full_name}
                        </div>
                        <div className="text-[11px] text-slate-500">{u.email}</div>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={u.role}
                          onChange={(e) =>
                            handleRoleChange(
                              u.id,
                              e.target.value as 'SUPER_ADMIN' | 'ADMIN' | 'STAFF'
                            )
                          }
                          className="px-2.5 py-1 rounded border border-slate-300 bg-white text-xs font-medium text-slate-800"
                        >
                          <option value="STAFF">STAFF</option>
                          <option value="ADMIN">ADMIN</option>
                          <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                        </select>
                      </td>
                      <td className="py-3 px-4">
                        {u.is_active ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-red-50 text-red-700 border border-red-200">
                            Inactive
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {formatTimestamp(u.last_login_at)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          disabled={isSelf && u.is_active}
                          onClick={() => handleToggleActive(u)}
                          className="px-2.5 py-1 rounded border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                        >
                          {u.is_active ? 'Deactivate' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* System audit logs table */}
      <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Audit Logs ({auditLogs.length})
          </h3>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Summary</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={4} className="py-8 px-4 text-center text-slate-500">
                    Loading audit logs...
                  </td>
                </tr>
              ) : auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 px-4 text-center text-slate-500">
                    No audit logs found.
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/60">
                    <td className="py-3 px-4">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono font-medium bg-slate-100 text-slate-800">
                        {log.action}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-800">{log.summary}</td>
                    <td className="py-3 px-4 text-slate-600">
                      {log.actor_email || log.actor_name || log.actor_user_id || 'System'}
                    </td>
                    <td className="py-3 px-4 text-slate-500 whitespace-nowrap">
                      {formatTimestamp(log.created_at)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
import React, { useState } from 'react';
import { Edit2, FolderOpen, Plus, ShieldAlert, UserCheck, UserX, X } from 'lucide-react';
import {
  calculateClientBalances,
  formatPaisaToNpr,
  isValidEmployeeId,
  isValidRequiredEmail,
  normalizeEmployeeId,
} from '../lib/domain';
import {
  createEmployeeInvite,
  updateEmployeeProfileAndStatus,
  type ClientRecord,
  type EmployeeInviteRecord,
} from '../lib/portalApi';
import { ConfirmModal } from './ConfirmModal';

export function EmployeesView({
  invites,
  clients,
  loading,
  onRefresh,
  onOpenEmployeeCollection,
  onToast,
}: {
  invites: EmployeeInviteRecord[];
  clients: ClientRecord[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenEmployeeCollection: (employeeUidOrId: string) => void;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingInvite, setEditingInvite] = useState<EmployeeInviteRecord | null>(null);
  const [employeeId, setEmployeeId] = useState('');
  const [employeeName, setEmployeeName] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [accountPassword, setAccountPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [toggleTarget, setToggleTarget] = useState<EmployeeInviteRecord | null>(null);
  const [toggling, setToggling] = useState(false);

  const openCreateModal = () => {
    setEditingInvite(null);
    setEmployeeId('');
    setEmployeeName('');
    setLoginEmail('');
    setAccountPassword('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (invite: EmployeeInviteRecord) => {
    setEditingInvite(invite);
    setEmployeeId(invite.employeeId);
    setEmployeeName(invite.employeeName);
    setLoginEmail(invite.email);
    setAccountPassword('');
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!isValidEmployeeId(employeeId)) {
      setFormError('Employee ID must be 2–32 characters (letters, numbers, hyphens, or underscores).');
      return;
    }
    if (employeeName.trim().length < 2 || employeeName.trim().length > 120) {
      setFormError('Employee Name must be between 2 and 120 characters.');
      return;
    }
    if (!isValidRequiredEmail(loginEmail)) {
      setFormError('Enter a valid login email address for provisioning the employee account.');
      return;
    }
    if (accountPassword.trim() && accountPassword.trim().length < 6) {
      setFormError('Password must be at least 6 characters long if provided.');
      return;
    }

    setSaving(true);
    try {
      if (editingInvite) {
        await updateEmployeeProfileAndStatus({
          inviteId: editingInvite.id,
          claimedUid: editingInvite.claimedUid,
          employeeId,
          employeeName,
          email: loginEmail,
          active: editingInvite.active,
          newPassword: accountPassword.trim() || undefined,
          reasonSummary: `Updated employee ${editingInvite.employeeId} -> ${normalizeEmployeeId(employeeId)} (${employeeName.trim()})`,
        });
        onToast('success', 'Employee profile updated and recorded in audit log.');
      } else {
        await createEmployeeInvite({
          employeeId,
          employeeName,
          email: loginEmail,
          initialPassword: accountPassword.trim() || undefined,
        });
        onToast(
          'success',
          accountPassword.trim()
            ? `Provisioned ${normalizeEmployeeId(employeeId)} with direct password login.`
            : `Provisioned ${normalizeEmployeeId(employeeId)}. They can activate their account at sign-in.`,
        );
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save employee.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!toggleTarget) return;
    setToggling(true);
    const nextActive = !toggleTarget.active;
    try {
      await updateEmployeeProfileAndStatus({
        inviteId: toggleTarget.id,
        claimedUid: toggleTarget.claimedUid,
        employeeId: toggleTarget.employeeId,
        employeeName: toggleTarget.employeeName,
        email: toggleTarget.email,
        active: nextActive,
        reasonSummary: `${nextActive ? 'Reactivated' : 'Deactivated'} employee ${toggleTarget.employeeId} (${toggleTarget.employeeName})`,
      });
      onToast(
        'success',
        `Employee ${toggleTarget.employeeId} has been ${nextActive ? 'activated' : 'deactivated'}.`,
      );
      setToggleTarget(null);
      await onRefresh();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update employee status.');
    } finally {
      setToggling(false);
    }
  };

  const getEmployeeStats = (invite: EmployeeInviteRecord) => {
    const empClients = clients.filter(
      (c) =>
        (invite.claimedUid && c.employeeUid === invite.claimedUid) ||
        c.employeeId === invite.employeeId,
    );
    let totalCollectionPaisa = 0;
    let totalPaidPaisa = 0;
    let totalPendingPaisa = 0;
    for (const c of empClients) {
      const bal = calculateClientBalances(
        c.totalCollectionPaisa,
        c.confirmedPaidPaisa,
        c.approvedAdjustmentPaisa,
      );
      totalCollectionPaisa += bal.totalCollectionPaisa;
      totalPaidPaisa += bal.netPaidPaisa;
      totalPendingPaisa += bal.pendingPaisa;
    }
    return {
      fileCount: empClients.length,
      totalCollectionPaisa,
      totalPaidPaisa,
      totalPendingPaisa,
    };
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Employee Directory</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Provision staff accounts using Employee ID and Employee Name. Records are preserved via
            deactivation rather than deletion.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Employee
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-10 bg-slate-100 rounded" />
            ))}
          </div>
        ) : invites.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <ShieldAlert className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-medium text-slate-900">No employees provisioned yet</div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Add an employee with their unique Employee ID, Employee Name, and assigned login
              email to grant portal access.
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Add First Employee
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Employee ID</th>
                  <th className="py-3 px-4">Employee Name</th>
                  <th className="py-3 px-4">Account Status</th>
                  <th className="py-3 px-4 text-right">Client Files</th>
                  <th className="py-3 px-4 text-right">Total Collection</th>
                  <th className="py-3 px-4 text-right">Total Paid</th>
                  <th className="py-3 px-4 text-right">Total Pending</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {invites.map((invite) => {
                  const stats = getEmployeeStats(invite);
                  return (
                    <tr key={invite.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4 font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                        {invite.employeeId}
                      </td>
                      <td className="py-3 px-4 text-slate-900 font-medium">
                        {invite.employeeName}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {!invite.active ? (
                          <span className="text-red-700 font-medium">Deactivated</span>
                        ) : invite.claimedUid ? (
                          <span className="text-emerald-700 font-medium">Active</span>
                        ) : (
                          <span className="text-amber-700 font-medium">
                            Provisioned (Awaiting Activation)
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-slate-700">
                        {stats.fileCount}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-slate-900 whitespace-nowrap">
                        {formatPaisaToNpr(stats.totalCollectionPaisa, false)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-emerald-700 whitespace-nowrap">
                        {formatPaisaToNpr(stats.totalPaidPaisa, false)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-amber-700 whitespace-nowrap">
                        {formatPaisaToNpr(stats.totalPendingPaisa, false)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenEmployeeCollection(invite.claimedUid || invite.employeeId)
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                            title="Open employee collection list"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            Files
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(invite)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                            title="Edit employee ID, name, or password"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setToggleTarget(invite)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border ${
                              invite.active
                                ? 'text-red-700 border-red-200 bg-red-50 hover:bg-red-100'
                                : 'text-emerald-700 border-emerald-200 bg-emerald-50 hover:bg-emerald-100'
                            }`}
                          >
                            {invite.active ? (
                              <>
                                <UserX className="w-3.5 h-3.5" />
                                Deactivate
                              </>
                            ) : (
                              <>
                                <UserCheck className="w-3.5 h-3.5" />
                                Activate
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Employee Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {editingInvite ? 'Edit Employee Profile' : 'Provision New Employee'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveEmployee} className="space-y-4">
              <div>
                <label htmlFor="emp-id" className="block text-sm font-medium text-slate-700 mb-1">
                  Employee ID *
                </label>
                <input
                  id="emp-id"
                  type="text"
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value.toUpperCase())}
                  placeholder="EMP001"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  required
                />
              </div>

              <div>
                <label htmlFor="emp-name" className="block text-sm font-medium text-slate-700 mb-1">
                  Employee Name *
                </label>
                <input
                  id="emp-name"
                  type="text"
                  value={employeeName}
                  onChange={(e) => setEmployeeName(e.target.value)}
                  placeholder="Full legal name"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  required
                />
              </div>

              <div className="pt-2 border-t border-slate-100">
                <label htmlFor="emp-email" className="block text-sm font-medium text-slate-700 mb-1">
                  Assigned Account Email (Login Credential) *
                </label>
                <input
                  id="emp-email"
                  type="email"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="employee@worklink.com.np"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  required
                />
              </div>

              <div>
                <label htmlFor="emp-password" className="block text-sm font-medium text-slate-700 mb-1">
                  {editingInvite
                    ? 'Reset Password (Optional)'
                    : 'Initial Password (Optional, min 6 chars)'}
                </label>
                <input
                  id="emp-password"
                  type="password"
                  autoComplete="new-password"
                  value={accountPassword}
                  onChange={(e) => setAccountPassword(e.target.value)}
                  placeholder={
                    editingInvite
                      ? 'Leave blank to keep current password'
                      : 'Leave blank to let staff set password at activation'
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <p className="mt-1 text-xs text-slate-500">
                  Stored securely as a salted cryptographic hash in internal SQLite.
                </p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingInvite ? 'Save Changes' : 'Provision Employee'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(toggleTarget)}
        title={toggleTarget?.active ? 'Deactivate Employee Access' : 'Reactivate Employee Access'}
        description={
          toggleTarget?.active
            ? `Deactivating ${toggleTarget.employeeId} (${toggleTarget.employeeName}) will immediately revoke their portal sign-in and file access while preserving all client records and payment history.`
            : `Reactivating ${toggleTarget?.employeeId} (${toggleTarget?.employeeName}) will restore access to their assigned client collection files.`
        }
        confirmLabel={toggleTarget?.active ? 'Deactivate Account' : 'Activate Account'}
        danger={Boolean(toggleTarget?.active)}
        busy={toggling}
        onConfirm={handleConfirmToggle}
        onCancel={() => setToggleTarget(null)}
      />
    </div>
  );
}

import React from 'react';
import {
  ArrowUpRight,
  FileWarning,
  FolderOpen,
  Plus,
  Users,
} from 'lucide-react';
import {
  calculateClientBalances,
  formatDateTime,
  formatPaisaToNpr,
  maskPassportNumber,
  type UserRole,
} from '../lib/domain';
import type {
  AuditLogRecord,
  ClientRecord,
  EmployeeInviteRecord,
} from '../lib/firestoreApi';

export function DashboardView({
  role,
  loading,
  clients,
  invites,
  auditLogs,
  onOpenClient,
  onNewClient,
  onNavigate,
}: {
  role: UserRole;
  loading: boolean;
  clients: ClientRecord[];
  invites: EmployeeInviteRecord[];
  auditLogs: AuditLogRecord[];
  onOpenClient: (clientId: string, initialTab?: 'payments' | 'documents' | 'export') => void;
  onNewClient: () => void;
  onNavigate: (view: string) => void;
}) {
  const activeEmployeesCount = invites.filter((i) => i.active).length;

  let totalCollectionPaisa = 0;
  let totalPaidPaisa = 0;
  let totalPendingPaisa = 0;
  let incompleteDocsCount = 0;

  for (const c of clients) {
    const bal = calculateClientBalances(
      c.totalCollectionPaisa,
      c.confirmedPaidPaisa,
      c.approvedAdjustmentPaisa,
    );
    totalCollectionPaisa += bal.totalCollectionPaisa;
    totalPaidPaisa += bal.netPaidPaisa;
    totalPendingPaisa += bal.pendingPaisa;
    if (c.documentStatus !== 'complete') {
      incompleteDocsCount += 1;
    }
  }

  const recentClients = clients.slice(0, 6);
  const incompleteClients = clients.filter((c) => c.documentStatus !== 'complete').slice(0, 6);
  const recentPaymentLogs = auditLogs
    .filter((l) => l.targetType === 'payment' || l.targetType === 'adjustment')
    .slice(0, 6);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
          {Array.from({ length: role === 'admin' ? 5 : 4 }).map((_, idx) => (
            <div key={idx} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <div className="h-3 w-24 bg-slate-200 rounded" />
              <div className="h-7 w-32 bg-slate-200 rounded" />
            </div>
          ))}
        </div>
        <div className="bg-white border border-slate-200 rounded-xl h-64" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {role === 'admin' ? 'Executive Operations Overview' : 'My Collection Workspace'}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {role === 'admin'
              ? 'Live summary across all employee collection files, balances, and identity document reviews.'
              : 'Live totals for your assigned client collection files and document uploads.'}
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onNewClient}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Client File
          </button>
        </div>
      </div>

      {/* KPI Summary Grid */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          role === 'admin' ? 'xl:grid-cols-5' : 'xl:grid-cols-4'
        } gap-4`}
      >
        {role === 'admin' && (
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs font-medium text-slate-500">Active Employees</div>
            <div className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
              {activeEmployeesCount}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('employees')}
              className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
            >
              Manage directory <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Client Files</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
            {clients.length}
          </div>
          <div className="mt-3 text-xs text-slate-500">
            {incompleteDocsCount} incomplete document {incompleteDocsCount === 1 ? 'file' : 'files'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Collection</div>
          <div className="mt-2 text-xl font-bold text-slate-900 font-mono-tabular">
            {formatPaisaToNpr(totalCollectionPaisa)}
          </div>
          <div className="mt-3 text-xs text-slate-500">Agreed client collection</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Paid Amount</div>
          <div className="mt-2 text-xl font-bold text-emerald-700 font-mono-tabular">
            {formatPaisaToNpr(totalPaidPaisa)}
          </div>
          <div className="mt-3 text-xs text-slate-500">Confirmed less adjustments</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Total Pending Amount</div>
          <div className="mt-2 text-xl font-bold text-amber-700 font-mono-tabular">
            {formatPaisaToNpr(totalPendingPaisa)}
          </div>
          <div className="mt-3 text-xs text-slate-500">Outstanding receivable</div>
        </div>
      </div>

      {/* Main Content Two-Column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Recent Client Submissions</h2>
            <button
              type="button"
              onClick={() => onNavigate('collections')}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              View all files
            </button>
          </div>

          {recentClients.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <FolderOpen className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-medium text-slate-900">No client files recorded yet</div>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Create a client collection record to start tracking payments and uploading identity
                documents.
              </p>
              <button
                type="button"
                onClick={onNewClient}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" />
                Add First Client File
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">File Date</th>
                    <th className="py-2.5 px-4">Client</th>
                    {role === 'admin' && <th className="py-2.5 px-4">Employee</th>}
                    <th className="py-2.5 px-4 text-right">Collection</th>
                    <th className="py-2.5 px-4 text-right">Pending</th>
                    <th className="py-2.5 px-4">Documents</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {recentClients.map((client) => {
                    const bal = calculateClientBalances(
                      client.totalCollectionPaisa,
                      client.confirmedPaidPaisa,
                      client.approvedAdjustmentPaisa,
                    );
                    return (
                      <tr
                        key={client.id}
                        onClick={() => onOpenClient(client.id)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4 text-xs text-slate-600 font-mono-tabular whitespace-nowrap">
                          {client.fileDate}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{client.clientName}</div>
                          <div className="text-xs text-slate-500 font-mono-tabular">
                            {maskPassportNumber(client.passportNumber)}
                          </div>
                        </td>
                        {role === 'admin' && (
                          <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                            {client.employeeId} · {client.employeeName}
                          </td>
                        )}
                        <td className="py-3 px-4 text-right font-mono-tabular text-slate-900 whitespace-nowrap">
                          {formatPaisaToNpr(bal.totalCollectionPaisa, false)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-amber-700 whitespace-nowrap">
                          {formatPaisaToNpr(bal.pendingPaisa, false)}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          <span
                            className={
                              client.documentStatus === 'complete'
                                ? 'text-emerald-700 font-medium'
                                : 'text-amber-700 font-medium'
                            }
                          >
                            {client.documentStatus === 'complete'
                              ? 'Complete (4/4)'
                              : `Incomplete (${client.requiredDocsCount}/4)`}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Column: Incomplete Documents & Payment Activity */}
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileWarning className="w-4 h-4 text-amber-600" />
                <h2 className="text-sm font-semibold text-slate-900">Missing Documents</h2>
              </div>
              <span className="text-xs font-mono-tabular text-slate-500">
                {incompleteDocsCount}
              </span>
            </div>
            {incompleteClients.length === 0 ? (
              <div className="p-5 text-xs text-slate-500">
                All recorded client files have their 4 required document slots uploaded.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {incompleteClients.map((client) => (
                  <li key={client.id}>
                    <button
                      type="button"
                      onClick={() => onOpenClient(client.id, 'documents')}
                      className="w-full px-5 py-3 text-left hover:bg-slate-50 flex items-center justify-between gap-3 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 truncate">
                          {client.clientName}
                        </div>
                        <div className="text-xs text-slate-500">
                          {client.employeeId} · {client.requiredDocsCount}/4 required slots
                        </div>
                      </div>
                      <span className="text-xs font-medium text-blue-700 shrink-0">Upload</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {role === 'admin' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-slate-600" />
                  <h2 className="text-sm font-semibold text-slate-900">Recent Payment Activity</h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('audit')}
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  Audit log
                </button>
              </div>
              {recentPaymentLogs.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">No payment events recorded yet.</div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {recentPaymentLogs.map((log) => (
                    <li key={log.id} className="px-5 py-3 space-y-0.5">
                      <div className="text-xs font-medium text-slate-900">{log.summary}</div>
                      <div className="text-xs text-slate-500 font-mono-tabular">
                        {log.action} · {formatDateTime(log.createdAt)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import { History, Search } from 'lucide-react';
import { formatDateTime } from '../lib/domain';
import type { AuditLogRecord } from '../lib/firestoreApi';

export function AuditLogView({
  logs,
  loading,
}: {
  logs: AuditLogRecord[];
  loading: boolean;
}) {
  const [targetFilter, setTargetFilter] = useState<'all' | AuditLogRecord['targetType']>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (targetFilter !== 'all' && l.targetType !== targetFilter) return false;
      if (
        q &&
        !l.action.toLowerCase().includes(q) &&
        !l.summary.toLowerCase().includes(q) &&
        !l.actorUid.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [logs, targetFilter, search]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Security &amp; Operational Audit Log</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Immutable, append-only record of logins, provisioning, client updates, payments,
          adjustments, and document reviews.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search action, summary, or actor UID..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <select
          value={targetFilter}
          onChange={(e) => setTargetFilter(e.target.value as 'all' | AuditLogRecord['targetType'])}
          aria-label="Filter audit logs by category"
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="all">All Categories</option>
          <option value="auth">Authentication</option>
          <option value="employee">Employees</option>
          <option value="client">Clients</option>
          <option value="payment">Payments</option>
          <option value="adjustment">Adjustments</option>
          <option value="document">Documents</option>
          <option value="report">Reports</option>
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-9 bg-slate-100 rounded" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <History className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-medium text-slate-900">No audit events recorded</div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Actor Role</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 text-xs font-mono-tabular text-slate-600 whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium capitalize text-slate-700 whitespace-nowrap">
                      {log.actorRole}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-3 px-4 text-xs capitalize text-slate-600 whitespace-nowrap">
                      {log.targetType}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">{log.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

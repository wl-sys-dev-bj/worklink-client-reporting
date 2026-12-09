import React, { useMemo, useState } from 'react';
import { CheckCircle2, FileCheck2, FileWarning } from 'lucide-react';
import { maskPassportNumber, type UserRole } from '../lib/domain';
import type { ClientRecord } from '../lib/firestoreApi';

export function DocumentsQueueView({
  role,
  clients,
  loading,
  onOpenClient,
}: {
  role: UserRole;
  clients: ClientRecord[];
  loading: boolean;
  onOpenClient: (clientId: string, initialTab?: 'payments' | 'documents' | 'export') => void;
}) {
  const [filter, setFilter] = useState<'all' | 'incomplete' | 'complete'>('incomplete');

  const items = useMemo(() => {
    return clients.filter((c) => {
      if (filter === 'all') return true;
      return c.documentStatus === filter;
    });
  }, [clients, filter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {role === 'admin' ? 'Document Completeness & Review' : 'Client Document Checklist'}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track the 4 required identity slots (Passport, Citizenship Front/Back, Photo) and
            supporting files.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          {(['incomplete', 'complete', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                filter === tab
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 bg-slate-100 rounded" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <FileCheck2 className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-medium text-slate-900">
              No files match this document filter
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">File Date</th>
                  <th className="py-3 px-4">Client Name</th>
                  <th className="py-3 px-4">Passport (Masked)</th>
                  {role === 'admin' && <th className="py-3 px-4">Employee</th>}
                  <th className="py-3 px-4">Required Slots</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {items.map((client) => (
                  <tr key={client.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 text-xs font-mono-tabular text-slate-600 whitespace-nowrap">
                      {client.fileDate}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900">{client.clientName}</td>
                    <td className="py-3 px-4 text-xs font-mono-tabular text-slate-600 whitespace-nowrap">
                      {maskPassportNumber(client.passportNumber)}
                    </td>
                    {role === 'admin' && (
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {client.employeeId} · {client.employeeName}
                      </td>
                    )}
                    <td className="py-3 px-4 font-mono-tabular text-xs text-slate-700">
                      {client.requiredDocsCount} / 4
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      {client.documentStatus === 'complete' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Complete
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                          <FileWarning className="w-3.5 h-3.5" />
                          Incomplete
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenClient(client.id, 'documents')}
                        className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                      >
                        {role === 'admin' ? 'Review Documents' : 'Upload / View'}
                      </button>
                    </td>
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

import React, { useEffect, useMemo, useState } from 'react';
import { Receipt, Search } from 'lucide-react';
import { formatPaisaToNpr, type UserRole } from '../lib/domain';
import {
  fetchClientPayments,
  type ClientRecord,
  type PaymentRecord,
} from '../lib/firestoreApi';

interface EnrichedPayment extends PaymentRecord {
  clientName: string;
  employeeId: string;
  employeeName: string;
}

export function PaymentLedgerView({
  role,
  clients,
  onOpenClient,
}: {
  role: UserRole;
  clients: ClientRecord[];
  onOpenClient: (clientId: string, initialTab?: 'payments' | 'documents' | 'export') => void;
}) {
  const [payments, setPayments] = useState<EnrichedPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    let active = true;
    async function loadAllPayments() {
      setLoading(true);
      setLoadError(null);
      try {
        const subset = clients.slice(0, 60);
        const batches = await Promise.all(
          subset.map(async (c) => {
            const list = await fetchClientPayments(c.id, role);
            return list.map((p) => ({
              ...p,
              clientName: c.clientName,
              employeeId: c.employeeId,
              employeeName: c.employeeName,
            }));
          }),
        );
        if (!active) return;
        const flattened = batches.flat().sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
        setPayments(flattened);
      } catch {
        if (active) {
          setLoadError('Unable to load some payment records. Please refresh or sign in again.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadAllPayments();
    return () => {
      active = false;
    };
  }, [clients, role]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return payments;
    return payments.filter(
      (p) =>
        p.referenceCode.toLowerCase().includes(q) ||
        (p.accountHolderName || '').toLowerCase().includes(q) ||
        p.clientName.toLowerCase().includes(q) ||
        p.employeeId.toLowerCase().includes(q),
    );
  }, [payments, searchQuery]);

  const totalShownPaisa = filtered.reduce((sum, p) => sum + p.amountPaisa, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Payment Records</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Append-only payment ledger displaying mandatory Reference Codes across authorized files.
          </p>
        </div>
        <div className="text-sm font-mono-tabular font-semibold text-emerald-700 bg-white border border-slate-200 rounded-lg px-4 py-2">
          Total Listed: {formatPaisaToNpr(totalShownPaisa)}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by Reference Code, Account Holder, Client, or Employee ID..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loadError && (
          <div className="p-4 bg-red-50 border-b border-red-200 text-xs text-red-800">
            {loadError}
          </div>
        )}
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 bg-slate-100 rounded" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Receipt className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-medium text-slate-900">No payment records found</div>
            <p className="text-xs text-slate-500">
              Open any client collection record to record a payment with its Reference Code.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Payment Date</th>
                  <th className="py-3 px-4">Reference Code</th>
                  <th className="py-3 px-4">Client Name</th>
                  {role === 'admin' && <th className="py-3 px-4">Employee</th>}
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-4">Account Holder</th>
                  <th className="py-3 px-4 text-right">Amount (NPR)</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((p) => (
                  <tr key={`${p.clientId}-${p.id}`} className="hover:bg-slate-50">
                    <td className="py-3 px-4 text-xs font-mono-tabular text-slate-700 whitespace-nowrap">
                      {p.paymentDate}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                      {p.referenceCode}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900">{p.clientName}</td>
                    {role === 'admin' && (
                      <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {p.employeeId} · {p.employeeName}
                      </td>
                    )}
                    <td className="py-3 px-4 text-xs text-slate-600 capitalize whitespace-nowrap">
                      {p.paymentMethod.replace('_', ' ')}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {p.accountHolderName || '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular font-medium text-emerald-700 whitespace-nowrap">
                      {formatPaisaToNpr(p.amountPaisa, false)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenClient(p.clientId, 'payments')}
                        className="text-xs font-medium text-blue-700 hover:underline"
                      >
                        Open File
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

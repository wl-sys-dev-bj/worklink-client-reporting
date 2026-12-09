import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Edit2,
  Eye,
  FileText,
  FolderSearch,
  Plus,
  Search,
} from 'lucide-react';
import {
  calculateClientBalances,
  formatPaisaToNpr,
  maskPassportNumber,
  type PaymentStatus,
  type UserRole,
} from '../lib/domain';
import type { ClientRecord, EmployeeInviteRecord } from '../lib/firestoreApi';

const PAGE_SIZE = 12;

export function CollectionListView({
  role,
  clients,
  invites,
  loading,
  initialEmployeeFilter,
  onClearInitialFilter,
  onNewClient,
  onEditClient,
  onOpenClient,
}: {
  role: UserRole;
  clients: ClientRecord[];
  invites: EmployeeInviteRecord[];
  loading: boolean;
  initialEmployeeFilter: string;
  onClearInitialFilter: () => void;
  onNewClient: () => void;
  onEditClient: (client: ClientRecord) => void;
  onOpenClient: (clientId: string, initialTab?: 'payments' | 'documents' | 'export') => void;
}) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [employeeFilter, setEmployeeFilter] = useState(initialEmployeeFilter || 'all');
  const [nameQuery, setNameQuery] = useState('');
  const [passportQuery, setPassportQuery] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentStatus>('all');
  const [docFilter, setDocFilter] = useState<'all' | 'complete' | 'incomplete'>('all');
  const [page, setPage] = useState(1);

  React.useEffect(() => {
    if (initialEmployeeFilter) {
      setEmployeeFilter(initialEmployeeFilter);
      setPage(1);
    }
  }, [initialEmployeeFilter]);

  const filteredClients = useMemo(() => {
    const qName = nameQuery.trim().toLowerCase();
    const qPass = passportQuery.trim().toUpperCase();

    return clients.filter((c) => {
      if (dateFrom && c.fileDate < dateFrom) return false;
      if (dateTo && c.fileDate > dateTo) return false;
      if (
        role === 'admin' &&
        employeeFilter !== 'all' &&
        c.employeeUid !== employeeFilter &&
        c.employeeId !== employeeFilter
      ) {
        return false;
      }
      if (qName && !c.clientName.toLowerCase().includes(qName)) return false;
      if (qPass && !c.passportNumber.toUpperCase().includes(qPass)) return false;

      const bal = calculateClientBalances(
        c.totalCollectionPaisa,
        c.confirmedPaidPaisa,
        c.approvedAdjustmentPaisa,
      );
      if (paymentFilter !== 'all' && bal.paymentStatus !== paymentFilter) return false;
      if (docFilter !== 'all' && c.documentStatus !== docFilter) return false;
      return true;
    });
  }, [
    clients,
    dateFrom,
    dateTo,
    employeeFilter,
    nameQuery,
    passportQuery,
    paymentFilter,
    docFilter,
    role,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredClients.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filteredClients.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const resetFilters = () => {
    setDateFrom('');
    setDateTo('');
    setEmployeeFilter('all');
    setNameQuery('');
    setPassportQuery('');
    setPaymentFilter('all');
    setDocFilter('all');
    setPage(1);
    onClearInitialFilter();
  };

  const paymentLabel = (status: PaymentStatus) => {
    if (status === 'fully_paid') return { text: 'Fully Paid', cls: 'text-emerald-700' };
    if (status === 'partially_paid') return { text: 'Partially Paid', cls: 'text-amber-700' };
    return { text: 'Unpaid', cls: 'text-red-700' };
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {role === 'admin' ? 'Employee Collection List' : 'My Client Collection List'}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {filteredClients.length} matching {filteredClients.length === 1 ? 'file' : 'files'} ·
            Passport numbers are masked in list view for privacy.
          </p>
        </div>
        <button
          type="button"
          onClick={onNewClient}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Client File
        </button>
      </div>

      {/* Filters Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={nameQuery}
              onChange={(e) => {
                setNameQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search client name..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <input
            type="text"
            value={passportQuery}
            onChange={(e) => {
              setPassportQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Filter passport number..."
            className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />

          <select
            value={paymentFilter}
            onChange={(e) => {
              setPaymentFilter(e.target.value as 'all' | PaymentStatus);
              setPage(1);
            }}
            aria-label="Filter by payment status"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="all">All Payment Statuses</option>
            <option value="unpaid">Unpaid</option>
            <option value="partially_paid">Partially Paid</option>
            <option value="fully_paid">Fully Paid</option>
          </select>

          <select
            value={docFilter}
            onChange={(e) => {
              setDocFilter(e.target.value as 'all' | 'complete' | 'incomplete');
              setPage(1);
            }}
            aria-label="Filter by document status"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="all">All Document Statuses</option>
            <option value="complete">Documents Complete (4/4)</option>
            <option value="incomplete">Documents Incomplete</option>
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-center">
          <div className="flex items-center gap-2">
            <label htmlFor="flt-from" className="text-xs text-slate-500 shrink-0">
              From
            </label>
            <input
              id="flt-from"
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="w-full px-2.5 py-1.5 text-sm font-mono-tabular border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="flt-to" className="text-xs text-slate-500 shrink-0">
              To
            </label>
            <input
              id="flt-to"
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="w-full px-2.5 py-1.5 text-sm font-mono-tabular border border-slate-300 rounded-lg"
            />
          </div>

          {role === 'admin' ? (
            <select
              value={employeeFilter}
              onChange={(e) => {
                setEmployeeFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by employee"
              className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">All Employees</option>
              {invites.map((emp) => (
                <option key={emp.id} value={emp.claimedUid || emp.employeeId}>
                  {emp.employeeId} · {emp.employeeName}
                </option>
              ))}
            </select>
          ) : (
            <div />
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 underline"
            >
              Reset Filters
            </button>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="h-10 bg-slate-100 rounded" />
            ))}
          </div>
        ) : pageItems.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <FolderSearch className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-medium text-slate-900">
              No client collection records found
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {clients.length === 0
                ? 'Start by adding a new client collection file.'
                : 'Adjust or reset your active search filters to see matching client records.'}
            </p>
            {clients.length > 0 ? (
              <button
                type="button"
                onClick={resetFilters}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Clear Filters
              </button>
            ) : (
              <button
                type="button"
                onClick={onNewClient}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Client File
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">File Date</th>
                    <th className="py-3 px-4">Client Name</th>
                    <th className="py-3 px-4">Passport (Masked)</th>
                    {role === 'admin' && <th className="py-3 px-4">Employee</th>}
                    <th className="py-3 px-4 text-right">Total (NPR)</th>
                    <th className="py-3 px-4 text-right">Paid (NPR)</th>
                    <th className="py-3 px-4 text-right">Pending (NPR)</th>
                    <th className="py-3 px-4">Payment</th>
                    <th className="py-3 px-4">Documents</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {pageItems.map((client) => {
                    const bal = calculateClientBalances(
                      client.totalCollectionPaisa,
                      client.confirmedPaidPaisa,
                      client.approvedAdjustmentPaisa,
                    );
                    const pLabel = paymentLabel(bal.paymentStatus);
                    return (
                      <tr key={client.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3 px-4 text-xs text-slate-600 font-mono-tabular whitespace-nowrap">
                          {client.fileDate}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900">
                          {client.clientName}
                        </td>
                        <td className="py-3 px-4 text-xs font-mono-tabular text-slate-600 whitespace-nowrap">
                          {maskPassportNumber(client.passportNumber)}
                        </td>
                        {role === 'admin' && (
                          <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                            {client.employeeId} · {client.employeeName}
                          </td>
                        )}
                        <td className="py-3 px-4 text-right font-mono-tabular text-slate-900 whitespace-nowrap">
                          {formatPaisaToNpr(bal.totalCollectionPaisa, false)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-emerald-700 whitespace-nowrap">
                          {formatPaisaToNpr(bal.netPaidPaisa, false)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-amber-700 whitespace-nowrap">
                          {formatPaisaToNpr(bal.pendingPaisa, false)}
                        </td>
                        <td className={`py-3 px-4 text-xs font-medium whitespace-nowrap ${pLabel.cls}`}>
                          {pLabel.text}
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
                              ? 'Complete'
                              : `Incomplete (${client.requiredDocsCount}/4)`}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpenClient(client.id, 'payments')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                              title="View client & payments"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => onEditClient(client)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                              title="Edit client record"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenClient(client.id, 'documents')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                              title="Manage client documents"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              Docs
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span>
                  Page {safePage} of {totalPages} · Showing {pageItems.length} of{' '}
                  {filteredClients.length}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

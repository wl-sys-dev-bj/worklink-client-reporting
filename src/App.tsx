import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Building2,
  FileCheck2,
  FolderOpen,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Receipt,
  ShieldAlert,
  Users,
  X,
} from 'lucide-react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginPage } from './components/LoginPage';
import { DashboardView } from './components/DashboardView';
import { EmployeesView } from './components/EmployeesView';
import { CollectionListView } from './components/CollectionListView';
import { ClientFormModal } from './components/ClientFormModal';
import { ClientDetailView } from './components/ClientDetailView';
import { PaymentLedgerView } from './components/PaymentLedgerView';
import { DocumentsQueueView } from './components/DocumentsQueueView';
import { ReportsView } from './components/ReportsView';
import { AuditLogView } from './components/AuditLogView';
import { ToastContainer, type ToastMessage } from './components/Toast';
import {
  fetchAuditLogs,
  fetchClients,
  fetchEmployeeInvites,
  type AuditLogRecord,
  type ClientRecord,
  type EmployeeInviteRecord,
} from './lib/firestoreApi';

type NavKey =
  | 'dashboard'
  | 'employees'
  | 'collections'
  | 'payments'
  | 'documents'
  | 'reports'
  | 'audit';

function PortalShell() {
  const { user, authReady, accessStatus, role, employeeProfile, logout } = useAuth();

  const [activeNav, setActiveNav] = useState<NavKey>('dashboard');
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [selectedClientTab, setSelectedClientTab] = useState<'payments' | 'documents' | 'export'>('payments');
  const [collectionEmployeeFilter, setCollectionEmployeeFilter] = useState<string>('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [invites, setInvites] = useState<EmployeeInviteRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [dataLoading, setDataLoading] = useState(false);

  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<ClientRecord | null>(null);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = useCallback((type: 'success' | 'error', message: string) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const refreshData = useCallback(async () => {
    if (!authReady || accessStatus !== 'authorized' || !user || !role) return;
    setDataLoading(true);
    try {
      const clientList = await fetchClients(role, user.uid);
      setClients(clientList);

      if (role === 'admin') {
        const [inviteList, logList] = await Promise.all([
          fetchEmployeeInvites(),
          fetchAuditLogs(200),
        ]);
        setInvites(inviteList);
        setAuditLogs(logList);
      } else {
        setInvites([]);
        setAuditLogs([]);
      }
    } catch (err) {
      addToast('error', err instanceof Error ? err.message : 'Unable to load portal data.');
    } finally {
      setDataLoading(false);
    }
  }, [authReady, accessStatus, user, role, addToast]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  if (!authReady || accessStatus === 'loading') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm text-slate-600">Verifying portal session...</div>
      </div>
    );
  }

  if (accessStatus === 'unauthenticated' || !user) {
    return <LoginPage />;
  }

  if (accessStatus === 'deactivated' || accessStatus === 'unauthorized' || !role) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-red-600 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">
            {accessStatus === 'deactivated'
              ? 'Employee Access Deactivated'
              : 'Account Not Provisioned'}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {accessStatus === 'deactivated'
              ? 'Your staff portal account has been deactivated by an administrator. Contact WORK LINK INTERNATIONAL PVT. LTD. management if you believe this is an error.'
              : 'This email address has not been provisioned for the Employee Collection Portal. Public self-registration is disabled.'}
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const navItems: Array<{ key: NavKey; label: string; icon: React.ComponentType<{ className?: string }>; adminOnly?: boolean }> = [
    { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { key: 'employees', label: 'Employees', icon: Users, adminOnly: true },
    { key: 'collections', label: 'Collection List', icon: FolderOpen },
    { key: 'payments', label: 'Payment Records', icon: Receipt },
    { key: 'documents', label: 'Documents / Review', icon: FileCheck2 },
    { key: 'reports', label: 'Reports', icon: BarChart3, adminOnly: true },
    { key: 'audit', label: 'Audit Log', icon: History, adminOnly: true },
  ];

  const visibleNavItems = navItems.filter((item) => !item.adminOnly || role === 'admin');

  const navigateTo = (key: NavKey) => {
    setActiveNav(key);
    setSelectedClientId(null);
    setMobileNavOpen(false);
  };

  const openClientDetail = (
    clientId: string,
    tab: 'payments' | 'documents' | 'export' = 'payments',
  ) => {
    setSelectedClientId(clientId);
    setSelectedClientTab(tab);
    setMobileNavOpen(false);
  };

  const openNewClientModal = () => {
    setEditingClient(null);
    setClientModalOpen(true);
  };

  const openEditClientModal = (client: ClientRecord) => {
    setEditingClient(client);
    setClientModalOpen(true);
  };

  const currentBreadcrumb = selectedClientId
    ? 'Client File Detail'
    : visibleNavItems.find((i) => i.key === activeNav)?.label || 'Dashboard';

  const SidebarContent = (
    <div className="flex flex-col h-full bg-slate-900 text-slate-200">
      <div className="px-5 py-5 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white shrink-0">
            <Building2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold tracking-wide text-white truncate">
              WORK LINK INT&apos;L
            </div>
            <div className="text-[11px] text-slate-400 truncate">Collection Portal</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden text-slate-400 hover:text-white"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = !selectedClientId && activeNav === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => navigateTo(item.key)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}

        <div className="pt-3 mt-3 border-t border-slate-800">
          <button
            type="button"
            onClick={openNewClientModal}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Add Client File</span>
          </button>
        </div>
      </nav>

      <div className="p-4 border-t border-slate-800 space-y-3">
        <div className="text-xs">
          <div className="font-semibold text-white truncate">
            {role === 'admin'
              ? 'Administrator'
              : `${employeeProfile?.employeeId} · ${employeeProfile?.employeeName}`}
          </div>
          <div className="text-slate-400 truncate">{user.email}</div>
        </div>
        <button
          type="button"
          onClick={() => void logout()}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 rounded-lg hover:bg-slate-700 transition-colors whitespace-nowrap"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-200">
        <div className="sticky top-0 h-screen">{SidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 max-w-full h-full z-50">{SidebarContent}</aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-semibold text-slate-900 whitespace-nowrap hidden sm:inline">
                WORK LINK INTERNATIONAL PVT. LTD.
              </span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="text-slate-600 truncate">{currentBreadcrumb}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-xs text-slate-600 whitespace-nowrap">
              {role === 'admin'
                ? 'Role: Administrator'
                : `${employeeProfile?.employeeId} · ${employeeProfile?.employeeName}`}
            </span>
            <button
              type="button"
              onClick={openNewClientModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New Client
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {selectedClientId ? (
            <ClientDetailView
              clientId={selectedClientId}
              role={role}
              initialTab={selectedClientTab}
              onBack={() => setSelectedClientId(null)}
              onEditClient={openEditClientModal}
              onRefreshParentList={refreshData}
              onToast={addToast}
            />
          ) : activeNav === 'dashboard' ? (
            <DashboardView
              role={role}
              loading={dataLoading}
              clients={clients}
              invites={invites}
              auditLogs={auditLogs}
              onOpenClient={openClientDetail}
              onNewClient={openNewClientModal}
              onNavigate={(key) => navigateTo(key as NavKey)}
            />
          ) : activeNav === 'employees' && role === 'admin' ? (
            <EmployeesView
              invites={invites}
              clients={clients}
              loading={dataLoading}
              onRefresh={refreshData}
              onOpenEmployeeCollection={(empFilter) => {
                setCollectionEmployeeFilter(empFilter);
                navigateTo('collections');
              }}
              onToast={addToast}
            />
          ) : activeNav === 'collections' ? (
            <CollectionListView
              role={role}
              clients={clients}
              invites={invites}
              loading={dataLoading}
              initialEmployeeFilter={collectionEmployeeFilter}
              onClearInitialFilter={() => setCollectionEmployeeFilter('')}
              onNewClient={openNewClientModal}
              onEditClient={openEditClientModal}
              onOpenClient={openClientDetail}
            />
          ) : activeNav === 'payments' ? (
            <PaymentLedgerView
              role={role}
              clients={clients}
              onOpenClient={openClientDetail}
            />
          ) : activeNav === 'documents' ? (
            <DocumentsQueueView
              role={role}
              clients={clients}
              loading={dataLoading}
              onOpenClient={openClientDetail}
            />
          ) : activeNav === 'reports' && role === 'admin' ? (
            <ReportsView
              role={role}
              clients={clients}
              invites={invites}
              onToast={addToast}
            />
          ) : activeNav === 'audit' && role === 'admin' ? (
            <AuditLogView logs={auditLogs} loading={dataLoading} />
          ) : null}
        </main>
      </div>

      {clientModalOpen && (
        <ClientFormModal
          open={clientModalOpen}
          role={role}
          employeeProfile={employeeProfile}
          invites={invites}
          editingClient={editingClient}
          onClose={() => setClientModalOpen(false)}
          onSaved={async (clientId) => {
            await refreshData();
            openClientDetail(clientId, 'documents');
          }}
          onToast={addToast}
        />
      )}

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <PortalShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}

import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { collection, onSnapshot, query, where, Unsubscribe } from 'firebase/firestore';
import {
  Camera,
  ClipboardList,
  ExternalLink,
  Fuel,
  LayoutDashboard,
  LogIn,
  LogOut,
  Truck,
  Wallet,
} from 'lucide-react';
import {
  auth,
  db,
  handleFirestoreError,
  logoutUser,
  OperationType,
  signInWithGooglePopup,
} from './lib/firebase';
import { FuelLog, Station, StationLedger, Vehicle } from './lib/types';
import { apiFetch } from './lib/api';
import OverviewPanel from './components/OverviewPanel';
import ScannerPanel from './components/ScannerPanel';
import FuelLogsPanel from './components/FuelLogsPanel';
import StationsPanel from './components/StationsPanel';
import VehiclesPanel from './components/VehiclesPanel';

type TabKey = 'overview' | 'scanner' | 'logs' | 'stations' | 'vehicles';

export default function App() {
  const [tab, setTab] = useState<TabKey>('overview');
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [stations, setStations] = useState<Station[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [logs, setLogs] = useState<FuelLog[]>([]);
  const [ledger, setLedger] = useState<StationLedger[]>([]);

  const [toast, setToast] = useState<string>('');
  const [authNotice, setAuthNotice] = useState<{ message: string; externalUrl?: string } | null>(null);
  const [seeding, setSeeding] = useState(false);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 4500);
  }

  useEffect(() => {
    let unsubs: Unsubscribe[] = [];

    const clearListeners = () => {
      unsubs.forEach((u) => u());
      unsubs = [];
    };

    const stopAuth = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      clearListeners();

      if (!currentUser) {
        setStations([]);
        setVehicles([]);
        setLogs([]);
        setLedger([]);
        return;
      }

      const uid = currentUser.uid;

      const u1 = onSnapshot(
        query(collection(db, 'stations'), where('ownerId', '==', uid)),
        (snap) => {
          const items = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<Station, 'id'>) }))
            .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
          setStations(items);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'stations')
      );

      const u2 = onSnapshot(
        query(collection(db, 'vehicles'), where('ownerId', '==', uid)),
        (snap) => {
          const items = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<Vehicle, 'id'>) }))
            .sort((a, b) => a.plateNumber.localeCompare(b.plateNumber, 'vi'));
          setVehicles(items);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'vehicles')
      );

      const u3 = onSnapshot(
        query(collection(db, 'fuel_logs'), where('ownerId', '==', uid)),
        (snap) => {
          const items = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<FuelLog, 'id'>) }))
            .sort((a, b) => (b.capturedAt || '').localeCompare(a.capturedAt || ''));
          setLogs(items);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'fuel_logs')
      );

      const u4 = onSnapshot(
        query(collection(db, 'station_ledger'), where('ownerId', '==', uid)),
        (snap) => {
          const items = snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<StationLedger, 'id'>) }))
            .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
          setLedger(items);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'station_ledger')
      );

      unsubs = [u1, u2, u3, u4];
    });

    return () => {
      clearListeners();
      stopAuth();
    };
  }, []);

  async function handleGoogleSignIn(): Promise<boolean> {
    setAuthNotice(null);
    const res = await signInWithGooglePopup();
    if (res.user) {
      showToast(`Chào mừng ${res.user.displayName || res.user.email}!`);
      return true;
    }
    if (res.errorMessage) {
      setAuthNotice({
        message: res.errorMessage,
        externalUrl: res.needsExternalBrowser ? res.standaloneUrl : undefined,
      });
    }
    return false;
  }

  async function ensureSignedIn(): Promise<boolean> {
    if (auth.currentUser) return true;
    return handleGoogleSignIn();
  }

  async function handleSeedDemo() {
    const ok = await ensureSignedIn();
    if (!ok) return;
    setSeeding(true);
    try {
      const res = await apiFetch<{ seeded: boolean; message?: string }>('/api/seed-demo', {
        method: 'POST',
      });
      showToast(
        res.seeded
          ? 'Đã tạo sẵn 2 cây xăng (nạp 50 triệu) và 2 xe công ty (68A-349.45)!'
          : res.message || 'Dữ liệu đã sẵn sàng.'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi khởi tạo dữ liệu mẫu.');
    } finally {
      setSeeding(false);
    }
  }

  const navItems: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }[] = [
    { key: 'overview', label: 'Tổng quan', icon: LayoutDashboard },
    { key: 'scanner', label: 'Camera Đổ Dầu', icon: Camera },
    {
      key: 'logs',
      label: 'Nhật ký & Excel',
      icon: ClipboardList,
      badge: logs.filter((l) => l.status === 'needs_review').length || undefined,
    },
    { key: 'stations', label: 'Quỹ cây xăng', icon: Wallet },
    { key: 'vehicles', label: 'Đội xe', icon: Truck },
  ];

  return (
    <div className="min-h-screen bg-slate-50 pb-20 md:pb-0">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
              <Fuel className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-slate-900">Quản Lý Nhiên Liệu Đội Xe</h1>
              <p className="text-xs text-slate-500">Chụp Timemark • Đối chiếu tự động • Quỹ cây xăng</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {authReady && user ? (
              <div className="flex items-center gap-2.5">
                <div className="hidden text-right sm:block">
                  <p className="text-xs font-bold text-slate-900">{user.displayName || 'Tài khoản'}</p>
                  <p className="text-[11px] text-slate-500">{user.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => logoutUser()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Đăng xuất
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-slate-800"
              >
                <LogIn className="h-4 w-4 text-emerald-400" />
                Sign in with Google
              </button>
            )}
          </div>
        </div>

        {/* Desktop Nav Tabs */}
        <div className="mx-auto hidden max-w-7xl px-4 sm:px-6 md:block">
          <nav className="flex gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  className={`relative inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition ${
                    active
                      ? 'border-emerald-600 text-emerald-700'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                  {item.badge ? (
                    <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Auth fallback banner */}
      {authNotice && (
        <div className="mx-auto mt-4 max-w-7xl px-4 sm:px-6">
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <span>{authNotice.message}</span>
            {authNotice.externalUrl && (
              <a
                href={authNotice.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open in Browser to Sign In
              </a>
            )}
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed right-4 top-20 z-50 max-w-sm rounded-xl border border-emerald-200 bg-slate-900 px-4 py-3 text-sm font-medium text-white shadow-xl">
          {toast}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {tab === 'overview' && (
          <OverviewPanel
            stations={stations}
            vehicles={vehicles}
            logs={logs}
            isSignedIn={Boolean(user)}
            seeding={seeding}
            onSeedDemo={handleSeedDemo}
            onGoToScanner={() => setTab('scanner')}
            onGoToLogs={() => setTab('logs')}
            onGoToStations={() => setTab('stations')}
          />
        )}

        {tab === 'scanner' && (
          <ScannerPanel
            stations={stations}
            vehicles={vehicles}
            logs={logs}
            userName={user?.displayName || ''}
            ensureSignedIn={ensureSignedIn}
            onScanSuccess={(log) => showToast(`Đã ghi nhận xe ${log.plateDetected} và trừ quỹ cây xăng!`)}
            onGoToStations={() => setTab('stations')}
          />
        )}

        {tab === 'logs' && (
          <FuelLogsPanel
            logs={logs}
            stations={stations}
            ensureSignedIn={ensureSignedIn}
            onReviewed={showToast}
          />
        )}

        {tab === 'stations' && (
          <StationsPanel
            stations={stations}
            ledger={ledger}
            ensureSignedIn={ensureSignedIn}
            onNotify={showToast}
          />
        )}

        {tab === 'vehicles' && (
          <VehiclesPanel
            vehicles={vehicles}
            ensureSignedIn={ensureSignedIn}
            onNotify={showToast}
          />
        )}
      </main>

      {/* Mobile Bottom Nav */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-5 border-t border-slate-200 bg-white md:hidden">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`flex flex-col items-center justify-center py-2 text-[10px] font-semibold ${
                active ? 'text-emerald-600' : 'text-slate-500'
              }`}
            >
              <Icon className="mb-0.5 h-5 w-5" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

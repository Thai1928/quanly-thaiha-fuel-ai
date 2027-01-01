import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Camera,
  Download,
  Droplets,
  ShieldAlert,
  Sparkles,
  Truck,
  Wallet,
} from 'lucide-react';
import { FuelLog, Station, Vehicle, formatDateTime, formatVnd } from '../lib/types';
import { exportFuelReportToExcel } from '../lib/excel';

interface OverviewPanelProps {
  stations: Station[];
  vehicles: Vehicle[];
  logs: FuelLog[];
  isSignedIn: boolean;
  seeding: boolean;
  onSeedDemo: () => void;
  onGoToScanner: () => void;
  onGoToLogs: () => void;
  onGoToStations: () => void;
}

export default function OverviewPanel({
  stations,
  vehicles,
  logs,
  isSignedIn,
  seeding,
  onSeedDemo,
  onGoToScanner,
  onGoToLogs,
  onGoToStations,
}: OverviewPanelProps) {
  const stats = useMemo(() => {
    const validLogs = logs.filter((l) => l.status !== 'rejected');
    const totalCost = validLogs.reduce((s, l) => s + Number(l.totalAmount || 0), 0);
    const totalLiters = validLogs.reduce((s, l) => s + Number(l.liters || 0), 0);
    const totalBalance = stations.reduce((s, st) => s + Number(st.currentBalance || 0), 0);
    const needsReview = logs.filter((l) => l.status === 'needs_review').length;
    const lowStations = stations.filter((st) => st.currentBalance < st.lowBalanceAlert);

    const byVehicleMap = new Map<string, { liters: number; amount: number; count: number }>();
    for (const l of validLogs) {
      const prev = byVehicleMap.get(l.plateDetected) || { liters: 0, amount: 0, count: 0 };
      prev.liters += Number(l.liters || 0);
      prev.amount += Number(l.totalAmount || 0);
      prev.count += 1;
      byVehicleMap.set(l.plateDetected, prev);
    }
    const byVehicle = Array.from(byVehicleMap.entries())
      .map(([plate, data]) => ({ plate, ...data }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 6);

    return { totalCost, totalLiters, totalBalance, needsReview, lowStations, byVehicle };
  }, [logs, stations]);

  const maxVehicleAmount = Math.max(1, ...stats.byVehicle.map((v) => v.amount));

  return (
    <div className="space-y-6">
      {/* Banner khởi tạo nhanh cho người mới */}
      {(!isSignedIn || stations.length === 0) && (
        <div className="rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-900 via-slate-900 to-slate-900 p-6 text-white shadow-md">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="max-w-xl">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-bold text-emerald-300">
                <Sparkles className="h-3.5 w-3.5" />
                Sẵn sàng vận hành đội xe
              </span>
              <h2 className="mt-2.5 text-xl font-extrabold tracking-tight sm:text-2xl">
                Quản lý đổ dầu tự động, đóng dấu Timemark &amp; theo dõi quỹ cây xăng
              </h2>
              <p className="mt-1.5 text-sm text-slate-300">
                Tạo nhanh 2 cây xăng mẫu (nạp sẵn 50 triệu) và 2 xe tải mẫu (<span className="font-mono text-emerald-300">68A-349.45</span>) để trải nghiệm đầy đủ quy trình quét ảnh, trừ tiền quỹ và xuất Excel.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2.5">
              <button
                type="button"
                disabled={seeding}
                onClick={onSeedDemo}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-3 text-sm font-bold text-slate-950 shadow hover:bg-emerald-400 disabled:opacity-60"
              >
                <Sparkles className="h-4 w-4" />
                {seeding ? 'Đang khởi tạo...' : 'Khởi tạo dữ liệu mẫu'}
              </button>
              <button
                type="button"
                onClick={onGoToScanner}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-600 bg-slate-800/80 px-5 py-3 text-sm font-bold text-white hover:bg-slate-700"
              >
                <Camera className="h-4 w-4 text-emerald-400" />
                Mở Camera Đổ Dầu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cảnh báo cây xăng sắp hết quỹ */}
      {stats.lowStations.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div className="text-sm text-amber-950">
                <strong>Cảnh báo sắp hết tiền quỹ tại {stats.lowStations.length} cây xăng:</strong>{' '}
                {stats.lowStations.map((s) => `${s.name} (còn ${formatVnd(s.currentBalance)})`).join(' • ')}
              </div>
            </div>
            <button
              type="button"
              onClick={onGoToStations}
              className="shrink-0 rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
            >
              Nạp tiền ngay
            </button>
          </div>
        </div>
      )}

      {/* 4 thẻ KPI */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider">Tổng quỹ còn tại cây xăng</span>
            <Wallet className="h-5 w-5 text-emerald-600" />
          </div>
          <p className="mt-3 font-mono text-2xl font-extrabold text-emerald-700 tabular-nums">
            {formatVnd(stats.totalBalance)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Đang theo dõi {stations.length} cây xăng</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider">Tổng tiền dầu đã đổ</span>
            <Droplets className="h-5 w-5 text-blue-600" />
          </div>
          <p className="mt-3 font-mono text-2xl font-extrabold text-slate-900 tabular-nums">
            {formatVnd(stats.totalCost)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Tổng sản lượng: <strong className="font-mono">{stats.totalLiters.toFixed(2)} lít</strong>
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider">Đội xe đang hoạt động</span>
            <Truck className="h-5 w-5 text-slate-600" />
          </div>
          <p className="mt-3 font-mono text-2xl font-extrabold text-slate-900 tabular-nums">{vehicles.length} xe</p>
          <p className="mt-1 text-xs text-slate-500">Tổng {logs.length} lượt chụp đổ dầu</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-bold uppercase tracking-wider">Phiếu cần kế toán kiểm tra</span>
            <ShieldAlert className={`h-5 w-5 ${stats.needsReview > 0 ? 'text-amber-500' : 'text-emerald-600'}`} />
          </div>
          <p
            className={`mt-3 font-mono text-2xl font-extrabold tabular-nums ${
              stats.needsReview > 0 ? 'text-amber-600' : 'text-emerald-700'
            }`}
          >
            {stats.needsReview} phiếu
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {stats.needsReview > 0 ? 'Bấm vào Nhật ký để đối chiếu ảnh' : 'Tất cả phiếu đã khớp số liệu'}
          </p>
        </div>
      </div>

      {/* Chi tiêu theo xe & Lượt đổ gần nhất */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="font-bold text-slate-900">Tiêu thụ nhiên liệu theo đầu xe</h3>
            <button
              type="button"
              onClick={() => exportFuelReportToExcel(logs, stations)}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:underline"
            >
              <Download className="h-3.5 w-3.5" />
              Xuất Excel
            </button>
          </div>
          {stats.byVehicle.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">Chưa có dữ liệu đổ dầu theo xe.</p>
          ) : (
            <div className="space-y-3.5">
              {stats.byVehicle.map((v) => (
                <div key={v.plate}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-mono font-bold text-slate-900">
                      {v.plate} <span className="font-sans font-normal text-slate-500">({v.count} lượt • {v.liters.toFixed(1)}L)</span>
                    </span>
                    <span className="font-mono font-bold text-slate-800">{formatVnd(v.amount)}</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all"
                      style={{ width: `${Math.max(6, Math.round((v.amount / maxVehicleAmount) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="font-bold text-slate-900">Lượt đổ dầu gần nhất</h3>
            <button
              type="button"
              onClick={onGoToLogs}
              className="text-xs font-bold text-emerald-700 hover:underline"
            >
              Xem tất cả →
            </button>
          </div>
          {logs.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">Chưa có phiếu đổ dầu nào được gửi về.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {logs.slice(0, 5).map((log) => (
                <div key={log.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900">{log.plateDetected}</span>
                      <span className="text-xs text-slate-500">{log.fuelType}</span>
                    </div>
                    <p className="text-xs text-slate-400">
                      {log.stationName} • {formatDateTime(log.capturedAt)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono font-bold text-slate-900">{formatVnd(log.totalAmount)}</p>
                    <p className="font-mono text-xs text-slate-500">{Number(log.liters).toFixed(2)} L</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

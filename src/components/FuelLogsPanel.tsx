import React, { useMemo, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import {
  CheckCircle2,
  Download,
  Eye,
  Filter,
  Search,
  X,
  XCircle,
  AlertCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { FuelLog, FuelPhoto, Station, formatDateTime, formatVnd } from '../lib/types';
import { exportFuelReportToExcel } from '../lib/excel';
import { apiFetch } from '../lib/api';

interface FuelLogsPanelProps {
  logs: FuelLog[];
  stations: Station[];
  ensureSignedIn: () => Promise<boolean>;
  onReviewed: (msg: string) => void;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  verified: { label: 'Khớp tự động', cls: 'bg-emerald-100 text-emerald-800' },
  approved: { label: 'Kế toán đã duyệt', cls: 'bg-blue-100 text-blue-800' },
  needs_review: { label: 'Cần kiểm tra', cls: 'bg-amber-100 text-amber-800' },
  rejected: { label: 'Từ chối / Hoàn quỹ', cls: 'bg-rose-100 text-rose-800' },
};

export default function FuelLogsPanel({
  logs,
  stations,
  ensureSignedIn,
  onReviewed,
}: FuelLogsPanelProps) {
  const [search, setSearch] = useState('');
  const [stationFilter, setStationFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [selectedLog, setSelectedLog] = useState<FuelLog | null>(null);
  const [photoData, setPhotoData] = useState<FuelPhoto | null>(null);
  const [loadingPhotos, setLoadingPhotos] = useState(false);

  // Accountant edit fields inside modal
  const [editPlate, setEditPlate] = useState('');
  const [editLiters, setEditLiters] = useState('');
  const [editUnitPrice, setEditUnitPrice] = useState('');
  const [editTotal, setEditTotal] = useState('');
  const [reviewNote, setReviewNote] = useState('');
  const [savingReview, setSavingReview] = useState(false);
  const [reviewError, setReviewError] = useState('');

  const filtered = useMemo(() => {
    return logs.filter((log) => {
      if (stationFilter !== 'ALL' && log.stationId !== stationFilter) return false;
      if (statusFilter !== 'ALL' && log.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${log.plateDetected} ${log.driverName} ${log.stationName} ${log.fuelType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (fromDate && log.capturedAt.slice(0, 10) < fromDate) return false;
      if (toDate && log.capturedAt.slice(0, 10) > toDate) return false;
      return true;
    });
  }, [logs, stationFilter, statusFilter, search, fromDate, toDate]);

  const filteredTotals = useMemo(() => {
    return filtered.reduce(
      (acc, l) => {
        if (l.status !== 'rejected') {
          acc.liters += Number(l.liters || 0);
          acc.amount += Number(l.totalAmount || 0);
          acc.count += 1;
        }
        return acc;
      },
      { liters: 0, amount: 0, count: 0 }
    );
  }, [filtered]);

  async function openDetailModal(log: FuelLog) {
    setSelectedLog(log);
    setEditPlate(log.plateDetected);
    setEditLiters(String(log.liters));
    setEditUnitPrice(String(log.unitPrice));
    setEditTotal(String(log.totalAmount));
    setReviewNote(log.validationNote || '');
    setReviewError('');
    setPhotoData(null);

    if (log.photoDocId) {
      setLoadingPhotos(true);
      try {
        const snap = await getDoc(doc(db, 'fuel_photos', log.photoDocId));
        if (snap.exists()) {
          setPhotoData({ id: snap.id, ...(snap.data() as Omit<FuelPhoto, 'id'>) });
        }
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.GET, `fuel_photos/${log.photoDocId}`);
        } catch (wrapped) {
          setReviewError(wrapped instanceof Error ? wrapped.message : 'Không tải được ảnh đối chứng.');
        }
      } finally {
        setLoadingPhotos(false);
      }
    }
  }

  async function handleReviewAction(action: 'approve' | 'reject') {
    if (!selectedLog) return;
    const ok = await ensureSignedIn();
    if (!ok) return;

    setSavingReview(true);
    setReviewError('');
    try {
      await apiFetch(`/api/fuel-logs/${selectedLog.id}/review`, {
        method: 'PATCH',
        body: {
          action,
          plateDetected: editPlate,
          liters: Number(editLiters),
          unitPrice: Number(editUnitPrice),
          totalAmount: Number(editTotal),
          reviewNote,
        },
      });
      onReviewed(
        action === 'approve'
          ? `Đã duyệt phiếu xe ${editPlate} và tự động cân đối quỹ cây xăng.`
          : `Đã từ chối phiếu xe ${selectedLog.plateDetected} và hoàn tiền về quỹ cây xăng.`
      );
      setSelectedLog(null);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Lỗi cập nhật phiếu.');
    } finally {
      setSavingReview(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Nhật Ký Đổ Dầu &amp; Đối Soát Ảnh Timemark</h2>
          <p className="text-sm text-slate-500">
            Bấm vào từng dòng để xem 2 ảnh thực tế, chỉnh sửa/duyệt phiếu và xuất báo cáo Excel kế toán.
          </p>
        </div>
        <button
          type="button"
          onClick={() => exportFuelReportToExcel(filtered, stations)}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700"
        >
          <Download className="h-4 w-4" />
          Xuất Excel (.xlsx)
        </button>
      </div>

      {/* Bộ lọc */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm biển số, tài xế..."
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <select
          value={stationFilter}
          onChange={(e) => setStationFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
        >
          <option value="ALL">Tất cả cây xăng</option>
          {stations.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
        >
          <option value="ALL">Tất cả trạng thái</option>
          <option value="verified">Khớp tự động</option>
          <option value="needs_review">Cần kiểm tra</option>
          <option value="approved">Kế toán đã duyệt</option>
          <option value="rejected">Từ chối / Hoàn quỹ</option>
        </select>

        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
          title="Từ ngày"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
          title="Đến ngày"
        />
      </div>

      {/* Thanh tóm tắt theo bộ lọc */}
      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-100/80 px-4 py-3 text-sm">
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
          <Filter className="h-4 w-4 text-emerald-600" />
          Đang lọc: <strong>{filtered.length}</strong> phiếu ({filteredTotals.count} hợp lệ)
        </span>
        <span className="text-slate-300">|</span>
        <span className="text-slate-700">
          Tổng lít: <strong className="font-mono text-slate-900">{filteredTotals.liters.toFixed(3)} L</strong>
        </span>
        <span className="text-slate-300">|</span>
        <span className="text-slate-700">
          Tổng tiền: <strong className="font-mono text-emerald-700">{formatVnd(filteredTotals.amount)}</strong>
        </span>
      </div>

      {/* Bảng dữ liệu */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Thời gian</th>
                <th className="px-4 py-3">Biển số &amp; Tài xế</th>
                <th className="px-4 py-3">Cây xăng</th>
                <th className="px-4 py-3">Nhiên liệu</th>
                <th className="px-4 py-3 text-right">Số lít</th>
                <th className="px-4 py-3 text-right">Đơn giá</th>
                <th className="px-4 py-3 text-right">Thành tiền</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3 text-center">Ảnh</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                    Chưa có lượt đổ dầu nào khớp điều kiện lọc. Hãy vào mục <strong>Camera Đổ Dầu</strong> để tạo lượt đầu tiên.
                  </td>
                </tr>
              ) : (
                filtered.map((log) => {
                  const badge = STATUS_BADGE[log.status] || { label: log.status, cls: 'bg-slate-100 text-slate-700' };
                  return (
                    <tr
                      key={log.id}
                      onClick={() => openDetailModal(log)}
                      className="cursor-pointer transition hover:bg-emerald-50/50"
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-600">
                        {formatDateTime(log.capturedAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-slate-900">{log.plateDetected}</div>
                        <div className="text-xs text-slate-500">{log.driverName}</div>
                      </td>
                      <td className="max-w-[200px] truncate px-4 py-3 text-slate-700">{log.stationName}</td>
                      <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-700">{log.fuelType}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {Number(log.liters).toFixed(3)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-slate-600 tabular-nums">
                        {Number(log.unitPrice).toLocaleString('vi-VN')}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                        {formatVnd(log.totalAmount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                          <Eye className="h-3.5 w-3.5 text-emerald-600" />
                          Xem
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Đối soát ảnh Timemark & Kế toán duyệt/điều chỉnh */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Đối soát phiếu đổ dầu — <span className="font-mono text-emerald-700">{selectedLog.plateDetected}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedLog.stationName} • {formatDateTime(selectedLog.capturedAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-5 p-6">
              {/* 2 ảnh thực tế có Timemark */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-900">
                  <div className="border-b border-slate-800 px-3 py-2 text-xs font-semibold text-slate-300">
                    Ảnh 1: Biển số xe (Timemark)
                  </div>
                  {loadingPhotos ? (
                    <div className="flex aspect-[4/3] items-center justify-center text-xs text-slate-400">
                      Đang tải ảnh gốc...
                    </div>
                  ) : photoData?.platePhotoDataUrl ? (
                    <img src={photoData.platePhotoDataUrl} alt="Ảnh biển số" className="w-full object-contain" />
                  ) : (
                    <div className="flex aspect-[4/3] items-center justify-center text-xs text-slate-400">
                      Không có ảnh đính kèm
                    </div>
                  )}
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-900">
                  <div className="border-b border-slate-800 px-3 py-2 text-xs font-semibold text-slate-300">
                    Ảnh 2: Đồng hồ trụ bơm (Timemark)
                  </div>
                  {loadingPhotos ? (
                    <div className="flex aspect-[4/3] items-center justify-center text-xs text-slate-400">
                      Đang tải ảnh gốc...
                    </div>
                  ) : photoData?.pumpPhotoDataUrl ? (
                    <img src={photoData.pumpPhotoDataUrl} alt="Ảnh đồng hồ trụ bơm" className="w-full object-contain" />
                  ) : (
                    <div className="flex aspect-[4/3] items-center justify-center text-xs text-slate-400">
                      Không có ảnh đính kèm
                    </div>
                  )}
                </div>
              </div>

              {selectedLog.validationNote && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <strong>Ghi chú đối chiếu:</strong> {selectedLog.validationNote}
                  </div>
                </div>
              )}

              {/* Form kế toán chỉnh sửa / duyệt */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <h4 className="mb-3 text-sm font-bold text-slate-900">
                  Kế toán xác nhận hoặc điều chỉnh (tự động cân đối chênh lệch quỹ cây xăng)
                </h4>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-600">Biển số xe</label>
                    <input
                      value={editPlate}
                      onChange={(e) => setEditPlate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono font-bold uppercase"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600">Số lít</label>
                    <input
                      type="number"
                      step="0.001"
                      value={editLiters}
                      onChange={(e) => {
                        setEditLiters(e.target.value);
                        const calc = Math.round(Number(e.target.value || 0) * Number(editUnitPrice || 0));
                        if (calc > 0) setEditTotal(String(calc));
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600">Đơn giá (₫/L)</label>
                    <input
                      type="number"
                      value={editUnitPrice}
                      onChange={(e) => {
                        setEditUnitPrice(e.target.value);
                        const calc = Math.round(Number(editLiters || 0) * Number(e.target.value || 0));
                        if (calc > 0) setEditTotal(String(calc));
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-600">Thành tiền (VNĐ)</label>
                    <input
                      type="number"
                      value={editTotal}
                      onChange={(e) => setEditTotal(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono font-bold text-emerald-700"
                    />
                  </div>
                </div>

                <div className="mt-3">
                  <label className="text-xs font-semibold text-slate-600">Ghi chú kế toán</label>
                  <input
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="VD: Đã đối chiếu ảnh trụ bơm, khớp thực tế"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>

                {reviewError && (
                  <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{reviewError}</p>
                )}

                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    disabled={savingReview}
                    onClick={() => handleReviewAction('reject')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4" />
                    Từ chối &amp; Hoàn quỹ
                  </button>
                  <button
                    type="button"
                    disabled={savingReview}
                    onClick={() => handleReviewAction('approve')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {savingReview ? 'Đang lưu...' : 'Duyệt & Cập nhật quỹ'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

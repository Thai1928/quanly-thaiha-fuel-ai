import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Plus,
  Wallet,
  X,
} from 'lucide-react';
import { Station, StationLedger, formatDateTime, formatVnd } from '../lib/types';
import { apiFetch } from '../lib/api';

interface StationsPanelProps {
  stations: Station[];
  ledger: StationLedger[];
  ensureSignedIn: () => Promise<boolean>;
  onNotify: (msg: string) => void;
}

export default function StationsPanel({
  stations,
  ledger,
  ensureSignedIn,
  onNotify,
}: StationsPanelProps) {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newInitial, setNewInitial] = useState('50000000');
  const [newAlert, setNewAlert] = useState('10000000');
  const [creating, setCreating] = useState(false);

  const [topupStation, setTopupStation] = useState<Station | null>(null);
  const [topupAmount, setTopupAmount] = useState('20000000');
  const [topupNote, setTopupNote] = useState('Kế toán chuyển khoản nạp tiền quỹ dầu');
  const [toppingUp, setToppingUp] = useState(false);
  const [formError, setFormError] = useState('');

  async function handleCreateStation(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    const ok = await ensureSignedIn();
    if (!ok) return;

    setCreating(true);
    try {
      await apiFetch('/api/stations', {
        method: 'POST',
        body: {
          name: newName,
          address: newAddress,
          initialBalance: Number(newInitial || 0),
          lowBalanceAlert: Number(newAlert || 5000000),
        },
      });
      setNewName('');
      setNewAddress('');
      setShowCreateModal(false);
      onNotify(`Đã thêm cây xăng "${newName}" thành công.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Lỗi thêm cây xăng.');
    } finally {
      setCreating(false);
    }
  }

  async function handleTopup(e: React.FormEvent) {
    e.preventDefault();
    if (!topupStation) return;
    setFormError('');
    const ok = await ensureSignedIn();
    if (!ok) return;

    setToppingUp(true);
    try {
      const res = await apiFetch<{ newBalance: number }>(`/api/stations/${topupStation.id}/topup`, {
        method: 'POST',
        body: {
          amount: Number(topupAmount),
          note: topupNote,
        },
      });
      onNotify(
        `Đã nạp +${formatVnd(Number(topupAmount))} vào ${topupStation.name}. Số dư mới: ${formatVnd(res.newBalance)}.`
      );
      setTopupStation(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Lỗi nạp tiền.');
    } finally {
      setToppingUp(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Quỹ Tiền Nạp Cây Xăng &amp; Sổ Cái Công Nợ</h2>
          <p className="text-sm text-slate-500">
            Theo dõi chính xác số tiền kế toán đã nạp và số dư còn lại sau mỗi lượt tài xế đổ dầu.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setFormError('');
            setShowCreateModal(true);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-slate-800"
        >
          <Plus className="h-4 w-4 text-emerald-400" />
          Thêm cây xăng mới
        </button>
      </div>

      {/* Danh sách cây xăng */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {stations.length === 0 ? (
          <div className="col-span-full rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
            Chưa có cây xăng nào. Bấm <strong>"Thêm cây xăng mới"</strong> để bắt đầu quản lý số dư quỹ dầu.
          </div>
        ) : (
          stations.map((st) => {
            const isLow = st.currentBalance < st.lowBalanceAlert;
            return (
              <div
                key={st.id}
                className={`rounded-xl border bg-white p-5 shadow-sm transition ${
                  isLow ? 'border-amber-300 ring-1 ring-amber-200' : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={`rounded-xl p-2.5 ${
                        isLow ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      <Building2 className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="font-bold text-slate-900">{st.name}</h3>
                      <p className="text-xs text-slate-500">{st.address || 'Chưa cập nhật địa chỉ'}</p>
                    </div>
                  </div>
                  {isLow && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Sắp hết quỹ
                    </span>
                  )}
                </div>

                <div className="mt-4 flex items-end justify-between border-t border-slate-100 pt-4">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Số dư hiện còn tại cây</p>
                    <p
                      className={`mt-0.5 font-mono text-2xl font-extrabold tabular-nums ${
                        st.currentBalance < 0
                          ? 'text-rose-600'
                          : isLow
                            ? 'text-amber-600'
                            : 'text-emerald-700'
                      }`}
                    >
                      {formatVnd(st.currentBalance)}
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Ngưỡng cảnh báo: {formatVnd(st.lowBalanceAlert)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setFormError('');
                      setTopupStation(st);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700"
                  >
                    <Wallet className="h-4 w-4" />
                    Nạp tiền quỹ
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Sổ cái thu/chi cây xăng */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-5 py-4">
          <h3 className="font-bold text-slate-900">Sổ cái biến động tiền tại cây xăng (Nạp / Trừ / Điều chỉnh)</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Thời gian</th>
                <th className="px-4 py-3">Cây xăng</th>
                <th className="px-4 py-3">Loại giao dịch</th>
                <th className="px-4 py-3">Nội dung</th>
                <th className="px-4 py-3 text-right">Biến động</th>
                <th className="px-4 py-3 text-right">Số dư sau GD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ledger.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Chưa có giao dịch nạp hoặc trừ quỹ nào.
                  </td>
                </tr>
              ) : (
                ledger.map((row) => {
                  const isPositive = row.amount >= 0;
                  return (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-slate-600">
                        {formatDateTime(row.createdAt)}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800">{row.stationName}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            row.entryType === 'TOPUP'
                              ? 'bg-emerald-100 text-emerald-800'
                              : row.entryType === 'FUEL_DEDUCT'
                                ? 'bg-slate-100 text-slate-700'
                                : 'bg-blue-100 text-blue-800'
                          }`}
                        >
                          {isPositive ? (
                            <ArrowDownLeft className="h-3.5 w-3.5" />
                          ) : (
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          )}
                          {row.entryType === 'TOPUP'
                            ? 'Nạp tiền'
                            : row.entryType === 'FUEL_DEDUCT'
                              ? 'Trừ đổ dầu'
                              : 'Điều chỉnh'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{row.note}</td>
                      <td
                        className={`whitespace-nowrap px-4 py-3 text-right font-mono font-bold tabular-nums ${
                          isPositive ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        {isPositive ? '+' : ''}
                        {formatVnd(row.amount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {formatVnd(row.balanceAfter)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal thêm cây xăng */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleCreateStation} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Thêm cây xăng đối tác</h3>
              <button type="button" onClick={() => setShowCreateModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-600">Tên cây xăng *</label>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="VD: Petrolimex CH 15 - QL1A"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">Địa chỉ</label>
                <input
                  value={newAddress}
                  onChange={(e) => setNewAddress(e.target.value)}
                  placeholder="VD: KCN Sóng Thần, Bình Dương"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600">Tiền nạp ban đầu (VNĐ)</label>
                  <input
                    type="number"
                    min="0"
                    value={newInitial}
                    onChange={(e) => setNewInitial(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600">Cảnh báo khi dưới (VNĐ)</label>
                  <input
                    type="number"
                    min="0"
                    value={newAlert}
                    onChange={(e) => setNewAlert(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
            </div>
            {formError && <p className="mt-3 text-xs font-medium text-rose-600">{formError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {creating ? 'Đang lưu...' : 'Tạo cây xăng'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal nạp tiền quỹ */}
      {topupStation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form onSubmit={handleTopup} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Nạp thêm tiền quỹ cây xăng</h3>
                <p className="text-xs text-slate-500">{topupStation.name}</p>
              </div>
              <button type="button" onClick={() => setTopupStation(null)} className="text-slate-400 hover:text-slate-600">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-4 rounded-xl bg-slate-50 p-3 text-sm">
              Số dư hiện tại:{' '}
              <strong className="font-mono text-emerald-700">{formatVnd(topupStation.currentBalance)}</strong>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-600">Số tiền kế toán nạp thêm (VNĐ) *</label>
                <input
                  type="number"
                  required
                  min="1000"
                  step="1000"
                  value={topupAmount}
                  onChange={(e) => setTopupAmount(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base font-mono font-bold text-emerald-700"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[10000000, 20000000, 50000000, 100000000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setTopupAmount(String(preset))}
                      className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-emerald-100 hover:text-emerald-800"
                    >
                      +{(preset / 1000000).toFixed(0)} triệu
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-600">Ghi chú chứng từ / Ủy nhiệm chi</label>
                <input
                  value={topupNote}
                  onChange={(e) => setTopupNote(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            {formError && <p className="mt-3 text-xs font-medium text-rose-600">{formError}</p>}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTopupStation(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={toppingUp}
                className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {toppingUp ? 'Đang cộng quỹ...' : 'Xác nhận nạp tiền'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

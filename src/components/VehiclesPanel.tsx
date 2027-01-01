import React, { useState } from 'react';
import { addDoc, collection, deleteDoc, doc } from 'firebase/firestore';
import { Plus, Trash2, Truck } from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { Vehicle, normalizePlate } from '../lib/types';

interface VehiclesPanelProps {
  vehicles: Vehicle[];
  ensureSignedIn: () => Promise<boolean>;
  onNotify: (msg: string) => void;
}

export default function VehiclesPanel({
  vehicles,
  ensureSignedIn,
  onNotify,
}: VehiclesPanelProps) {
  const [plateNumber, setPlateNumber] = useState('');
  const [vehicleName, setVehicleName] = useState('');
  const [defaultFuelType, setDefaultFuelType] = useState('DO 0,05S-II');
  const [driverName, setDriverName] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  async function handleAddVehicle(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');

    const ok = await ensureSignedIn();
    if (!ok || !auth.currentUser) return;

    const cleanPlate = plateNumber.trim().toUpperCase();
    const norm = normalizePlate(cleanPlate);
    if (norm.length < 4) {
      setErrorMsg('Biển số xe tối thiểu 4 ký tự chữ/số (VD: 68A-349.45).');
      return;
    }

    setSaving(true);
    try {
      await addDoc(collection(db, 'vehicles'), {
        ownerId: auth.currentUser.uid,
        plateNumber: cleanPlate.slice(0, 24),
        normalizedPlate: norm,
        vehicleName: (vehicleName.trim() || 'Xe tải công ty').slice(0, 100),
        defaultFuelType: defaultFuelType.trim().slice(0, 50),
        driverName: driverName.trim().slice(0, 80),
        isActive: true,
        createdAt: new Date().toISOString(),
      });
      setPlateNumber('');
      setVehicleName('');
      setDriverName('');
      onNotify(`Đã thêm xe ${cleanPlate} vào đội xe công ty.`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'vehicles');
      } catch (wrapped) {
        setErrorMsg(wrapped instanceof Error ? wrapped.message : 'Không thêm được xe.');
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(v: Vehicle) {
    const ok = await ensureSignedIn();
    if (!ok) return;
    try {
      await deleteDoc(doc(db, 'vehicles', v.id));
      onNotify(`Đã xóa xe ${v.plateNumber}.`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `vehicles/${v.id}`);
      } catch (wrapped) {
        setErrorMsg(wrapped instanceof Error ? wrapped.message : 'Không xóa được xe.');
      }
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Danh Sách Đội Xe Công Ty</h2>
        <p className="text-sm text-slate-500">
          Hệ thống dùng danh sách này để tự động đối chiếu biển số khi tài xế chụp ảnh đổ dầu. Xe ngoài danh sách sẽ tự động gắn cờ cảnh báo cho kế toán.
        </p>
      </div>

      {/* Form thêm xe */}
      <form
        onSubmit={handleAddVehicle}
        className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-5"
      >
        <div>
          <label className="text-xs font-semibold text-slate-600">Biển số xe *</label>
          <input
            required
            value={plateNumber}
            onChange={(e) => setPlateNumber(e.target.value)}
            placeholder="VD: 68A-349.45"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono uppercase"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600">Loại xe / Mô tả</label>
          <input
            value={vehicleName}
            onChange={(e) => setVehicleName(e.target.value)}
            placeholder="VD: Hyundai tải xanh 3.5T"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600">Nhiên liệu mặc định</label>
          <select
            value={defaultFuelType}
            onChange={(e) => setDefaultFuelType(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="DO 0,05S-II">Dầu DO 0,05S-II</option>
            <option value="DO 0,001S-V">Dầu DO 0,001S-V</option>
            <option value="RON 95-III">Xăng RON 95-III</option>
            <option value="E5 RON 92-II">Xăng E5 RON 92-II</option>
          </select>
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600">Tài xế phụ trách</label>
          <input
            value={driverName}
            onChange={(e) => setDriverName(e.target.value)}
            placeholder="VD: Nguyễn Văn Hùng"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            {saving ? 'Đang thêm...' : 'Thêm xe'}
          </button>
        </div>
        {errorMsg && <p className="col-span-full text-xs font-medium text-rose-600">{errorMsg}</p>}
      </form>

      {/* Bảng xe */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {vehicles.length === 0 ? (
          <div className="col-span-full rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
            Chưa có xe nào được đăng ký. Thêm biển số đầu tiên (VD <span className="font-mono font-bold">68A-349.45</span>) ở biểu mẫu phía trên.
          </div>
        ) : (
          vehicles.map((v) => (
            <div key={v.id} className="flex items-start justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start gap-3">
                <div className="rounded-xl bg-slate-100 p-2.5 text-slate-700">
                  <Truck className="h-5 w-5" />
                </div>
                <div>
                  <div className="inline-block rounded border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-sm font-extrabold text-slate-900">
                    {v.plateNumber}
                  </div>
                  <p className="mt-1.5 text-sm font-semibold text-slate-800">{v.vehicleName}</p>
                  <p className="text-xs text-slate-500">
                    {v.defaultFuelType} • Tài xế: {v.driverName || 'Chưa phân công'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(v)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                title="Xóa xe"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

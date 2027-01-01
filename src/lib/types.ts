export interface Station {
  id: string;
  ownerId: string;
  name: string;
  address: string;
  currentBalance: number;
  lowBalanceAlert: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Vehicle {
  id: string;
  ownerId: string;
  plateNumber: string;
  normalizedPlate: string;
  vehicleName: string;
  defaultFuelType: string;
  driverName: string;
  isActive: boolean;
  createdAt: string;
}

export type FuelLogStatus = 'verified' | 'needs_review' | 'approved' | 'rejected';

export interface FuelLog {
  id: string;
  ownerId: string;
  stationId: string;
  stationName: string;
  vehicleId: string;
  plateDetected: string;
  driverName: string;
  fuelType: string;
  liters: number;
  unitPrice: number;
  totalAmount: number;
  pumpRawAmount: number;
  expectedAmount: number;
  status: FuelLogStatus;
  validationNote: string;
  sourceMode: string;
  timemarkText: string;
  gpsLat: number;
  gpsLng: number;
  photoDocId: string;
  capturedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface FuelPhoto {
  id: string;
  ownerId: string;
  fuelLogId: string;
  platePhotoDataUrl: string;
  pumpPhotoDataUrl: string;
  timemarkText: string;
  createdAt: string;
}

export type LedgerEntryType = 'TOPUP' | 'FUEL_DEDUCT' | 'ADJUSTMENT';

export interface StationLedger {
  id: string;
  ownerId: string;
  stationId: string;
  stationName: string;
  entryType: LedgerEntryType;
  amount: number;
  balanceAfter: number;
  fuelLogId: string;
  note: string;
  createdAt: string;
}

export function formatVnd(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${safe.toLocaleString('vi-VN')} ₫`;
}

export function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function normalizePlate(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 24);
}

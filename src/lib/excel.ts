import * as XLSX from 'xlsx';
import { FuelLog, Station, formatDateTime } from './types';

const STATUS_LABELS: Record<string, string> = {
  verified: 'AI đối chiếu khớp',
  needs_review: 'Cần kế toán kiểm tra',
  approved: 'Kế toán đã duyệt',
  rejected: 'Đã từ chối / Hoàn quỹ',
};

export function exportFuelReportToExcel(logs: FuelLog[], stations: Station[]): void {
  const logRows = logs.map((item, idx) => ({
    STT: idx + 1,
    'Thời gian đổ': formatDateTime(item.capturedAt),
    'Cây xăng': item.stationName,
    'Biển số xe': item.plateDetected,
    'Tài xế': item.driverName,
    'Loại nhiên liệu': item.fuelType,
    'Số lít': item.liters,
    'Đơn giá (VNĐ/L)': item.unitPrice,
    'Thành tiền (VNĐ)': item.totalAmount,
    'Hiển thị trụ bơm': item.pumpRawAmount,
    'Trạng thái': STATUS_LABELS[item.status] || item.status,
    'Ghi chú đối chiếu': item.validationNote || '',
    'Dấu Timemark': item.timemarkText || '',
    'Vĩ độ GPS': item.gpsLat || '',
    'Kinh độ GPS': item.gpsLng || '',
  }));

  const stationRows = stations.map((st, idx) => ({
    STT: idx + 1,
    'Tên cây xăng': st.name,
    'Địa chỉ': st.address || '',
    'Số dư quỹ hiện tại (VNĐ)': st.currentBalance,
    'Ngưỡng cảnh báo nạp thêm (VNĐ)': st.lowBalanceAlert,
    'Tình trạng quỹ': st.currentBalance < st.lowBalanceAlert ? 'Sắp hết tiền - Cần nạp thêm' : 'Ổn định',
    'Cập nhật gần nhất': formatDateTime(st.updatedAt),
  }));

  const wb = XLSX.utils.book_new();

  const wsLogs = XLSX.utils.json_to_sheet(
    logRows.length > 0
      ? logRows
      : [{ 'Thông báo': 'Chưa có lượt đổ dầu nào trong bộ lọc đang chọn' }]
  );
  wsLogs['!cols'] = [
    { wch: 6 },
    { wch: 18 },
    { wch: 28 },
    { wch: 14 },
    { wch: 20 },
    { wch: 14 },
    { wch: 10 },
    { wch: 15 },
    { wch: 18 },
    { wch: 16 },
    { wch: 22 },
    { wch: 36 },
    { wch: 34 },
    { wch: 12 },
    { wch: 12 },
  ];

  const wsStations = XLSX.utils.json_to_sheet(
    stationRows.length > 0 ? stationRows : [{ 'Thông báo': 'Chưa có cây xăng nào' }]
  );
  wsStations['!cols'] = [
    { wch: 6 },
    { wch: 30 },
    { wch: 30 },
    { wch: 24 },
    { wch: 26 },
    { wch: 26 },
    { wch: 20 },
  ];

  XLSX.utils.book_append_sheet(wb, wsLogs, 'Nhat_Ky_Do_Dau');
  XLSX.utils.book_append_sheet(wb, wsStations, 'Quy_Cay_Xang');

  const today = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Bao_Cao_Nhien_Lieu_${today}.xlsx`);
}

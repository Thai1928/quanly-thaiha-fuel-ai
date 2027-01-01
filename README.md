# Quản Lý Nhiên Liệu Đội Xe & Quỹ Cây Xăng (Thái Hà)

Hệ thống quản lý đổ dầu cho đội xe vận tải tích hợp **AI Computer Vision & OCR chạy trực tiếp ngay trên trình duyệt (0 API Key, không cần cài Server CV riêng)**, **Camera đóng dấu Timemark**, **tự động đối chiếu toán học & trừ quỹ cây xăng**, và **Xuất báo cáo Excel (`.xlsx`)**.

- **Website đang chạy trực tiếp:** https://quanly-thaiha.cloud.run

## Điểm nổi bật của bản AI Computer Vision Tích Hợp (v2)

Lấy cảm hứng từ 4 dự án mã nguồn mở (`Inventory.ai`, `mataresit-app`, `sparrow`, `Scan-to-Excel`):

1. **AI Computer Vision + WebAssembly OCR chạy ngay trên web (`src/lib/cvOcrEngine.ts`)**:
   - **Không cần API Key**, **không cần nhập địa chỉ Server CV-AI tự host / Cloudflare Tunnel**.
   - Tự động định vị vùng biển số xe Việt Nam (biển trắng & biển vàng), khử nhiễu nền và đối chiếu với danh sách xe công ty.
   - Tự động lọc màu đèn LED trụ bơm (LED xanh Petrolimex / LED đỏ PVOIL / màn hình LCD), tách 3 dòng số (`Thành tiền`, `Số lít`, `Đơn giá`), giải mã bằng **bộ phân tích LED 7 đoạn kết hợp Tesseract WASM OCR** và **đối chiếu toán học** (`Số lít × Đơn giá ≈ Thành tiền`, tự quy đổi màn hình 6 chữ số nghìn đồng VD `1280.11 → 1.280.110 ₫`).
2. **Giao diện Kéo-Thả & Chụp Camera 4 góc xanh + Timemark (`src/components/ScannerPanel.tsx`)**:
   - Kéo thả ảnh hoặc mở Camera trực tiếp để đóng dấu ngày giờ, tên cây xăng và GPS chống gian lận.
   - **Bảng kết quả cho phép sửa trực tiếp** (`Scan-to-Excel` + `mataresit-app`) kèm thanh kiểm toán công thức thời gian thực.
   - **Chế độ kiểm tra Thị giác CV & JSON chuẩn hóa** (`sparrow`): xem trực tiếp khung ROI biển số, khung 3 dòng LED, mặt nạ lõi LED 7 đoạn và dữ liệu JSON chuẩn hóa.
3. **Quản lý Quỹ cây xăng & Xuất Excel 1 chạm (`Inventory.ai` + `Scan-to-Excel`)**:
   - Tự động trừ quỹ cây xăng theo giao dịch nguyên tử, ghi sổ cái công nợ, kế toán duyệt/điều chỉnh hoàn quỹ và xuất file `.xlsx` 3 sheet.

## Cấu trúc thư mục

```text
quanly-thaiha-fuel-ai/
├── src/
│   ├── lib/cvOcrEngine.ts     # Bộ máy AI Computer Vision + LED 7 đoạn + WASM OCR chạy trên trình duyệt
│   ├── lib/timemark.ts        # Đóng dấu Timemark (ngày giờ, cây xăng, GPS) lên Canvas
│   ├── lib/excel.ts           # Xuất báo cáo Excel (.xlsx) 3 sheet cho kế toán
│   └── components/            # Giao diện ScannerPanel, OverviewPanel, FuelLogsPanel, StationsPanel, VehiclesPanel
├── server.js                  # Backend API kiểm toán số liệu & giao dịch trừ quỹ nguyên tử
├── mobile/                    # App Mobile Android (Expo React Native — chụp 2 bước, Timemark GPS, build file .apk)
├── cv-engine/                 # (Tham khảo thêm) Mẫu Python FastAPI CV cục bộ nếu muốn nghiên cứu train YOLO riêng
├── firestore.rules            # Quy tắc bảo mật Firestore (đã kiểm định 5/5)
└── firebase-blueprint.json
```

## Chạy thử trên máy tính cá nhân (Local Dev)

```bash
npm install
npm run build
npm start
```

## Đóng gói file `.apk` cho tài xế Android

> Xem chi tiết tại [`mobile/README.md`](./mobile/README.md).

```powershell
cd mobile
npm install
copy .env.example .env
npx expo start
```

Xuất file `.apk` gửi nhóm Zalo:
```powershell
npm install -g eas-cli
eas login
eas build -p android --profile preview
```

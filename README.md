# Quản Lý Nhiên Liệu Đội Xe & Quỹ Cây Xăng (Thái Hà)

Hệ thống quản lý đổ dầu cho đội xe vận tải tích hợp **Camera đóng dấu Timemark**, **AI Vision nhận diện biển số & đồng hồ trụ bơm (hỗ trợ cả Server CV-AI mã nguồn mở tự build 0 API Key)**, **tự động trừ quỹ tiền nạp cây xăng** và **Xuất báo cáo Excel (`.xlsx`)**.

- **Web Dashboard Kế toán (đang chạy live):** https://quanly-thaiha.cloud.run

## Cấu trúc thư mục

```text
quanly-thaiha-fuel-ai/
├── cv-engine/          # Server Python Computer Vision AI tự build (YOLO11 + FastALPR + Ollama Qwen3-VL — 0 API Key)
├── mobile/             # App Mobile Android (Expo React Native — chụp 2 bước, Timemark GPS, build file .apk)
├── src/                # Giao diện Web Dashboard Kế toán (React + Vite + Tailwind + Xuất Excel .xlsx)
├── server.js           # Backend API & giao dịch trừ quỹ nguyên tử (Node.js + Express + Firebase Admin)
├── firestore.rules     # Quy tắc bảo mật Firestore (đã kiểm định 5/5)
└── firebase-blueprint.json
```

## 1. Chạy Server CV-AI Tự Build (0 đồng API Key) trên máy tính của bạn

> Xem chi tiết tại [`cv-engine/README.md`](./cv-engine/README.md).

1. Cài **Python 3.12** (trên Windows nhớ tích **Add python.exe to PATH**), **Ollama** (https://ollama.com) và **Cloudflare Tunnel** (`winget install --id Cloudflare.cloudflared`).
2. Tải model Vision LLM mã nguồn mở chạy offline:
   ```bash
   ollama pull qwen3-vl:4b
   ```
3. Mở PowerShell số 1 (giữ mở):
   ```powershell
   cd cv-engine
   python -m venv .venv
   .venv\Scripts\activate
   pip install -r requirements.txt
   uvicorn main:app --host 0.0.0.0 --port 8000
   ```
4. Mở PowerShell số 2 (giữ mở):
   ```powershell
   cloudflared tunnel --url http://127.0.0.1:8000
   ```
5. Copy link `https://...trycloudflare.com` dán vào mục **Camera Đổ Dầu → Server CV-AI Tự Build (0 API Key)** trên https://quanly-thaiha.cloud.run.

## 2. Chạy thử & đóng gói file `.apk` cho tài xế Android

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

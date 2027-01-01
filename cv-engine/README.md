# Self-Hosted Computer Vision AI Engine (0 API Key)

Thư mục này là bộ khung **Python FastAPI** giúp bạn tự vận hành trọn bộ **3 hộp AI Vision (YOLO + OCR + Open-Source Vision LLM)** trên máy tính cá nhân hoặc VPS riêng — **hoàn toàn không tốn phí API Key của bên thứ 3**.

## Chạy nhanh trong 3 bước (Windows / Linux / macOS)

### Bước 1: Cài Ollama & tải Vision LLM mã nguồn mở (chạy offline trên máy bạn)
Tải Ollama tại https://ollama.com rồi mở Terminal chạy:
```bash
# Máy RAM 8GB / GPU 4-6GB (chỉ nặng 2.5GB):
ollama pull qwen3-vl:4b

# Hoặc máy GPU 8-12GB (chính xác hơn nữa, nặng 5GB):
ollama pull qwen3-vl:8b
```

### Bước 2: Cài môi trường Python cho YOLO + FastALPR + FastAPI
```bash
cd cv-engine
python3 -m venv .venv
# Windows: .venv\Scripts\activate
# Linux/macOS:
source .venv/bin/activate

pip install -r requirements.txt
```

### Bước 3: Khởi động AI Server cục bộ
```bash
uvicorn main:app --host 0.0.0.0 --port 8000
```
Mở trình duyệt vào `http://127.0.0.1:8000/docs` để thử nghiệm ngay với 2 ảnh thật (biển số + đồng hồ trụ bơm)!

## Huấn luyện model YOLO cắt mặt trụ bơm cây xăng Việt Nam
Xem chi tiết từng bước trong tài liệu `huong_dan_tu_build_cv_ai_open_source.md` và chạy [`train_pump_yolo.py`](./train_pump_yolo.py) trên Google Colab (GPU T4 miễn phí).

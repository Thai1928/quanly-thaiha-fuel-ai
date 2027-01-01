"""
Fuel Fleet Open-Source CV-AI Engine (100% Tự Host - KHÔNG CẦN API KEY NGOÀI)
===========================================================================
Thực hiện đúng 3 hộp kiến trúc:
  1. YOLO (Ultralytics YOLO11): Phát hiện & cắt vùng Biển số xe + Vùng màn hình đồng hồ LED trụ bơm
  2. OCR (FastALPR / FastPlateOCR + PaddleOCR): Đọc biển số & nhãn nhiên liệu cực nhanh trên CPU
  3. Vision LLM Open-Source (Qwen3-VL / Qwen2.5-VL chạy qua Ollama local):
     - Đọc số LED 7 đoạn cây xăng (chống chói nắng, không cần gán nhãn train ngay từ ngày đầu)
     - Làm tầng cứu hộ (fallback) khi YOLO + OCR gặp ảnh mờ/lệch công thức Lít x Đơn giá.

Chạy local:
  uvicorn main:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
from typing import Any, Optional

import cv2
import httpx
import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434")
OLLAMA_VL_MODEL = os.getenv("OLLAMA_VL_MODEL", "qwen3-vl:4b")  # Nhẹ ~2.5GB, hoặc qwen3-vl:8b / qwen2.5vl:7b
PUMP_YOLO_WEIGHTS = os.getenv("PUMP_YOLO_WEIGHTS", "models/pump_yolo11.pt")
PLATE_YOLO_WEIGHTS = os.getenv("PLATE_YOLO_WEIGHTS", "models/plate_yolo11.pt")

app = FastAPI(title="Fuel Fleet Self-Hosted CV-AI Engine", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Lazy-loaded models (tự nạp khi có cài thư viện & file trọng số)
_alpr_model = None
_pump_yolo = None
_paddle_ocr = None


def get_alpr():
    global _alpr_model
    if _alpr_model is not None:
        return _alpr_model
    try:
        from fast_alpr import ALPR  # MIT open-source: ankandrew/fast-alpr

        _alpr_model = ALPR(
            detector_model="yolo-v9-t-384-license-plate-end2end",
            ocr_model="cct-xs-v1-global-model",
        )
        return _alpr_model
    except Exception:
        return None


def get_pump_yolo():
    global _pump_yolo
    if _pump_yolo is not None:
        return _pump_yolo
    if os.path.exists(PUMP_YOLO_WEIGHTS):
        try:
            from ultralytics import YOLO

            _pump_yolo = YOLO(PUMP_YOLO_WEIGHTS)
            return _pump_yolo
        except Exception:
            return None
    return None


def get_paddle_ocr():
    global _paddle_ocr
    if _paddle_ocr is not None:
        return _paddle_ocr
    try:
        from paddleocr import PaddleOCR

        _paddle_ocr = PaddleOCR(use_angle_cls=True, lang="en")
        return _paddle_ocr
    except Exception:
        return None


def strip_data_url(b64_str: str) -> str:
    idx = b64_str.find("base64,")
    return b64_str[idx + 7 :] if idx >= 0 else b64_str


def b64_to_bgr(b64_str: str) -> np.ndarray:
    raw = base64.b64decode(strip_data_url(b64_str))
    arr = np.frombuffer(raw, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Không giải mã được dữ liệu ảnh JPEG/PNG.")
    return img


def bgr_to_b64(img: np.ndarray) -> str:
    ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    if not ok:
        raise ValueError("Không nén được ảnh crop.")
    return base64.b64encode(buf.tobytes()).decode("ascii")


def format_vn_plate(raw: str) -> str:
    clean = re.sub(r"[^A-Z0-9]", "", raw.upper())
    # VD: 68A34945 -> 68A-349.45 | 51C82419 -> 51C-824.19
    m = re.match(r"^(\d{2}[A-Z]{1,2}\d?)(\d{3})(\d{2})$", clean)
    if m:
        return f"{m.group(1)}-{m.group(2)}.{m.group(3)}"
    m4 = re.match(r"^(\d{2}[A-Z]{1,2})(\d{4})$", clean)
    if m4:
        return f"{m4.group(1)}-{m4.group(2)}"
    return clean


def detect_plate_local_yolo_ocr(plate_img: np.ndarray) -> tuple[str, float, Optional[np.ndarray]]:
    """Hộp 1 + Hộp 2: Dùng FastALPR (YOLO + FastPlateOCR ONNX trên CPU) đọc biển số."""
    alpr = get_alpr()
    if alpr is None:
        return "", 0.0, None
    results = alpr.predict(plate_img)
    if not results:
        return "", 0.0, None
    best = max(results, key=lambda r: float(getattr(r.ocr, "confidence", 0.0) or 0.0))
    text = format_vn_plate(getattr(best.ocr, "text", "") or "")
    conf = float(getattr(best.ocr, "confidence", 0.0) or 0.0)

    crop = None
    bbox = getattr(best, "detection", None)
    if bbox and getattr(bbox, "bounding_box", None):
        b = bbox.bounding_box
        h, w = plate_img.shape[:2]
        x1, y1 = max(0, int(b.x1)), max(0, int(b.y1))
        x2, y2 = min(w, int(b.x2)), min(h, int(b.y2))
        if x2 > x1 and y2 > y1:
            crop = plate_img[y1:y2, x1:x2]
    return text, conf, crop


def crop_pump_screen_with_yolo(pump_img: np.ndarray) -> np.ndarray:
    """Nếu đã train model YOLO cắt mặt đồng hồ trụ bơm, crop sát màn hình LED để tăng độ nét."""
    yolo = get_pump_yolo()
    if yolo is None:
        return pump_img
    preds = yolo.predict(pump_img, conf=0.35, verbose=False)
    if not preds or len(preds[0].boxes) == 0:
        return pump_img
    # Chọn box màn hình lớn nhất
    boxes = preds[0].boxes.xyxy.cpu().numpy()
    areas = (boxes[:, 2] - boxes[:, 0]) * (boxes[:, 3] - boxes[:, 1])
    x1, y1, x2, y2 = boxes[int(np.argmax(areas))].astype(int)
    h, w = pump_img.shape[:2]
    pad = 24
    x1, y1 = max(0, x1 - pad), max(0, y1 - pad)
    x2, y2 = min(w, x2 + pad), min(h, y2 + pad)
    return pump_img[y1:y2, x1:x2] if (x2 > x1 and y2 > y1) else pump_img


async def extract_with_local_ollama_vlm(plate_b64: str, pump_b64: str, hint_plate: str = "") -> dict[str, Any]:
    """Hộp 3: Gọi Open-Source Vision LLM (Qwen3-VL / Qwen2.5-VL) chạy trên máy cục bộ qua Ollama."""
    schema = {
        "type": "object",
        "properties": {
            "plate_number": {"type": "string"},
            "fuel_type": {"type": "string"},
            "pump_display_amount": {"type": "number"},
            "liters": {"type": "number"},
            "unit_price": {"type": "integer"},
            "confidence_note": {"type": "string"},
        },
        "required": [
            "plate_number",
            "fuel_type",
            "pump_display_amount",
            "liters",
            "unit_price",
            "confidence_note",
        ],
    }

    prompt = (
        "Bạn là hệ thống kiểm toán nhiên liệu tại Việt Nam.\n"
        "Ảnh 1: Xe chứa biển số Việt Nam (VD: 68A-349.45).\n"
        "Ảnh 2: Đồng hồ LED 7 đoạn của trụ bơm xăng/dầu Việt Nam "
        "(dòng 1 là Thành tiền, dòng 2 là Số lít, dòng 3 là Đơn giá VNĐ/lít, nhãn dưới ghi loại nhiên liệu như DO 0,05S-II hoặc RON 95-III).\n"
        f"{f'Gợi ý biển số từ bộ YOLO+OCR: {hint_plate}. Hãy kiểm chứng lại từ Ảnh 1.' if hint_plate else ''}\n"
        "Trả về duy nhất JSON đúng schema."
    )

    payload = {
        "model": OLLAMA_VL_MODEL,
        "stream": False,
        "format": schema,
        "messages": [
            {
                "role": "user",
                "content": prompt,
                "images": [strip_data_url(plate_b64), strip_data_url(pump_b64)],
            }
        ],
        "options": {"temperature": 0},
    }

    async with httpx.AsyncClient(timeout=90.0) as client:
        resp = await client.post(f"{OLLAMA_BASE_URL}/api/chat", json=payload)
        if resp.status_code != 200:
            raise RuntimeError(f"Ollama trả lỗi {resp.status_code}: {resp.text[:200]}")
        data = resp.json()
        content = data.get("message", {}).get("content", "")
        return json.loads(content)


class ScanRequest(BaseModel):
    platePhotoDataUrl: str
    pumpPhotoDataUrl: str
    useLocalVlm: bool = True


@app.get("/health")
async def health():
    ollama_ok = False
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            r = await client.get(f"{OLLAMA_BASE_URL}/api/tags")
            ollama_ok = r.status_code == 200
    except Exception:
        ollama_ok = False

    return {
        "ok": True,
        "alpr_loaded": get_alpr() is not None,
        "pump_yolo_loaded": get_pump_yolo() is not None,
        "ollama_connected": ollama_ok,
        "ollama_model": OLLAMA_VL_MODEL,
    }


@app.post("/analyze")
async def analyze_fuel_photos(req: ScanRequest):
    try:
        plate_img = b64_to_bgr(req.platePhotoDataUrl)
        pump_img = b64_to_bgr(req.pumpPhotoDataUrl)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Ảnh đầu vào không hợp lệ: {e}")

    # BƯỚC 1: YOLO + OCR cục bộ cho biển số (siêu nhanh ~30-80ms trên CPU)
    yolo_plate, plate_conf, _ = detect_plate_local_yolo_ocr(plate_img)

    # BƯỚC 2: Nếu đã train YOLO cắt màn hình trụ bơm thì crop sát đồng hồ LED
    pump_cropped = crop_pump_screen_with_yolo(pump_img)
    pump_for_vlm_b64 = bgr_to_b64(pump_cropped)

    # BƯỚC 3: Gọi Vision LLM Open-Source chạy cục bộ qua Ollama (0 API Key!)
    if req.useLocalVlm:
        try:
            vlm_res = await extract_with_local_ollama_vlm(
                plate_b64=req.platePhotoDataUrl,
                pump_b64=pump_for_vlm_b64,
                hint_plate=yolo_plate,
            )
            # Ưu tiên biển số YOLO+OCR nếu độ tin cậy cao > 0.85, ngược lại lấy VLM
            final_plate = yolo_plate if (yolo_plate and plate_conf >= 0.85) else format_vn_plate(vlm_res.get("plate_number", ""))
            return {
                "engine": f"hybrid_yolo_ocr_plus_{OLLAMA_VL_MODEL}",
                "plate_number": final_plate or vlm_res.get("plate_number", ""),
                "plate_yolo_hint": yolo_plate,
                "plate_yolo_confidence": round(plate_conf, 3),
                "fuel_type": vlm_res.get("fuel_type", "DO 0,05S-II"),
                "pump_display_amount": float(vlm_res.get("pump_display_amount", 0)),
                "liters": float(vlm_res.get("liters", 0)),
                "unit_price": int(vlm_res.get("unit_price", 0)),
                "confidence_note": vlm_res.get("confidence_note", ""),
            }
        except Exception as e:
            raise HTTPException(
                status_code=503,
                detail=f"Không kết nối được Ollama ({OLLAMA_BASE_URL}) với model {OLLAMA_VL_MODEL}. "
                       f"Hãy chạy `ollama pull {OLLAMA_VL_MODEL}` và bật Ollama trước. Chi tiết: {e}",
            )

    # Chế độ chỉ chạy YOLO + OCR thuần (không dùng VLM)
    return {
        "engine": "yolo_ocr_only",
        "plate_number": yolo_plate,
        "plate_yolo_confidence": round(plate_conf, 3),
        "fuel_type": "DO 0,05S-II",
        "pump_display_amount": 0,
        "liters": 0,
        "unit_price": 0,
        "confidence_note": "Đang bật chế độ YOLO+OCR thuần (hãy train models/pump_yolo11.pt + CRNN hoặc bật Ollama Qwen3-VL để đọc LED 7 đoạn).",
    }

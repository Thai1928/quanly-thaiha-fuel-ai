"""
Script huấn luyện YOLO11 tự nhận diện màn hình trụ bơm cây xăng Việt Nam
========================================================================
Dùng cho bài toán tự build Computer Vision từ đầu (chạy miễn phí trên Google Colab T4 GPU
hoặc máy tính có card NVIDIA):

Bước 1: Chụp 300–500 ảnh trụ bơm thực tế (Petrolimex, PVOIL...) ở nhiều góc sáng/tối.
Bước 2: Gán nhãn trên Roboflow (hoặc công cụ open-source Boundify) với 4 nhãn (classes):
  0: pump_screen   (toàn bộ khung 3 dòng LED)
  1: amount_row    (dòng thành tiền)
  2: liters_row    (dòng số lít)
  3: price_row     (dòng đơn giá)
  4: fuel_label    (nhãn dán DO 0,05S-II / RON 95-III)
Bước 3: Export dataset định dạng "YOLOv11" -> giải nén vào thư mục `dataset_pump/`.
Bước 4: Chạy `python train_pump_yolo.py` -> nhận file `models/pump_yolo11.pt`!
"""

from pathlib import Path
from ultralytics import YOLO


def main():
    data_yaml = Path("dataset_pump/data.yaml")
    if not data_yaml.exists():
        print("Chưa thấy file dataset_pump/data.yaml.")
        print("Hãy export dataset định dạng YOLO11 từ Roboflow hoặc Boundify vào thư mục dataset_pump/ trước.")
        return

    # Tải trọng số nền YOLO11n (nhẹ, chạy nhanh trên CPU lẫn điện thoại)
    model = YOLO("yolo11n.pt")

    model.train(
        data=str(data_yaml),
        epochs=100,
        imgsz=640,
        batch=16,
        patience=20,
        project="runs/pump_detector",
        name="yolo11n_vn_pump",
        # Augmentation phù hợp chụp ngoài cây xăng (chói nắng, nghiêng nhẹ)
        hsv_v=0.4,
        degrees=10.0,
        perspective=0.0005,
        fliplr=0.0,  # QUAN TRỌNG: Tắt lật ngang để không làm ngược chữ số LED!
    )

    best_pt = Path("runs/pump_detector/yolo11n_vn_pump/weights/best.pt")
    if best_pt.exists():
        out_dir = Path("models")
        out_dir.mkdir(exist_ok=True)
        target = out_dir / "pump_yolo11.pt"
        target.write_bytes(best_pt.read_bytes())
        print(f"Huấn luyện xong! Đã lưu model tại: {target}")


if __name__ == "__main__":
    main()

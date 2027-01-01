# App Mobile Android Tài Xế (Expo React Native)

Ứng dụng camera 2 bước dành cho tài xế xe tải: chụp **Biển số xe** + **Đồng hồ trụ bơm**, tự động đóng dấu **Timemark (ngày giờ + GPS)** dính chết lên ảnh và gửi thẳng về hệ thống Backend trên Cloud Run.

## 1. Chạy thử ngay trên điện thoại Android của bạn (Expo Go)

```bash
cd mobile
npm install
cp .env.example .env
npx expo start
```

Mở ứng dụng **Expo Go** trên điện thoại Android → bấm **Scan QR code** để quét mã hiện trong terminal.

## 2. Xuất file `.apk` gửi thẳng vào nhóm Zalo cho tài xế cài đặt (Miễn phí)

```bash
npm install -g eas-cli
cd mobile
eas login
eas build -p android --profile preview
```

Chờ ~10 phút để Expo build trên mây, sau đó bạn sẽ nhận được đường link tải file `.apk` để gửi thẳng cho tài xế cài trên máy Android mà không cần đẩy lên Google Play.

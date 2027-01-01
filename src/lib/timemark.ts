export interface TimemarkStampOptions {
  label: string;
  stationName: string;
  driverName: string;
  gpsText: string;
  timestampText: string;
}

/**
 * Nén ảnh về tối đa 800px và in chết dấu Timemark (ngày giờ, cây xăng, tọa độ GPS)
 * trực tiếp lên góc dưới ảnh bằng Canvas.
 */
export async function stampImageWithTimemark(
  source: HTMLVideoElement | HTMLImageElement | Blob | string,
  opts: TimemarkStampOptions
): Promise<string> {
  let imgEl: HTMLImageElement | HTMLVideoElement;
  let naturalWidth = 800;
  let naturalHeight = 600;

  if (source instanceof HTMLVideoElement) {
    imgEl = source;
    naturalWidth = source.videoWidth || 800;
    naturalHeight = source.videoHeight || 600;
  } else {
    const url = source instanceof Blob ? URL.createObjectURL(source) : String(source);
    imgEl = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Không thể đọc dữ liệu ảnh.'));
      img.src = url;
    });
    if (source instanceof Blob) {
      URL.revokeObjectURL(url);
    }
    naturalWidth = imgEl.naturalWidth || 800;
    naturalHeight = imgEl.naturalHeight || 600;
  }

  const maxW = 800;
  const scale = naturalWidth > maxW ? maxW / naturalWidth : 1;
  const width = Math.max(320, Math.round(naturalWidth * scale));
  const height = Math.max(240, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh.');

  ctx.drawImage(imgEl, 0, 0, width, height);

  // Vẽ thanh Timemark nền đen mờ ở cạnh dưới ảnh (luôn đủ chiều cao cho 3 dòng chữ)
  const barHeight = Math.max(82, Math.round(height * 0.14));
  const yStart = height - barHeight;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.fillRect(0, yStart, width, barHeight);

  // Đường viền xanh lá đặc trưng Timemark
  ctx.fillStyle = '#10b981';
  ctx.fillRect(0, yStart, 6, barHeight);

  const padX = 16;
  ctx.fillStyle = '#34d399';
  ctx.font = '700 14px Inter, system-ui, sans-serif';
  ctx.fillText(`TIMEMARK • ${opts.label.toUpperCase()}`, padX, yStart + 24);

  ctx.fillStyle = '#ffffff';
  ctx.font = '600 13px JetBrains Mono, monospace';
  ctx.fillText(`${opts.timestampText}  |  ${opts.stationName}`, padX, yStart + 46);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 12px Inter, system-ui, sans-serif';
  ctx.fillText(`Tài xế: ${opts.driverName || '—'}  •  GPS: ${opts.gpsText}`, padX, yStart + 68);

  return canvas.toDataURL('image/jpeg', 0.68);
}

/**
 * Tạo ảnh minh họa mẫu có đóng dấu Timemark (dùng cho chế độ Quét thử mẫu 1 click)
 */
export function createSampleEvidenceCanvas(kind: 'plate' | 'pump', opts: TimemarkStampOptions): string {
  const width = 760;
  const height = 520;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  if (kind === 'plate') {
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, '#1e3a5f');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#334155';
    ctx.fillRect(140, 80, 480, 220);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 4;
    ctx.strokeRect(140, 80, 480, 220);

    // Biển số 68A-349.45
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(210, 240, 340, 82);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 6;
    ctx.strokeRect(210, 240, 340, 82);

    ctx.fillStyle = '#0f172a';
    ctx.font = '800 44px JetBrains Mono, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('68A-349.45', width / 2, 297);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 18px Inter, sans-serif';
    ctx.fillText('XE TẢI HYUNDAI • ẢNH MẪU KIỂM THỬ', 160, 128);
  } else {
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 0, width, height);

    // Mặt trụ bơm Petrolimex
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(140, 42, 480, 355);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 5;
    ctx.strokeRect(140, 42, 480, 355);

    // 3 dòng LED 7 đoạn xanh lá y như ảnh thực tế
    const rows = [
      { label: 'THÀNH TIỀN', val: '1280.11', y: 80 },
      { label: 'SỐ LÍT', val: '56.592', y: 152 },
      { label: 'ĐƠN GIÁ', val: '22620', y: 224 },
    ];
    for (const r of rows) {
      ctx.fillStyle = '#064e3b';
      ctx.fillRect(185, r.y, 260, 52);
      ctx.fillStyle = '#4ade80';
      ctx.font = '700 36px JetBrains Mono, monospace';
      ctx.fillText(r.val, 205, r.y + 39);
      ctx.fillStyle = '#334155';
      ctx.font = '700 15px Inter, sans-serif';
      ctx.fillText(r.label, 465, r.y + 32);
    }

    // Nhãn dầu DO 0,05S-II
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(160, 305, 440, 74);
    ctx.fillStyle = '#1d4ed8';
    ctx.font = '800 30px Inter, sans-serif';
    ctx.fillText('DO 0,05S -II', 265, 344);
    ctx.fillStyle = '#dc2626';
    ctx.font = '600 14px Inter, sans-serif';
    ctx.fillText('TCCS 03: 2026/PLX', 290, 368);
  }

  // Đóng dấu Timemark góc dưới
  const barHeight = 82;
  const yStart = height - barHeight;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
  ctx.fillRect(0, yStart, width, barHeight);
  ctx.fillStyle = '#10b981';
  ctx.fillRect(0, yStart, 6, barHeight);

  ctx.fillStyle = '#34d399';
  ctx.font = '700 15px Inter, sans-serif';
  ctx.fillText(`TIMEMARK • ${opts.label.toUpperCase()}`, 18, yStart + 24);
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 14px JetBrains Mono, monospace';
  ctx.fillText(`${opts.timestampText}  |  ${opts.stationName}`, 18, yStart + 47);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 12px Inter, sans-serif';
  ctx.fillText(`Tài xế: ${opts.driverName || '—'}  •  GPS: ${opts.gpsText}`, 18, yStart + 68);

  return canvas.toDataURL('image/jpeg', 0.72);
}

import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Cpu,
  KeyRound,
  MapPin,
  RefreshCw,
  ScanLine,
  Sparkles,
  Upload,
  AlertTriangle,
  SlidersHorizontal,
} from 'lucide-react';
import { FuelLog, Station, formatVnd } from '../lib/types';
import { createSampleEvidenceCanvas, stampImageWithTimemark } from '../lib/timemark';
import { apiFetch } from '../lib/api';

interface ScannerPanelProps {
  stations: Station[];
  userName: string;
  ensureSignedIn: () => Promise<boolean>;
  onScanSuccess: (log: FuelLog, balanceAfter: number) => void;
  onGoToStations: () => void;
}

type CaptureStep = 'plate' | 'pump';
type ScanMode = 'self_hosted_cv' | 'ai_gemini' | 'demo_sample' | 'manual_verified';

export default function ScannerPanel({
  stations,
  userName,
  ensureSignedIn,
  onScanSuccess,
  onGoToStations,
}: ScannerPanelProps) {
  const [stationId, setStationId] = useState<string>(stations[0]?.id || '');
  const [driverName, setDriverName] = useState<string>(userName || 'Tài xế đội xe');
  const [cvEngineUrl, setCvEngineUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('fuel_cv_engine_url') || '';
    } catch {
      return '';
    }
  });
  const [mode, setMode] = useState<ScanMode>(() => {
    try {
      if (localStorage.getItem('fuel_cv_engine_url')) return 'self_hosted_cv';
      if (localStorage.getItem('fuel_gemini_api_key')) return 'ai_gemini';
    } catch {
      // ignore
    }
    return 'demo_sample';
  });
  const [geminiApiKey, setGeminiApiKey] = useState<string>(() => {
    try {
      return localStorage.getItem('fuel_gemini_api_key') || '';
    } catch {
      return '';
    }
  });
  const [showKeyBox, setShowKeyBox] = useState(false);

  const [platePhoto, setPlatePhoto] = useState<string>('');
  const [pumpPhoto, setPumpPhoto] = useState<string>('');
  const [timemarkText, setTimemarkText] = useState<string>('');
  const [gps, setGps] = useState<{ lat: number; lng: number; label: string }>({
    lat: 10.8705,
    lng: 106.7589,
    label: 'Chưa lấy GPS',
  });

  // Live camera modal state
  const [cameraStep, setCameraStep] = useState<CaptureStep | null>(null);
  const [cameraError, setCameraError] = useState<string>('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Manual override inputs
  const [manualPlate, setManualPlate] = useState('68A-349.45');
  const [manualFuelType, setManualFuelType] = useState('DO 0,05S-II');
  const [manualLiters, setManualLiters] = useState('56.592');
  const [manualUnitPrice, setManualUnitPrice] = useState('22620');
  const [manualRawAmount, setManualRawAmount] = useState('1280.11');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [lastResult, setLastResult] = useState<{
    log: FuelLog;
    balanceAfter: number;
    vehicleMatched: boolean;
  } | null>(null);

  useEffect(() => {
    if (!stationId && stations.length > 0) {
      setStationId(stations[0].id);
    }
  }, [stations, stationId]);

  useEffect(() => {
    if (userName && driverName === 'Tài xế đội xe') {
      setDriverName(userName);
    }
  }, [userName, driverName]);

  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, []);

  const selectedStation = stations.find((s) => s.id === stationId);

  function saveCvEngineUrl(val: string) {
    setCvEngineUrl(val);
    try {
      if (val.trim()) {
        localStorage.setItem('fuel_cv_engine_url', val.trim());
      } else {
        localStorage.removeItem('fuel_cv_engine_url');
      }
    } catch {
      // ignore storage errors
    }
  }

  function saveGeminiKey(val: string) {
    setGeminiApiKey(val);
    try {
      if (val.trim()) {
        localStorage.setItem('fuel_gemini_api_key', val.trim());
      } else {
        localStorage.removeItem('fuel_gemini_api_key');
      }
    } catch {
      // ignore storage errors
    }
  }

  function requestGps() {
    if (!navigator.geolocation) {
      setGps((prev) => ({ ...prev, label: 'Thiết bị không hỗ trợ GPS' }));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setGps({ lat, lng, label: `${lat}, ${lng}` });
      },
      () => {
        setGps((prev) => ({ ...prev, label: 'Không cấp quyền GPS' }));
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  }

  function buildStampMeta(label: string) {
    const now = new Date();
    const timestampText = new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(now);
    const stName = selectedStation?.name || 'Cây xăng chưa chọn';
    const tm = `${timestampText} • ${stName} • GPS: ${gps.label}`;
    setTimemarkText(tm);
    return {
      label,
      stationName: stName,
      driverName,
      gpsText: gps.label,
      timestampText,
    };
  }

  async function openCamera(step: CaptureStep) {
    setCameraError('');
    setCameraStep(step);
    requestGps();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
        audio: false,
      });
      streamRef.current = stream;
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setCameraError(
        'Không mở được camera trên thiết bị này. Bạn có thể chọn tải ảnh chụp trực tiếp ở nút "Tải ảnh".'
      );
    }
  }

  function stopCameraStream() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraStep(null);
  }

  async function captureFromVideo() {
    if (!videoRef.current || !cameraStep) return;
    try {
      const label = cameraStep === 'plate' ? 'Biển số xe' : 'Đồng hồ trụ bơm';
      const stamped = await stampImageWithTimemark(videoRef.current, buildStampMeta(label));
      if (cameraStep === 'plate') {
        setPlatePhoto(stamped);
      } else {
        setPumpPhoto(stamped);
      }
      stopCameraStream();
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Chụp ảnh thất bại.');
    }
  }

  async function handleFileSelect(step: CaptureStep, file: File | null) {
    if (!file) return;
    setErrorMsg('');
    try {
      const label = step === 'plate' ? 'Biển số xe' : 'Đồng hồ trụ bơm';
      const stamped = await stampImageWithTimemark(file, buildStampMeta(label));
      if (step === 'plate') setPlatePhoto(stamped);
      else setPumpPhoto(stamped);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không đọc được tệp ảnh.');
    }
  }

  function loadDemoEvidencePhotos() {
    setErrorMsg('');
    const meta1 = buildStampMeta('Biển số xe');
    const meta2 = buildStampMeta('Đồng hồ trụ bơm');
    setPlatePhoto(createSampleEvidenceCanvas('plate', meta1));
    setPumpPhoto(createSampleEvidenceCanvas('pump', meta2));
    setMode('demo_sample');
  }

  async function handleSubmitScan() {
    setErrorMsg('');
    setLastResult(null);

    const signedIn = await ensureSignedIn();
    if (!signedIn) return;

    if (!stationId) {
      setErrorMsg('Chưa có cây xăng nào. Hãy tạo cây xăng hoặc bấm "Khởi tạo dữ liệu mẫu" ở tab Tổng quan.');
      return;
    }

    let finalPlate = platePhoto;
    let finalPump = pumpPhoto;

    if ((!finalPlate || !finalPump) && mode === 'demo_sample') {
      const meta1 = buildStampMeta('Biển số xe');
      const meta2 = buildStampMeta('Đồng hồ trụ bơm');
      finalPlate = finalPlate || createSampleEvidenceCanvas('plate', meta1);
      finalPump = finalPump || createSampleEvidenceCanvas('pump', meta2);
      setPlatePhoto(finalPlate);
      setPumpPhoto(finalPump);
    }

    if (!finalPlate || !finalPump) {
      setErrorMsg('Vui lòng chụp hoặc tải đủ 2 ảnh: Biển số xe và Đồng hồ cây dầu.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        log: FuelLog;
        stationBalanceAfter: number;
        vehicleMatched: boolean;
      }>('/api/scan-fuel', {
        method: 'POST',
        geminiApiKey: mode === 'ai_gemini' ? geminiApiKey : undefined,
        body: {
          stationId,
          driverName,
          platePhotoDataUrl: finalPlate,
          pumpPhotoDataUrl: finalPump,
          timemarkText: timemarkText || new Date().toLocaleString('vi-VN'),
          gpsLat: gps.lat,
          gpsLng: gps.lng,
          mode,
          cvEngineUrl: mode === 'self_hosted_cv' ? cvEngineUrl.trim() : undefined,
          manualData:
            mode === 'manual_verified'
              ? {
                  plateNumber: manualPlate,
                  fuelType: manualFuelType,
                  liters: Number(manualLiters),
                  unitPrice: Number(manualUnitPrice),
                  pumpDisplayAmount: Number(manualRawAmount),
                }
              : undefined,
        },
      });

      setLastResult({
        log: res.log,
        balanceAfter: res.stationBalanceAfter,
        vehicleMatched: res.vehicleMatched,
      });
      onScanSuccess(res.log, res.stationBalanceAfter);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi xử lý phiếu đổ dầu.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Camera Đổ Dầu &amp; Đóng Dấu Timemark</h2>
          <p className="text-sm text-slate-500">
            Chụp 2 ảnh thực tế (Biển số + Đồng hồ trụ bơm) để tự nhận diện, đối chiếu toán học và trừ quỹ cây xăng.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowKeyBox((v) => !v)}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50"
        >
          <KeyRound className="h-4 w-4 text-emerald-600" />
          {geminiApiKey.trim() ? 'Đã cấu hình AI Key' : 'Cài đặt AI Key'}
        </button>
      </div>

      {showKeyBox && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-emerald-950">Cấu hình khóa nhận diện ảnh AI (tùy chọn)</h3>
              <p className="text-xs text-emerald-800">
                Nhập API Key miễn phí từ Google AI Studio để đọc ảnh chụp thật ngoài cây xăng. Khóa chỉ lưu trên trình duyệt của bạn.
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              value={geminiApiKey}
              onChange={(e) => saveGeminiKey(e.target.value)}
              placeholder="Dán AIza... vào đây"
              className="flex-1 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm font-mono focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                if (geminiApiKey.trim()) setMode('ai_gemini');
                setShowKeyBox(false);
              }}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              Lưu &amp; Dùng AI thật
            </button>
          </div>
        </div>
      )}

      {stations.length === 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <p className="font-semibold">Chưa có cây xăng nào để trừ tiền quỹ</p>
                <p className="mt-0.5 text-amber-800">
                  Hãy thêm ít nhất 1 cây xăng (hoặc tạo dữ liệu mẫu ở trang Tổng quan) trước khi gửi phiếu đổ dầu.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onGoToStations}
              className="shrink-0 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700"
            >
              Đến Quỹ cây xăng
            </button>
          </div>
        </div>
      ) : null}

      {/* Thông tin chuyến đổ */}
      <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-3">
        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
            Cây xăng đang đổ
          </label>
          <select
            value={stationId}
            onChange={(e) => setStationId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 focus:border-emerald-500 focus:outline-none"
          >
            {stations.length === 0 && <option value="">-- Chưa có cây xăng --</option>}
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} (Còn {formatVnd(s.currentBalance)})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
            Tên tài xế
          </label>
          <input
            type="text"
            value={driverName}
            onChange={(e) => setDriverName(e.target.value)}
            placeholder="VD: Nguyễn Văn Hùng"
            className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
            Tọa độ GPS Timemark
          </label>
          <div className="flex items-center gap-2">
            <div className="flex flex-1 items-center gap-1.5 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-mono text-slate-600">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span className="truncate">{gps.label}</span>
            </div>
            <button
              type="button"
              onClick={requestGps}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Định vị
            </button>
          </div>
        </div>
      </div>

      {/* 2 Ô Chụp ảnh thực tế có Timemark */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Ảnh 1: Biển số xe */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                Bước 1
              </span>
              <h3 className="mt-1 text-base font-bold text-slate-900">Ảnh Biển Số Xe</h3>
            </div>
            {platePhoto && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600">
                <CheckCircle2 className="h-4 w-4" /> Đã đóng Timemark
              </span>
            )}
          </div>

          <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-slate-300 bg-slate-900">
            {platePhoto ? (
              <img src={platePhoto} alt="Ảnh biển số đã đóng Timemark" className="h-full w-full object-contain" />
            ) : (
              <div className="relative flex h-full w-full flex-col items-center justify-center p-6 text-center">
                {/* Khung ngắm xanh lá 4 góc */}
                <div className="pointer-events-none relative h-32 w-56">
                  <span className="absolute left-0 top-0 h-6 w-6 border-l-4 border-t-4 border-emerald-400" />
                  <span className="absolute right-0 top-0 h-6 w-6 border-r-4 border-t-4 border-emerald-400" />
                  <span className="absolute bottom-0 left-0 h-6 w-6 border-b-4 border-l-4 border-emerald-400" />
                  <span className="absolute bottom-0 right-0 h-6 w-6 border-b-4 border-r-4 border-emerald-400" />
                  <div className="flex h-full items-center justify-center">
                    <span className="rounded bg-emerald-500/20 px-3 py-1 font-mono text-xs font-bold text-emerald-300">
                      68A-349.45
                    </span>
                  </div>
                </div>
                <p className="mt-3 text-xs text-slate-300">Đưa biển số xe vào khung xanh rồi bấm chụp</p>
              </div>
            )}
          </div>

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => openCamera('plate')}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <Camera className="h-4 w-4 text-emerald-400" />
              Mở Camera
            </button>
            <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              <Upload className="h-4 w-4" />
              Tải ảnh
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => handleFileSelect('plate', e.target.files?.[0] || null)}
              />
            </label>
          </div>
        </div>

        {/* Ảnh 2: Đồng hồ trụ bơm */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                Bước 2
              </span>
              <h3 className="mt-1 text-base font-bold text-slate-900">Ảnh Đồng Hồ Cây Dầu</h3>
            </div>
            {pumpPhoto && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600">
                <CheckCircle2 className="h-4 w-4" /> Đã đóng Timemark
              </span>
            )}
          </div>

          <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-slate-300 bg-slate-900">
            {pumpPhoto ? (
              <img src={pumpPhoto} alt="Ảnh trụ bơm đã đóng Timemark" className="h-full w-full object-contain" />
            ) : (
              <div className="relative flex h-full w-full flex-col items-center justify-center p-6 text-center">
                <div className="pointer-events-none relative h-36 w-52">
                  <span className="absolute left-0 top-0 h-6 w-6 border-l-4 border-t-4 border-emerald-400" />
                  <span className="absolute right-0 top-0 h-6 w-6 border-r-4 border-t-4 border-emerald-400" />
                  <span className="absolute bottom-0 left-0 h-6 w-6 border-b-4 border-l-4 border-emerald-400" />
                  <span className="absolute bottom-0 right-0 h-6 w-6 border-b-4 border-r-4 border-emerald-400" />
                  <div className="flex h-full flex-col items-center justify-center gap-1 font-mono text-xs text-emerald-300">
                    <span className="rounded bg-emerald-950/90 px-3 py-0.5">1280.11</span>
                    <span className="rounded bg-emerald-950/90 px-3 py-0.5">56.592 L</span>
                    <span className="rounded bg-emerald-950/90 px-3 py-0.5">DO 0,05S-II</span>
                  </div>
                </div>
                <p className="mt-3 text-xs text-slate-300">Chụp rõ 3 dòng số LED và nhãn dầu/xăng</p>
              </div>
            )}
          </div>

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => openCamera('pump')}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <Camera className="h-4 w-4 text-emerald-400" />
              Mở Camera
            </button>
            <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              <Upload className="h-4 w-4" />
              Tải ảnh
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => handleFileSelect('pump', e.target.files?.[0] || null)}
              />
            </label>
          </div>
        </div>
      </div>

      {/* Chế độ nhận diện & Gửi xử lý */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setMode('self_hosted_cv')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                mode === 'self_hosted_cv'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              Server CV-AI Tự Build (0 API Key)
            </button>
            <button
              type="button"
              onClick={() => setMode('ai_gemini')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                mode === 'ai_gemini'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Vision (Dùng API Key)
            </button>
            <button
              type="button"
              onClick={() => setMode('demo_sample')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                mode === 'demo_sample'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <ScanLine className="h-3.5 w-3.5" />
              Quét Thử Mẫu Petrolimex (68A-349.45)
            </button>
            <button
              type="button"
              onClick={() => setMode('manual_verified')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                mode === 'manual_verified'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Nhập Số Liệu + Ảnh Timemark
            </button>
          </div>

          <button
            type="button"
            onClick={loadDemoEvidencePhotos}
            className="text-xs font-semibold text-emerald-700 underline decoration-emerald-300 underline-offset-4 hover:text-emerald-800"
          >
            Nạp sẵn 2 ảnh mẫu có Timemark
          </button>
        </div>

        {mode === 'self_hosted_cv' && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <label className="block text-xs font-bold uppercase tracking-wide text-emerald-950">
              Địa chỉ Server CV-AI tự host (YOLO + OCR + Ollama Qwen3-VL — Không cần API Key)
            </label>
            <input
              type="url"
              value={cvEngineUrl}
              onChange={(e) => saveCvEngineUrl(e.target.value)}
              placeholder="VD: https://ten-tunnel-cua-ban.trycloudflare.com"
              className="mt-2 w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm font-mono text-slate-900 focus:border-emerald-500 focus:outline-none"
            />
            <p className="mt-2 text-xs text-emerald-900">
              Chạy <span className="font-mono font-semibold">uvicorn main:app --port 8000</span> trong thư mục{' '}
              <span className="font-mono font-semibold">cv-engine/</span> trên máy bạn, rồi mở link HTTPS miễn phí bằng{' '}
              <span className="font-mono font-semibold">cloudflared tunnel --url http://127.0.0.1:8000</span> và dán vào ô trên.
            </p>
          </div>
        )}

        {mode === 'manual_verified' && (
          <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-5">
            <div>
              <label className="text-xs font-semibold text-slate-600">Biển số xe</label>
              <input
                value={manualPlate}
                onChange={(e) => setManualPlate(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono uppercase"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600">Loại dầu/xăng</label>
              <input
                value={manualFuelType}
                onChange={(e) => setManualFuelType(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600">Số lít</label>
              <input
                type="number"
                step="0.001"
                value={manualLiters}
                onChange={(e) => setManualLiters(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600">Đơn giá (₫/L)</label>
              <input
                type="number"
                value={manualUnitPrice}
                onChange={(e) => setManualUnitPrice(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600">Số trên LED</label>
              <input
                type="number"
                step="0.01"
                value={manualRawAmount}
                onChange={(e) => setManualRawAmount(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-mono"
              />
            </div>
          </div>
        )}

        {errorMsg && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {errorMsg}
          </div>
        )}

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">
            Hệ thống sẽ tự kiểm tra công thức <span className="font-mono font-semibold text-slate-700">Số lít × Đơn giá</span>, tự quy đổi màn hình rút gọn nghìn đồng (VD <span className="font-mono">1280.11 → 1.280.110 ₫</span>) và trừ quỹ cây xăng.
          </p>
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmitScan}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
          >
            {submitting ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" />
                Đang phân tích &amp; trừ quỹ...
              </>
            ) : (
              <>
                <ScanLine className="h-4 w-4" />
                Gửi Nhận Diện &amp; Lưu Phiếu
              </>
            )}
          </button>
        </div>

        {lastResult && (
          <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-emerald-900">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                Đã lưu phiếu đổ dầu &amp; cập nhật quỹ cây xăng!
              </div>
              <span
                className={`rounded-full px-3 py-0.5 text-xs font-bold ${
                  lastResult.log.status === 'verified'
                    ? 'bg-emerald-200 text-emerald-900'
                    : 'bg-amber-200 text-amber-900'
                }`}
              >
                {lastResult.log.status === 'verified' ? 'Đối chiếu khớp 100%' : 'Cần kế toán kiểm tra'}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
              <div className="rounded-lg bg-white p-2.5">
                <p className="text-xs text-slate-500">Biển số</p>
                <p className="font-mono font-bold text-slate-900">{lastResult.log.plateDetected}</p>
              </div>
              <div className="rounded-lg bg-white p-2.5">
                <p className="text-xs text-slate-500">Nhiên liệu</p>
                <p className="font-semibold text-slate-900">{lastResult.log.fuelType}</p>
              </div>
              <div className="rounded-lg bg-white p-2.5">
                <p className="text-xs text-slate-500">Số lít × Đơn giá</p>
                <p className="font-mono font-semibold text-slate-900">
                  {lastResult.log.liters}L × {lastResult.log.unitPrice.toLocaleString('vi-VN')}
                </p>
              </div>
              <div className="rounded-lg bg-white p-2.5">
                <p className="text-xs text-slate-500">Thành tiền đã trừ</p>
                <p className="font-mono font-bold text-red-600">-{formatVnd(lastResult.log.totalAmount)}</p>
              </div>
              <div className="rounded-lg bg-white p-2.5">
                <p className="text-xs text-slate-500">Số dư còn tại cây</p>
                <p className="font-mono font-bold text-emerald-700">{formatVnd(lastResult.balanceAfter)}</p>
              </div>
            </div>

            {lastResult.log.validationNote && (
              <p className="mt-2.5 text-xs text-emerald-900">
                <strong>Kiểm tra tự động:</strong> {lastResult.log.validationNote}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Modal Live Camera */}
      {cameraStep && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4">
          <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 text-white">
              <span className="font-bold">
                {cameraStep === 'plate' ? 'Bước 1: Chụp Biển Số Xe' : 'Bước 2: Chụp Đồng Hồ Cây Dầu'}
              </span>
              <button
                type="button"
                onClick={stopCameraStream}
                className="rounded-lg bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                Đóng
              </button>
            </div>

            <div className="relative aspect-[4/3] w-full bg-black">
              <video ref={videoRef} playsInline muted autoPlay className="h-full w-full object-cover" />
              {/* Khung ngắm màu xanh lá */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8">
                <div className="relative h-full w-full max-w-sm">
                  <span className="absolute left-0 top-0 h-8 w-8 border-l-4 border-t-4 border-emerald-400" />
                  <span className="absolute right-0 top-0 h-8 w-8 border-r-4 border-t-4 border-emerald-400" />
                  <span className="absolute bottom-0 left-0 h-8 w-8 border-b-4 border-l-4 border-emerald-400" />
                  <span className="absolute bottom-0 right-0 h-8 w-8 border-b-4 border-r-4 border-emerald-400" />
                </div>
              </div>
              {cameraError && (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/90 p-6 text-center text-sm text-amber-300">
                  {cameraError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-center gap-4 p-4">
              <button
                type="button"
                onClick={captureFromVideo}
                disabled={Boolean(cameraError)}
                className="flex h-14 w-14 items-center justify-center rounded-full border-4 border-emerald-400 bg-white shadow-lg transition active:scale-95 disabled:opacity-40"
                aria-label="Chụp ảnh"
              >
                <span className="h-10 w-10 rounded-full bg-emerald-600" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

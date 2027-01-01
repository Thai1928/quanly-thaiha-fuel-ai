import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Code2,
  Cpu,
  Download,
  Eye,
  FileSpreadsheet,
  MapPin,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { FuelLog, Station, Vehicle, formatVnd, normalizePlate } from '../lib/types';
import { createSampleEvidenceCanvas, stampImageWithTimemark } from '../lib/timemark';
import { analyzeFuelPhotosInBrowser, CvExtractionResult, CvProgress } from '../lib/cvOcrEngine';
import { exportFuelReportToExcel } from '../lib/excel';
import { apiFetch } from '../lib/api';

interface ScannerPanelProps {
  stations: Station[];
  vehicles: Vehicle[];
  logs: FuelLog[];
  userName: string;
  ensureSignedIn: () => Promise<boolean>;
  onScanSuccess: (log: FuelLog, balanceAfter: number) => void;
  onGoToStations: () => void;
}

type CaptureStep = 'plate' | 'pump';
type InspectorTab = 'vision' | 'json';

const FUEL_TYPE_OPTIONS = ['DO 0,05S-II', 'DO 0,001S-V', 'RON 95-III', 'RON 95-V', 'E5 RON 92-II'];

export default function ScannerPanel({
  stations,
  vehicles,
  logs,
  userName,
  ensureSignedIn,
  onScanSuccess,
  onGoToStations,
}: ScannerPanelProps) {
  const [stationId, setStationId] = useState<string>(stations[0]?.id || '');
  const [driverName, setDriverName] = useState<string>(userName || 'Tài xế đội xe');

  // Lưu cả bản gốc (để CV quét nét nhất) và bản đã đóng dấu Timemark (để hiển thị & lưu chứng từ)
  const [plateRaw, setPlateRaw] = useState<string | Blob | null>(null);
  const [pumpRaw, setPumpRaw] = useState<string | Blob | null>(null);
  const [platePhoto, setPlatePhoto] = useState<string>('');
  const [pumpPhoto, setPumpPhoto] = useState<string>('');
  const [pairVersion, setPairVersion] = useState<number>(0);

  const [timemarkText, setTimemarkText] = useState<string>('');
  const [gps, setGps] = useState<{ lat: number; lng: number; label: string }>({
    lat: 10.8705,
    lng: 106.7589,
    label: 'Chưa lấy GPS',
  });

  // Trạng thái kéo-thả (Sparrow + Scan-to-Excel)
  const [dragOver, setDragOver] = useState<CaptureStep | null>(null);

  // Camera trực tiếp
  const [cameraStep, setCameraStep] = useState<CaptureStep | null>(null);
  const [cameraError, setCameraError] = useState<string>('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Trạng thái Bộ máy Computer Vision + OCR tích hợp sẵn
  const [scanningCv, setScanningCv] = useState(false);
  const [cvProgress, setCvProgress] = useState<CvProgress | null>(null);
  const [cvResult, setCvResult] = useState<CvExtractionResult | null>(null);
  const [showInspector, setShowInspector] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('vision');
  const lastScannedVersionRef = useRef<number>(0);

  // Bảng dữ liệu cho phép sửa trực tiếp trước khi lưu (Scan-to-Excel + Mataresit)
  const [editPlate, setEditPlate] = useState('');
  const [editFuelType, setEditFuelType] = useState('DO 0,05S-II');
  const [editLiters, setEditLiters] = useState('');
  const [editUnitPrice, setEditUnitPrice] = useState('');
  const [editRawAmount, setEditRawAmount] = useState('');
  const [wasManuallyEdited, setWasManuallyEdited] = useState(false);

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
  const knownPlates = useMemo(() => vehicles.map((v) => v.plateNumber), [vehicles]);

  const matchedVehicle = useMemo(() => {
    const norm = normalizePlate(editPlate);
    if (!norm) return null;
    return vehicles.find((v) => normalizePlate(v.plateNumber) === norm) || null;
  }, [editPlate, vehicles]);

  // Tính toán đối chiếu thời gian thực ngay khi CV quét xong hoặc người dùng chỉnh sửa bảng
  const liveMath = useMemo(() => {
    const liters = Number(editLiters);
    const unitPrice = Math.round(Number(editUnitPrice));
    const rawAmt = Number(editRawAmount);
    const validInputs = Number.isFinite(liters) && liters > 0 && Number.isFinite(unitPrice) && unitPrice >= 5000;
    const expectedVnd = validInputs ? Math.round(liters * unitPrice) : 0;

    let finalVnd = Number.isFinite(rawAmt) && rawAmt > 0 ? Math.round(rawAmt) : expectedVnd;
    let scaledThousand = false;
    if (
      validInputs &&
      Number.isFinite(rawAmt) &&
      rawAmt > 0 &&
      rawAmt < 100000 &&
      Math.abs(rawAmt * 1000 - expectedVnd) <= 5000
    ) {
      finalVnd = Math.round(rawAmt * 1000);
      scaledThousand = true;
    }

    const diff = validInputs ? Math.abs(finalVnd - expectedVnd) : 0;
    const isMatched = validInputs && diff <= 5000;
    return { liters, unitPrice, rawAmt, validInputs, expectedVnd, finalVnd, scaledThousand, diff, isMatched };
  }, [editLiters, editUnitPrice, editRawAmount]);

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

  const runBuiltInCvScan = useCallback(
    async (pSrc: string | Blob, mSrc: string | Blob) => {
      setScanningCv(true);
      setErrorMsg('');
      setLastResult(null);
      setWasManuallyEdited(false);
      try {
        const result = await analyzeFuelPhotosInBrowser({
          plateImage: pSrc,
          pumpImage: mSrc,
          knownPlates,
          onProgress: (p) => setCvProgress(p),
        });
        setCvResult(result);
        setEditPlate(result.plateNumber || '');
        setEditFuelType(result.fuelType || 'DO 0,05S-II');
        setEditLiters(result.liters > 0 ? String(result.liters) : '');
        setEditUnitPrice(result.unitPrice > 0 ? String(result.unitPrice) : '');
        setEditRawAmount(result.pumpDisplayAmount > 0 ? String(result.pumpDisplayAmount) : '');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi chạy AI Computer Vision trên trình duyệt.');
      } finally {
        setScanningCv(false);
      }
    },
    [knownPlates]
  );

  // Tự động chạy AI Computer Vision ngay khi có đủ 2 ảnh mới
  useEffect(() => {
    if (plateRaw && pumpRaw && pairVersion > 0 && lastScannedVersionRef.current !== pairVersion) {
      lastScannedVersionRef.current = pairVersion;
      runBuiltInCvScan(plateRaw, pumpRaw);
    }
  }, [plateRaw, pumpRaw, pairVersion, runBuiltInCvScan]);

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
        'Không mở được camera trên thiết bị này. Bạn có thể kéo thả ảnh hoặc bấm "Tải ảnh" ngay bên dưới.'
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
      const video = videoRef.current;
      // Chụp 1 bản gốc sạch cho CV đọc nét nhất
      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = video.videoWidth || 800;
      rawCanvas.height = video.videoHeight || 600;
      rawCanvas.getContext('2d')?.drawImage(video, 0, 0, rawCanvas.width, rawCanvas.height);
      const rawDataUrl = rawCanvas.toDataURL('image/jpeg', 0.88);

      const label = cameraStep === 'plate' ? 'Biển số xe' : 'Đồng hồ trụ bơm';
      const stamped = await stampImageWithTimemark(video, buildStampMeta(label));

      if (cameraStep === 'plate') {
        setPlateRaw(rawDataUrl);
        setPlatePhoto(stamped);
      } else {
        setPumpRaw(rawDataUrl);
        setPumpPhoto(stamped);
      }
      setPairVersion((v) => v + 1);
      stopCameraStream();
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Chụp ảnh thất bại.');
    }
  }

  async function handleFileSelect(step: CaptureStep, file: File | null) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Vui lòng chọn tệp hình ảnh (JPG, PNG, WEBP).');
      return;
    }
    setErrorMsg('');
    try {
      const label = step === 'plate' ? 'Biển số xe' : 'Đồng hồ trụ bơm';
      const stamped = await stampImageWithTimemark(file, buildStampMeta(label));
      if (step === 'plate') {
        setPlateRaw(file);
        setPlatePhoto(stamped);
      } else {
        setPumpRaw(file);
        setPumpPhoto(stamped);
      }
      setPairVersion((v) => v + 1);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không đọc được tệp ảnh.');
    }
  }

  function handleDrop(step: CaptureStep, e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(null);
    const file = e.dataTransfer.files?.[0] || null;
    handleFileSelect(step, file);
  }

  function loadDemoEvidencePhotos() {
    setErrorMsg('');
    const meta1 = buildStampMeta('Biển số xe');
    const meta2 = buildStampMeta('Đồng hồ trụ bơm');
    const samplePlate = createSampleEvidenceCanvas('plate', meta1);
    const samplePump = createSampleEvidenceCanvas('pump', meta2);
    setPlateRaw(samplePlate);
    setPumpRaw(samplePump);
    setPlatePhoto(samplePlate);
    setPumpPhoto(samplePump);
    setPairVersion((v) => v + 1);
  }

  async function handleSaveFuelLog() {
    setErrorMsg('');
    setLastResult(null);

    const signedIn = await ensureSignedIn();
    if (!signedIn) return;

    if (!stationId) {
      setErrorMsg('Chưa có cây xăng nào. Hãy tạo cây xăng hoặc bấm "Khởi tạo dữ liệu mẫu" ở tab Tổng quan.');
      return;
    }
    if (!platePhoto || !pumpPhoto) {
      setErrorMsg('Vui lòng chụp hoặc tải đủ 2 ảnh: Biển số xe và Đồng hồ trụ bơm.');
      return;
    }
    if (!editPlate.trim()) {
      setErrorMsg('Vui lòng kiểm tra hoặc nhập Biển số xe trước khi lưu.');
      return;
    }
    if (!liveMath.validInputs) {
      setErrorMsg('Vui lòng kiểm tra Số lít (> 0) và Đơn giá (5.000 - 100.000 ₫/L) trước khi lưu.');
      return;
    }

    setSubmitting(true);
    try {
      const noteParts: string[] = [];
      if (cvResult) {
        noteParts.push(`${cvResult.engineUsed} (${cvResult.overallConfidence}%)`);
      }
      if (wasManuallyEdited) {
        noteParts.push('Đã rà soát trực tiếp trên bảng trước khi lưu');
      }

      const res = await apiFetch<{
        ok: boolean;
        log: FuelLog;
        stationBalanceAfter: number;
        vehicleMatched: boolean;
      }>('/api/scan-fuel', {
        method: 'POST',
        body: {
          stationId,
          driverName,
          platePhotoDataUrl: platePhoto,
          pumpPhotoDataUrl: pumpPhoto,
          timemarkText: timemarkText || new Date().toLocaleString('vi-VN'),
          gpsLat: gps.lat,
          gpsLng: gps.lng,
          mode: wasManuallyEdited ? 'manual_verified' : 'builtin_cv_ocr',
          extractedData: {
            plateNumber: editPlate.trim().toUpperCase(),
            fuelType: editFuelType.trim() || 'DO 0,05S-II',
            liters: Number(editLiters),
            unitPrice: Math.round(Number(editUnitPrice)),
            pumpDisplayAmount: Number(editRawAmount) || liveMath.finalVnd,
            confidenceNote: noteParts.join(' • '),
          },
        },
      });

      setLastResult({
        log: res.log,
        balanceAfter: res.stationBalanceAfter,
        vehicleMatched: res.vehicleMatched,
      });
      onScanSuccess(res.log, res.stationBalanceAfter);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi lưu phiếu đổ dầu.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Tiêu đề & Nút nạp ảnh mẫu */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900">AI Computer Vision Quét Ảnh Đổ Dầu</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
              <Cpu className="h-3.5 w-3.5" />
              CV &amp; OCR Tích Hợp Sẵn • Không cần API Key
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            Kéo thả hoặc chụp 2 ảnh — hệ thống tự tách khung biển số, giải mã LED 7 đoạn trụ bơm, đối chiếu toán học và xuất Excel ngay trên web.
          </p>
        </div>
        <button
          type="button"
          onClick={loadDemoEvidencePhotos}
          disabled={scanningCv}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800 shadow-sm hover:bg-emerald-100 disabled:opacity-60"
        >
          <Sparkles className="h-4 w-4 text-emerald-600" />
          Thử bộ ảnh mẫu Petrolimex (68A-349.45)
        </button>
      </div>

      {stations.length === 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <p className="font-semibold">Chưa có cây xăng nào để trừ tiền quỹ</p>
                <p className="mt-0.5 text-amber-800">
                  Bạn vẫn có thể quét thử AI Computer Vision ngay bên dưới, hoặc thêm cây xăng trước khi bấm Lưu phiếu &amp; Trừ quỹ.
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

      {/* 2 Ô Kéo-Thả & Chụp Camera trực tiếp */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Ảnh 1: Biển số xe */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver('plate');
          }}
          onDragLeave={() => setDragOver((prev) => (prev === 'plate' ? null : prev))}
          onDrop={(e) => handleDrop('plate', e)}
          className={`rounded-xl border-2 bg-white p-5 shadow-sm transition ${
            dragOver === 'plate' ? 'border-emerald-500 bg-emerald-50/40' : 'border-slate-200'
          }`}
        >
          <div className="mb-3 flex items-center justify-between">
            <div>
              <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                Ảnh 1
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
                <div className="pointer-events-none relative h-28 w-56">
                  <span className="absolute left-0 top-0 h-6 w-6 border-l-4 border-t-4 border-emerald-400" />
                  <span className="absolute right-0 top-0 h-6 w-6 border-r-4 border-t-4 border-emerald-400" />
                  <span className="absolute bottom-0 left-0 h-6 w-6 border-b-4 border-l-4 border-emerald-400" />
                  <span className="absolute bottom-0 right-0 h-6 w-6 border-b-4 border-r-4 border-emerald-400" />
                  <div className="flex h-full items-center justify-center">
                    <span className="rounded bg-emerald-500/20 px-3 py-1 font-mono text-xs font-bold text-emerald-300">
                      68A-349.45 • 29C-888.88
                    </span>
                  </div>
                </div>
                <p className="mt-3 text-xs text-slate-300">Kéo thả ảnh biển số vào đây hoặc bấm Mở Camera / Tải ảnh</p>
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
                className="hidden"
                onChange={(e) => {
                  handleFileSelect('plate', e.target.files?.[0] || null);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>

        {/* Ảnh 2: Đồng hồ trụ bơm */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver('pump');
          }}
          onDragLeave={() => setDragOver((prev) => (prev === 'pump' ? null : prev))}
          onDrop={(e) => handleDrop('pump', e)}
          className={`rounded-xl border-2 bg-white p-5 shadow-sm transition ${
            dragOver === 'pump' ? 'border-emerald-500 bg-emerald-50/40' : 'border-slate-200'
          }`}
        >
          <div className="mb-3 flex items-center justify-between">
            <div>
              <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                Ảnh 2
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
                <div className="pointer-events-none relative h-32 w-52">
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
                <p className="mt-3 text-xs text-slate-300">Kéo thả ảnh màn hình LED trụ bơm (xanh/đỏ/LCD) vào đây</p>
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
                className="hidden"
                onChange={(e) => {
                  handleFileSelect('pump', e.target.files?.[0] || null);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>
      </div>

      {/* Thanh tiến trình AI Computer Vision (chạy trực tiếp trên trình duyệt) */}
      {scanningCv && cvProgress && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2 text-sm font-bold text-emerald-950">
            <span className="inline-flex items-center gap-2">
              <RefreshCw className="h-4 w-4 animate-spin text-emerald-600" />
              {cvProgress.message}
            </span>
            <span className="font-mono text-emerald-700">{cvProgress.percent}%</span>
          </div>
          <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-emerald-200">
            <div
              className="h-full rounded-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${cvProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Bảng Kết Quả Trích Xuất Cho Phép Sửa Trực Tiếp (Scan-to-Excel + Sparrow + Mataresit) */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-emerald-600" />
              <h3 className="text-base font-bold text-slate-900">
                Bảng Dữ Liệu Trích Xuất AI (Kiểm tra &amp; Sửa Trực Tiếp Trước Khi Lưu)
              </h3>
              {cvResult && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                    cvResult.overallConfidence >= 75
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  Độ tin cậy CV: {cvResult.overallConfidence}% • {(cvResult.processingMs / 1000).toFixed(1)}s
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              {cvResult
                ? `${cvResult.engineUsed} — ${cvResult.validationNote}`
                : 'Tải lên đủ 2 ảnh để AI Computer Vision tự động điền bảng bên dưới, hoặc nhập nhanh trực tiếp.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {plateRaw && pumpRaw && (
              <button
                type="button"
                disabled={scanningCv}
                onClick={() => runBuiltInCvScan(plateRaw, pumpRaw)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <ScanLine className="h-3.5 w-3.5 text-emerald-600" />
                Quét lại AI CV
              </button>
            )}
            {cvResult && (
              <button
                type="button"
                onClick={() => setShowInspector((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                  showInspector
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Eye className="h-3.5 w-3.5" />
                {showInspector ? 'Ẩn Thị giác CV & JSON' : 'Xem Thị giác CV & JSON'}
              </button>
            )}
          </div>
        </div>

        {/* Lưới 5 ô chỉnh sửa trực tiếp (Scan-to-Excel Editable Grid) */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Biển số xe</label>
              {editPlate.trim() && (
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    matchedVehicle ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {matchedVehicle ? 'Khớp đội xe' : 'Xe mới'}
                </span>
              )}
            </div>
            <input
              type="text"
              value={editPlate}
              onChange={(e) => {
                setEditPlate(e.target.value.toUpperCase());
                setWasManuallyEdited(true);
              }}
              placeholder="VD: 68A-349.45"
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm font-bold uppercase text-slate-900 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Loại nhiên liệu</label>
            <select
              value={FUEL_TYPE_OPTIONS.includes(editFuelType) ? editFuelType : 'DO 0,05S-II'}
              onChange={(e) => {
                setEditFuelType(e.target.value);
                setWasManuallyEdited(true);
              }}
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm font-semibold text-slate-900 focus:border-emerald-500 focus:outline-none"
            >
              {FUEL_TYPE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Số lít (L)</label>
            <input
              type="number"
              step="0.001"
              value={editLiters}
              onChange={(e) => {
                setEditLiters(e.target.value);
                setWasManuallyEdited(true);
              }}
              placeholder="VD: 56.592"
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Đơn giá (₫/L)</label>
            <input
              type="number"
              step="10"
              value={editUnitPrice}
              onChange={(e) => {
                setEditUnitPrice(e.target.value);
                setWasManuallyEdited(true);
              }}
              placeholder="VD: 22620"
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Hiển thị LED Thành tiền</label>
            <input
              type="number"
              step="0.01"
              value={editRawAmount}
              onChange={(e) => {
                setEditRawAmount(e.target.value);
                setWasManuallyEdited(true);
              }}
              placeholder="VD: 1280.11"
              className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-sm font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Thanh tổng hợp đối chiếu công thức (Real-time Math Audit Bar) */}
        <div
          className={`mt-4 flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
            liveMath.validInputs
              ? liveMath.isMatched
                ? 'border-emerald-200 bg-emerald-50/70'
                : 'border-amber-200 bg-amber-50/80'
              : 'border-slate-200 bg-slate-50'
          }`}
        >
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <div>
              <p className="text-xs text-slate-500">Số lít × Đơn giá</p>
              <p className="font-mono font-bold text-slate-900">
                {liveMath.validInputs
                  ? `${liveMath.liters}L × ${liveMath.unitPrice.toLocaleString('vi-VN')} = ${formatVnd(liveMath.expectedVnd)}`
                  : 'Chưa có số liệu'}
              </p>
            </div>
            <div className="hidden h-8 w-px bg-slate-300 sm:block" />
            <div>
              <p className="text-xs text-slate-500">
                Thành tiền trừ quỹ {liveMath.scaledThousand ? '(đã quy đổi ×1.000)' : ''}
              </p>
              <p className="font-mono text-base font-extrabold text-emerald-700">
                {liveMath.validInputs ? formatVnd(liveMath.finalVnd) : '0 ₫'}
              </p>
            </div>
            {selectedStation && liveMath.validInputs && (
              <>
                <div className="hidden h-8 w-px bg-slate-300 sm:block" />
                <div>
                  <p className="text-xs text-slate-500">Số dư dự kiến tại {selectedStation.name}</p>
                  <p
                    className={`font-mono font-bold ${
                      selectedStation.currentBalance - liveMath.finalVnd < selectedStation.lowBalanceAlert
                        ? 'text-amber-700'
                        : 'text-slate-800'
                    }`}
                  >
                    {formatVnd(selectedStation.currentBalance - liveMath.finalVnd)}
                  </p>
                </div>
              </>
            )}
          </div>

          {liveMath.validInputs && (
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                liveMath.isMatched ? 'bg-emerald-200 text-emerald-900' : 'bg-amber-200 text-amber-950'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
              {liveMath.isMatched
                ? `Khớp toán học (lệch ${liveMath.diff.toLocaleString('vi-VN')} ₫)`
                : `Lệch ${liveMath.diff.toLocaleString('vi-VN')} ₫ — Cần kiểm tra`}
            </span>
          )}
        </div>

        {/* Sparrow-style CV Vision & Structured JSON Inspector */}
        {showInspector && cvResult && (
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-slate-950 text-slate-100">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setInspectorTab('vision')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    inspectorTab === 'vision' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  Phân tích Thị giác CV (ROI &amp; Lõi LED)
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab('json')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    inspectorTab === 'json' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  JSON Chuẩn hóa (Schema Validation)
                </button>
              </div>
              <span className="hidden font-mono text-[11px] text-slate-400 sm:inline">
                {cvResult.engineUsed}
              </span>
            </div>

            {inspectorTab === 'vision' ? (
              <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
                <div className="space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    1. Vùng biển số CV đã định vị (Raw OCR: {cvResult.rawPlateOcr || '—'})
                  </p>
                  <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
                    <img src={cvResult.plateDebugDataUrl} alt="Phân tích CV biển số" className="max-h-64 w-full object-contain" />
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                    2. Khung 3 dòng LED &amp; Mặt nạ lõi 7 đoạn
                  </p>
                  <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900">
                    <img src={cvResult.pumpDebugDataUrl} alt="Phân tích CV trụ bơm" className="max-h-64 w-full object-contain" />
                  </div>
                  {cvResult.ledRowsDetected.length > 0 && (
                    <div className="grid grid-cols-3 gap-2 pt-1 font-mono text-[11px]">
                      {cvResult.ledRowsDetected.map((r) => (
                        <div key={r.label} className="rounded bg-slate-900 px-2 py-1.5 border border-slate-800">
                          <p className="text-slate-400">{r.label}</p>
                          <p className="text-emerald-300 font-bold">7-seg: {r.sevenSeg}</p>
                          <p className="text-sky-300">OCR: {r.ocrText}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-4">
                <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3.5 font-mono text-xs leading-relaxed text-emerald-300">
                  {JSON.stringify(cvResult.structuredJson, null, 2)}
                </pre>
                {cvResult.rawLabelText && (
                  <p className="mt-2 font-mono text-[11px] text-slate-400">
                    Nhãn nhiên liệu đọc thô: {cvResult.rawLabelText.replace(/\s+/g, ' ')}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {errorMsg}
          </div>
        )}

        {/* Thanh hành động lưu phiếu & xuất Excel */}
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">
            Mọi bước xử lý hình ảnh CV &amp; OCR chạy hoàn toàn tự động ngay trên website. Sau khi kiểm tra bảng trên, bấm nút bên phải để lưu chứng từ &amp; trừ quỹ.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            {logs.length > 0 && (
              <button
                type="button"
                onClick={() => exportFuelReportToExcel(logs, stations)}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-4 w-4 text-emerald-600" />
                Xuất Excel ({logs.length})
              </button>
            )}
            <button
              type="button"
              disabled={submitting || scanningCv}
              onClick={handleSaveFuelLog}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-3 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  Đang lưu chứng từ &amp; trừ quỹ...
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  Xác Nhận Lưu Phiếu &amp; Trừ Quỹ
                </>
              )}
            </button>
          </div>
        </div>

        {/* Kết quả sau khi lưu thành công */}
        {lastResult && (
          <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-emerald-900">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                Đã lưu phiếu đổ dầu &amp; cập nhật sổ quỹ cây xăng!
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-3 py-0.5 text-xs font-bold ${
                    lastResult.log.status === 'verified'
                      ? 'bg-emerald-200 text-emerald-900'
                      : 'bg-amber-200 text-amber-900'
                  }`}
                >
                  {lastResult.log.status === 'verified' ? 'Đối chiếu khớp 100%' : 'Cần kế toán kiểm tra'}
                </span>
                <button
                  type="button"
                  onClick={() => exportFuelReportToExcel([lastResult.log, ...logs.filter((l) => l.id !== lastResult.log.id)], stations)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  Xuất Excel ngay
                </button>
              </div>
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
                <strong>Kiểm toán tự động:</strong> {lastResult.log.validationNote}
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
                className="rounded-lg bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-300 hover:bg-slate-700"
              >
                Đóng
              </button>
            </div>

            <div className="relative aspect-[4/3] w-full bg-black">
              {cameraError ? (
                <div className="flex h-full items-center justify-center p-6 text-center text-sm text-amber-300">
                  {cameraError}
                </div>
              ) : (
                <>
                  <video ref={videoRef} playsInline autoPlay muted className="h-full w-full object-cover" />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="relative h-44 w-72">
                      <span className="absolute left-0 top-0 h-7 w-7 border-l-4 border-t-4 border-emerald-400" />
                      <span className="absolute right-0 top-0 h-7 w-7 border-r-4 border-t-4 border-emerald-400" />
                      <span className="absolute bottom-0 left-0 h-7 w-7 border-b-4 border-l-4 border-emerald-400" />
                      <span className="absolute bottom-0 right-0 h-7 w-7 border-b-4 border-r-4 border-emerald-400" />
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center justify-between bg-slate-900 px-4 py-4">
              <span className="text-xs text-slate-400">GPS: {gps.label}</span>
              <button
                type="button"
                disabled={Boolean(cameraError)}
                onClick={captureFromVideo}
                className="inline-flex items-center gap-2 rounded-full bg-emerald-500 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                <Camera className="h-4 w-4" />
                Chụp &amp; Đóng Timemark
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

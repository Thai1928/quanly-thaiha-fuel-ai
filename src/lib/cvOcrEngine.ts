import { createWorker, PSM, Worker } from 'tesseract.js';
import { normalizePlate } from './types';

export interface CvProgress {
  step: 'init_ocr' | 'plate_roi' | 'plate_ocr' | 'pump_led' | 'pump_label' | 'math_validate' | 'done';
  percent: number;
  message: string;
}

export interface LedRowDebug {
  label: string;
  sevenSeg: string;
  ocrText: string;
}

export interface CvExtractionResult {
  plateNumber: string;
  rawPlateOcr: string;
  plateConfidence: number;
  plateMatchedFleet: boolean;
  fuelType: string;
  pumpDisplayAmount: number;
  liters: number;
  unitPrice: number;
  calculatedVnd: number;
  expectedVnd: number;
  mathValid: boolean;
  validationNote: string;
  overallConfidence: number;
  engineUsed: string;
  processingMs: number;
  plateDebugDataUrl: string;
  pumpDebugDataUrl: string;
  ledRowsDetected: LedRowDebug[];
  rawLabelText: string;
  structuredJson: Record<string, unknown>;
}

interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

interface RankedDigit {
  digit: string;
  score: number;
}

interface RowToken {
  type: 'digit' | 'dot';
  x0: number;
  x1: number;
  dy0?: number;
  dy1?: number;
  ranked?: RankedDigit[];
}

interface DecodedLedRow {
  row: { x0: number; x1: number; y0: number; y1: number; mass: number };
  rw: number;
  rh: number;
  core: Uint8Array;
  sevenSegText: string;
  ocrText: string;
  tokens: RowToken[];
}

// ============================================================
// Singleton Tesseract WebAssembly Worker (chạy 100% trên trình duyệt)
// ============================================================
let sharedWorkerPromise: Promise<Worker> | null = null;

async function getOcrWorker(): Promise<Worker> {
  if (!sharedWorkerPromise) {
    sharedWorkerPromise = createWorker('eng').catch((err) => {
      sharedWorkerPromise = null;
      throw err;
    });
  }
  return sharedWorkerPromise;
}

// ============================================================
// Tiện ích Canvas & Xử lý ảnh thuần TypeScript (Không cần OpenCV nặng)
// ============================================================
async function loadSourceToRgba(source: string | Blob, maxDim = 960): Promise<{ img: RgbaImage; canvas: HTMLCanvasElement }> {
  const url = source instanceof Blob ? URL.createObjectURL(source) : source;
  try {
    const el = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Không thể giải mã tệp ảnh để phân tích CV.'));
      image.src = url;
    });
    const natW = el.naturalWidth || 640;
    const natH = el.naturalHeight || 480;
    const scale = Math.max(natW, natH) > maxDim ? maxDim / Math.max(natW, natH) : 1;
    const width = Math.max(160, Math.round(natW * scale));
    const height = Math.max(120, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Trình duyệt không hỗ trợ Canvas 2D.');
    ctx.drawImage(el, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return {
      img: { data: imageData.data, width, height },
      canvas,
    };
  } finally {
    if (source instanceof Blob) {
      URL.revokeObjectURL(url);
    }
  }
}

function rgbaToDataUrl(rgba: Uint8ClampedArray, width: number, height: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(rgba);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

function otsuThreshold(gray: Uint8Array): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let bestT = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > maxVar) {
      maxVar = v;
      bestT = t;
    }
  }
  return bestT;
}

function upscaleRgbCrop(img: RgbaImage, x0: number, y0: number, x1: number, y1: number, scale: number, pad = 28) {
  const cx0 = Math.max(0, Math.floor(x0));
  const cy0 = Math.max(0, Math.floor(y0));
  const cx1 = Math.min(img.width, Math.ceil(x1));
  const cy1 = Math.min(img.height, Math.ceil(y1));
  const bw = Math.max(1, cx1 - cx0);
  const bh = Math.max(1, cy1 - cy0);
  const nw = Math.max(1, Math.round(bw * scale));
  const nh = Math.max(1, Math.round(bh * scale));
  const fw = nw + pad * 2;
  const fh = nh + pad * 2;
  const rgba = new Uint8ClampedArray(fw * fh * 4);
  rgba.fill(255);

  for (let y = 0; y < nh; y++) {
    const gy = bh > 1 ? (y / nh) * (bh - 1) : 0;
    const py0 = Math.floor(gy);
    const py1 = Math.min(bh - 1, py0 + 1);
    const fy = gy - py0;
    for (let x = 0; x < nw; x++) {
      const gx = bw > 1 ? (x / nw) * (bw - 1) : 0;
      const px0 = Math.floor(gx);
      const px1 = Math.min(bw - 1, px0 + 1);
      const fx = gx - px0;
      const di = ((y + pad) * fw + (x + pad)) * 4;
      for (let c = 0; c < 3; c++) {
        const v00 = img.data[((cy0 + py0) * img.width + (cx0 + px0)) * 4 + c];
        const v10 = img.data[((cy0 + py0) * img.width + (cx0 + px1)) * 4 + c];
        const v01 = img.data[((cy0 + py1) * img.width + (cx0 + px0)) * 4 + c];
        const v11 = img.data[((cy0 + py1) * img.width + (cx0 + px1)) * 4 + c];
        rgba[di + c] = Math.round((v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy);
      }
      rgba[di + 3] = 255;
    }
  }
  return { rgba, width: fw, height: fh };
}

function upscaleBinaryCoreForOcr(core: Uint8Array, rw: number, rh: number, scale = 4, pad = 24) {
  // Đóng nhẹ 1px để chữ nét liền mạch hơn cho Tesseract, vẽ chữ đen nền trắng
  const nw = Math.max(1, Math.round(rw * scale));
  const nh = Math.max(1, Math.round(rh * scale));
  const fw = nw + pad * 2;
  const fh = nh + pad * 2;
  const rgba = new Uint8ClampedArray(fw * fh * 4);
  rgba.fill(255);

  for (let y = 0; y < nh; y++) {
    const sy = Math.min(rh - 1, Math.floor(y / scale));
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(rw - 1, Math.floor(x / scale));
      const lit = core[sy * rw + sx];
      const v = lit ? 0 : 255;
      const di = ((y + pad) * fw + (x + pad)) * 4;
      rgba[di] = v;
      rgba[di + 1] = v;
      rgba[di + 2] = v;
      rgba[di + 3] = 255;
    }
  }
  return { rgba, width: fw, height: fh };
}

// Phát hiện thanh Timemark nền tối ở cạnh dưới (nếu ảnh đã đóng dấu sẵn)
function detectSearchHeight(img: RgbaImage): number {
  const { data, width: w, height: h } = img;
  const yCheck = Math.floor(h * 0.9);
  let darkBand = 0;
  for (let x = 10; x < w; x += 4) {
    const i = (yCheck * w + x) * 4;
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum < 55) darkBand++;
  }
  const hasLeftGreenStripe = data[(yCheck * w + 2) * 4 + 1] > data[(yCheck * w + 2) * 4] + 40;
  if (hasLeftGreenStripe && darkBand > (w / 4) * 0.65) {
    return Math.floor(h * 0.84);
  }
  return Math.floor(h * 0.96);
}

// ============================================================
// PHẦN 1: BỘ ĐỊNH VỊ & GIẢI MÃ BIỂN SỐ XE VIỆT NAM
// ============================================================
function parseVietnamesePlate(rawText: string): { plate: string; score: number; fixes: number } | null {
  const compact = String(rawText || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compact.length < 7) return null;

  const toDigit: Record<string, string> = {
    O: '0', Q: '0', D: '0',
    I: '1', L: '1', T: '1',
    Z: '2', S: '5', B: '8', G: '6', A: '4',
  };
  const toLetter: Record<string, string> = {
    '0': 'D', '1': 'I', '2': 'Z', '4': 'A', '5': 'S', '6': 'G', '8': 'B',
  };

  let best: { plate: string; score: number; fixes: number } | null = null;

  for (const len of [8, 9, 7]) {
    for (let start = 0; start <= compact.length - len; start++) {
      const chars = compact.slice(start, start + len).split('');
      let fixes = 0;

      for (const idx of [0, 1]) {
        if (!/[0-9]/.test(chars[idx])) {
          if (toDigit[chars[idx]]) {
            chars[idx] = toDigit[chars[idx]];
            fixes++;
          } else {
            fixes += 10;
          }
        }
      }
      const prov = Number(chars[0] + chars[1]);
      if (prov < 11 || prov > 99) continue;

      if (!/[ABCDEFGHKLMNPSTUVXYZ]/.test(chars[2])) {
        if (toLetter[chars[2]]) {
          chars[2] = toLetter[chars[2]];
          fixes++;
        } else {
          fixes += 10;
        }
      }

      const digitStart = len === 9 ? 4 : 3;
      for (let idx = digitStart; idx < len; idx++) {
        if (!/[0-9]/.test(chars[idx])) {
          if (toDigit[chars[idx]]) {
            chars[idx] = toDigit[chars[idx]];
            fixes++;
          } else {
            fixes += 10;
          }
        }
      }

      if (fixes > 2) continue;

      const prefix = chars.slice(0, digitStart).join('');
      const numPart = chars.slice(digitStart).join('');
      const formatted =
        numPart.length === 5 ? `${prefix}-${numPart.slice(0, 3)}.${numPart.slice(3)}` : `${prefix}-${numPart}`;
      const score = (len === 8 ? 10 : 6) - fixes * 3;
      if (!best || score > best.score) {
        best = { plate: formatted, score, fixes };
      }
    }
  }
  return best;
}

function matchFleetPlate(detectedPlate: string, knownPlates: string[]): { matched: string; exact: boolean } | null {
  const normDet = normalizePlate(detectedPlate);
  if (!normDet || knownPlates.length === 0) return null;

  // Khớp chính xác 100%
  for (const kp of knownPlates) {
    if (normalizePlate(kp) === normDet) {
      return { matched: kp, exact: true };
    }
  }

  // Khớp gần đúng dựa trên các cặp ký tự dễ nhầm về thị giác (5↔6, 3↔9, 8↔B, 0↔D...)
  const confusable = new Set(['56', '65', '39', '93', '38', '83', '68', '86', '08', '80', '17', '71', '27', '72']);
  let bestMatch: { plate: string; cost: number } | null = null;

  for (const kp of knownPlates) {
    const normKp = normalizePlate(kp);
    if (normKp.length !== normDet.length) continue;
    let cost = 0;
    for (let i = 0; i < normKp.length; i++) {
      if (normKp[i] === normDet[i]) continue;
      if (confusable.has(normKp[i] + normDet[i])) cost += 0.65;
      else cost += 1.25;
    }
    if (cost <= 1.6 && (!bestMatch || cost < bestMatch.cost)) {
      bestMatch = { plate: kp, cost };
    }
  }
  return bestMatch ? { matched: bestMatch.plate, exact: false } : null;
}

interface PlateCandidate {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  bw: number;
  bh: number;
  aspect: number;
  angleRad: number;
  score: number;
}

function findPlateCandidates(img: RgbaImage): PlateCandidate[] {
  const { data, width: w, height: h } = img;
  const searchH = detectSearchHeight(img);
  const mask = new Uint8Array(w * searchH);

  // Phát hiện biển trắng (xe cá nhân/công ty) & biển vàng (xe vận tải kinh doanh)
  for (let y = 0; y < searchH; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const isWhite = lum > 140 && sat < 0.25;
      const isYellow = r > 155 && g > 125 && b < 115 && r - b > 45;
      if (isWhite || isYellow) mask[y * w + x] = 1;
    }
  }

  // Đóng khoảng đen nhỏ giữa các ký tự theo chiều ngang (không lan ra đèn xe bên cạnh)
  const closeR = Math.max(3, Math.min(10, Math.round(w * 0.015)));
  const closed = new Uint8Array(w * searchH);
  for (let y = 0; y < searchH; y++) {
    let lastWhite = -999;
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) {
        if (x - lastWhite <= closeR * 2) {
          for (let fx = Math.max(0, lastWhite); fx <= x; fx++) closed[y * w + fx] = 1;
        }
        closed[y * w + x] = 1;
        lastWhite = x;
      }
    }
  }

  const visited = new Uint8Array(w * searchH);
  const queue = new Int32Array(w * searchH);
  const candidates: PlateCandidate[] = [];

  for (let y = 0; y < searchH; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (!closed[idx] || visited[idx]) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = idx;
      visited[idx] = 1;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      let sumX = 0;
      let sumY = 0;
      let sumXX = 0;
      let sumXY = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % w;
        const cy = (cur - cx) / w;
        area++;
        sumX += cx;
        sumY += cy;
        sumXX += cx * cx;
        sumXY += cx * cy;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const nbrs = [
          cx > 0 ? cur - 1 : -1,
          cx + 1 < w ? cur + 1 : -1,
          cy > 0 ? cur - w : -1,
          cy + 1 < searchH ? cur + w : -1,
        ];
        for (const n of nbrs) {
          if (n >= 0 && closed[n] && !visited[n]) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      const aspect = bw / Math.max(1, bh);
      const fill = area / (bw * bh);
      if (bw < w * 0.08 || bw > w * 0.88) continue;
      if (bh < h * 0.04 || bh > h * 0.55) continue;
      if (aspect < 1.05 || aspect > 6.5) continue;
      if (fill < 0.45) continue;

      const meanX = sumX / area;
      const meanY = sumY / area;
      const denom = sumXX - area * meanX * meanX;
      const slope = denom > 1 ? (sumXY - area * meanX * meanY) / denom : 0;
      const angleRad = Math.max(-0.35, Math.min(0.35, Math.atan(slope)));

      const gray = new Uint8Array(bw * bh);
      for (let ry = 0; ry < bh; ry++) {
        for (let rx = 0; rx < bw; rx++) {
          const i = ((minY + ry) * w + (minX + rx)) * 4;
          gray[ry * bw + rx] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
        }
      }
      const thresh = otsuThreshold(gray);
      let darkCount = 0;
      let transitions = 0;
      let scanned = 0;
      for (let ry = Math.floor(bh * 0.2); ry < Math.ceil(bh * 0.8); ry++) {
        let prevD = gray[ry * bw] < thresh;
        for (let rx = 1; rx < bw; rx++) {
          if (!closed[(minY + ry) * w + (minX + rx)]) continue;
          const isD = gray[ry * bw + rx] < thresh;
          scanned++;
          if (isD) darkCount++;
          if (isD !== prevD) {
            transitions++;
            prevD = isD;
          }
        }
      }
      const darkRatio = darkCount / Math.max(1, scanned);
      const avgTrans = transitions / Math.max(1, Math.ceil(bh * 0.6));
      if (darkRatio < 0.06 || darkRatio > 0.65 || avgTrans < 5.5) continue;

      const centerBonus = 1 - Math.abs((minX + maxX) / 2 / w - 0.5);
      const score = Math.min(26, avgTrans) * 2.5 + fill * 18 + centerBonus * 10;
      candidates.push({ x0: minX, y0: minY, x1: maxX, y1: maxY, bw, bh, aspect, angleRad, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, 3);
}

function renderPlateDebugOverlay(sourceCanvas: HTMLCanvasElement, bestBox: PlateCandidate | null, plateLabel: string): string {
  const out = document.createElement('canvas');
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(sourceCanvas, 0, 0);

  if (bestBox) {
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = Math.max(3, Math.round(out.width * 0.006));
    ctx.strokeRect(bestBox.x0 - 4, bestBox.y0 - 4, bestBox.bw + 8, bestBox.bh + 8);

    // Nhãn kết quả phía trên khung biển số
    const tag = plateLabel ? `ROI Biển số: ${plateLabel}` : 'ROI Biển số (CV)';
    ctx.font = `700 ${Math.max(13, Math.round(out.width * 0.024))}px JetBrains Mono, monospace`;
    const tw = ctx.measureText(tag).width + 14;
    const th = Math.max(22, Math.round(out.width * 0.036));
    const ty = Math.max(4, bestBox.y0 - th - 6);
    ctx.fillStyle = '#059669';
    ctx.fillRect(Math.max(4, bestBox.x0 - 4), ty, tw, th);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(tag, Math.max(10, bestBox.x0 + 3), ty + th - 6);
  }
  return out.toDataURL('image/jpeg', 0.8);
}

async function analyzePlateImage(
  worker: Worker,
  plateSource: string | Blob,
  knownPlates: string[]
): Promise<{
  plateNumber: string;
  rawPlateOcr: string;
  confidence: number;
  matchedFleet: boolean;
  debugDataUrl: string;
}> {
  const { img, canvas } = await loadSourceToRgba(plateSource, 960);
  const cands = findPlateCandidates(img);

  let winner: {
    plate: string;
    raw: string;
    conf: number;
    totalScore: number;
    box: PlateCandidate | null;
  } | null = null;

  for (const c of cands) {
    const padX = Math.max(4, Math.round(c.bw * 0.08));
    const padY = Math.max(3, Math.round(c.bh * 0.14));
    const scale = Math.max(2, Math.min(4, Math.round(105 / Math.max(14, c.bh))));
    const rgbUp = upscaleRgbCrop(img, c.x0 - padX, c.y0 - padY, c.x1 + 1 + padX, c.y1 + 1 + padY, scale, 28);

    // Chạy bản RGB mượt trước (giữ nguyên độ sắc nét của ký tự trên biển số)
    await worker.setParameters({
      tessedit_pageseg_mode: c.aspect >= 1.9 ? PSM.SINGLE_LINE : PSM.SINGLE_BLOCK,
      tessedit_char_whitelist: '0123456789ABCDEFGHKLMNPSTUVXYZ-.',
    });
    const resRgb = await worker.recognize(rgbaToDataUrl(rgbUp.rgba, rgbUp.width, rgbUp.height));
    const rawRgb = resRgb.data.text.trim();
    const parsedRgb = parseVietnamesePlate(rawRgb);

    if (parsedRgb) {
      const totalScore = parsedRgb.score * 12 + resRgb.data.confidence;
      if (!winner || totalScore > winner.totalScore) {
        winner = { plate: parsedRgb.plate, raw: rawRgb, conf: resRgb.data.confidence, totalScore, box: c };
      }
    }

    // Nếu bản RGB chưa đạt tự tin cao, chạy thêm bản Otsu tương phản cao
    if (!parsedRgb || resRgb.data.confidence < 72) {
      const gArr = new Uint8Array(rgbUp.width * rgbUp.height);
      for (let i = 0; i < gArr.length; i++) {
        const idx = i * 4;
        gArr[i] = Math.round(0.299 * rgbUp.rgba[idx] + 0.587 * rgbUp.rgba[idx + 1] + 0.114 * rgbUp.rgba[idx + 2]);
      }
      const t = otsuThreshold(gArr);
      const binRgba = new Uint8ClampedArray(rgbUp.rgba.length);
      for (let i = 0; i < gArr.length; i++) {
        const v = gArr[i] < t ? 0 : 255;
        const idx = i * 4;
        binRgba[idx] = v;
        binRgba[idx + 1] = v;
        binRgba[idx + 2] = v;
        binRgba[idx + 3] = 255;
      }
      const resBin = await worker.recognize(rgbaToDataUrl(binRgba, rgbUp.width, rgbUp.height));
      const rawBin = resBin.data.text.trim();
      const parsedBin = parseVietnamesePlate(rawBin);
      if (parsedBin) {
        const totalScore = parsedBin.score * 12 + resBin.data.confidence;
        if (!winner || totalScore > winner.totalScore) {
          winner = { plate: parsedBin.plate, raw: rawBin, conf: resBin.data.confidence, totalScore, box: c };
        }
      }
    }
  }

  // Fallback toàn ảnh nếu người dùng chụp cận cảnh kín khung hình biển số
  if (!winner) {
    const searchH = detectSearchHeight(img);
    const fullCrop = upscaleRgbCrop(img, 0, 0, img.width, searchH, img.width < 450 ? 2 : 1, 16);
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
      tessedit_char_whitelist: '0123456789ABCDEFGHKLMNPSTUVXYZ-.',
    });
    const resFull = await worker.recognize(rgbaToDataUrl(fullCrop.rgba, fullCrop.width, fullCrop.height));
    const rawFull = resFull.data.text.trim();
    const parsedFull = parseVietnamesePlate(rawFull);
    if (parsedFull) {
      winner = {
        plate: parsedFull.plate,
        raw: rawFull,
        conf: resFull.data.confidence,
        totalScore: parsedFull.score * 10 + resFull.data.confidence,
        box: cands[0] || null,
      };
    }
  }

  let finalPlate = winner?.plate || '';
  let rawOcr = winner?.raw || '';
  let conf = winner ? Math.max(35, Math.min(99, Math.round(winner.conf > 0 ? winner.conf : 68))) : 0;
  let matchedFleet = false;

  if (finalPlate && knownPlates.length > 0) {
    const fleetHit = matchFleetPlate(finalPlate, knownPlates);
    if (fleetHit) {
      finalPlate = fleetHit.matched;
      matchedFleet = true;
      conf = Math.max(conf, fleetHit.exact ? 96 : 86);
    }
  }

  const debugDataUrl = renderPlateDebugOverlay(canvas, winner?.box || cands[0] || null, finalPlate);
  return { plateNumber: finalPlate, rawPlateOcr: rawOcr, confidence: conf, matchedFleet, debugDataUrl };
}

// ============================================================
// PHẦN 2: BỘ GIẢI MÃ ĐỒNG HỒ LED 7 ĐOẠN TRỤ BƠM + ĐỐI CHIẾU TOÁN HỌC
// ============================================================
const SEVEN_SEG_TEMPLATES = [
  { digit: '0', segs: [1, 1, 1, 1, 1, 1, 0] },
  { digit: '1', segs: [0, 1, 1, 0, 0, 0, 0] },
  { digit: '2', segs: [1, 1, 0, 1, 1, 0, 1] },
  { digit: '3', segs: [1, 1, 1, 1, 0, 0, 1] },
  { digit: '4', segs: [0, 1, 1, 0, 0, 1, 1] },
  { digit: '5', segs: [1, 0, 1, 1, 0, 1, 1] },
  { digit: '6', segs: [1, 0, 1, 1, 1, 1, 1] },
  { digit: '6', segs: [0, 0, 1, 1, 1, 1, 1] },
  { digit: '7', segs: [1, 1, 1, 0, 0, 0, 0] },
  { digit: '7', segs: [1, 1, 1, 0, 0, 1, 0] },
  { digit: '8', segs: [1, 1, 1, 1, 1, 1, 1] },
  { digit: '9', segs: [1, 1, 1, 1, 0, 1, 1] },
  { digit: '9', segs: [1, 1, 1, 0, 0, 1, 1] },
];

const SEG_WEIGHTS = [0.85, 1.0, 1.0, 0.9, 1.05, 1.0, 1.45];

function decodeSevenSegDigit(
  mask: Uint8Array,
  rowW: number,
  dx0: number,
  dx1: number,
  dy0: number,
  dy1: number,
  rowH: number
): RankedDigit[] {
  const dw = dx1 - dx0 + 1;
  const dh = dy1 - dy0 + 1;
  const aspect = dw / Math.max(1, dh);
  if (aspect < 0.36 && dh >= rowH * 0.5) {
    return [
      { digit: '1', score: 0.98 },
      { digit: '7', score: 0.3 },
    ];
  }

  function zone(rx0: number, rx1: number, ry0: number, ry1: number) {
    const xStart = Math.max(dx0, dx0 + Math.floor(rx0 * dw));
    const xEnd = Math.min(dx1, dx0 + Math.ceil(rx1 * dw) - 1);
    const yStart = Math.max(dy0, dy0 + Math.floor(ry0 * dh));
    const yEnd = Math.min(dy1, dy0 + Math.ceil(ry1 * dh) - 1);
    let lit = 0;
    let total = 0;
    for (let y = yStart; y <= yEnd; y++) {
      for (let x = xStart; x <= xEnd; x++) {
        total++;
        if (mask[y * rowW + x]) lit++;
      }
    }
    return total > 0 ? lit / total : 0;
  }

  const rawVec = [
    zone(0.18, 0.82, 0.0, 0.22), // a: top
    zone(0.65, 1.0, 0.18, 0.44), // b: top-right
    zone(0.65, 1.0, 0.56, 0.82), // c: bottom-right
    zone(0.18, 0.82, 0.78, 1.0), // d: bottom
    zone(0.0, 0.35, 0.56, 0.82), // e: bottom-left
    zone(0.0, 0.35, 0.18, 0.44), // f: top-left
    zone(0.22, 0.78, 0.4, 0.6), // g: middle
  ];
  const maxD = Math.max(0.05, ...rawVec);
  const vec = rawVec.map((v) => Math.min(1, v / (maxD * 0.45)));

  const totalW = SEG_WEIGHTS.reduce((a, b) => a + b, 0);
  const best = new Map<string, number>();
  for (const tpl of SEVEN_SEG_TEMPLATES) {
    let err = 0;
    for (let i = 0; i < 7; i++) {
      const diff = vec[i] - tpl.segs[i];
      err += SEG_WEIGHTS[i] * diff * diff;
    }
    const score = Math.max(0, 1 - Math.sqrt(err / totalW));
    if (score > (best.get(tpl.digit) ?? -1)) best.set(tpl.digit, score);
  }
  return Array.from(best.entries())
    .map(([digit, score]) => ({ digit, score }))
    .sort((a, b) => b.score - a.score);
}

function splitWideSpan(
  sp: { x0: number; x1: number },
  core: Uint8Array,
  rw: number,
  rh: number
): { x0: number; x1: number }[] {
  const dw = sp.x1 - sp.x0 + 1;
  if (dw <= rh * 0.9) return [sp];
  const sStart = sp.x0 + Math.floor(dw * 0.3);
  const sEnd = sp.x0 + Math.ceil(dw * 0.7);
  let bestX = Math.floor((sp.x0 + sp.x1) / 2);
  let minCol = 1e9;
  for (let x = sStart; x <= sEnd; x++) {
    let c = 0;
    for (let y = 0; y < rh; y++) if (core[y * rw + x]) c++;
    if (c < minCol) {
      minCol = c;
      bestX = x;
    }
  }
  const left = { x0: sp.x0, x1: Math.max(sp.x0, bestX - 1) };
  const right = { x0: Math.min(sp.x1, bestX + 1), x1: sp.x1 };
  if (left.x1 <= left.x0 || right.x1 <= right.x0) return [sp];
  return [...splitWideSpan(left, core, rw, rh), ...splitWideSpan(right, core, rw, rh)];
}

function selectBestRowStack<T extends { y0: number; y1: number; mass: number }>(rows: T[]): T[] {
  if (rows.length <= 3) return rows;
  let bestTriple = rows.slice(0, 3);
  let bestScore = -1e9;
  for (let i = 0; i <= rows.length - 3; i++) {
    const r0 = rows[i];
    const r1 = rows[i + 1];
    const r2 = rows[i + 2];
    const h0 = r0.y1 - r0.y0 + 1;
    const h1 = r1.y1 - r1.y0 + 1;
    const h2 = r2.y1 - r2.y0 + 1;
    const avgH = (h0 + h1 + h2) / 3;
    const gap1 = r1.y0 - r0.y1;
    const gap2 = r2.y0 - r1.y1;
    if (gap1 < 1 || gap2 < 1 || gap1 > avgH * 3.5 || gap2 > avgH * 3.5) continue;
    const gapSym = 1 - Math.abs(gap1 - gap2) / Math.max(5, gap1 + gap2);
    const heightSym = 1 - (Math.max(h0, h1, h2) - Math.min(h0, h1, h2)) / Math.max(5, avgH);
    const topPenalty = r0.y0 < 4 ? -30 : 0;
    const score = gapSym * 40 + heightSym * 30 + (r0.mass + r1.mass + r2.mass) * 0.01 + topPenalty;
    if (score > bestScore) {
      bestScore = score;
      bestTriple = [r0, r1, r2];
    }
  }
  return bestTriple;
}

function extractLedRows(img: RgbaImage): { modeName: string; rows: Omit<DecodedLedRow, 'ocrText'>[] } | null {
  const { data, width: w, height: h } = img;
  const searchH = detectSearchHeight(img);

  const modes = [
    {
      name: 'green',
      excess: (r: number, g: number, b: number) => Math.max(0, g - 0.55 * r - 0.45 * b),
      minActive: 28,
      minPeak: 95,
      peakCh: (_r: number, g: number) => g,
    },
    {
      name: 'red',
      excess: (r: number, g: number, b: number) => Math.max(0, r - 0.55 * g - 0.45 * b),
      minActive: 32,
      minPeak: 105,
      peakCh: (r: number) => r,
    },
  ];

  let bestMode: {
    mode: (typeof modes)[number];
    sig: Float32Array;
    pkArr: Uint8Array;
    rows: { x0: number; x1: number; y0: number; y1: number; mass: number }[];
    mass: number;
  } | null = null;

  for (const mode of modes) {
    const sig = new Float32Array(w * searchH);
    const pkArr = new Uint8Array(w * searchH);
    const active = new Uint8Array(w * searchH);
    const colCounts = new Uint32Array(w);
    let totalLit = 0;

    for (let y = 0; y < searchH; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const ex = mode.excess(r, g, b);
        const pk = mode.peakCh(r, g);
        sig[y * w + x] = ex;
        pkArr[y * w + x] = pk;
        if (ex >= mode.minActive && pk >= mode.minPeak) {
          active[y * w + x] = 1;
          colCounts[x]++;
          totalLit++;
        }
      }
    }
    if (totalLit < 80) continue;

    // Tách cụm trụ bơm chính khỏi trụ bơm kế bên bằng khoảng trống theo trục X
    const activeCols: number[] = [];
    for (let x = 0; x < w; x++) if (colCounts[x] >= 3) activeCols.push(x);
    if (!activeCols.length) continue;

    const gapLimit = Math.max(14, Math.round(w * 0.05));
    const clusters: { x0: number; x1: number; mass: number }[] = [];
    let cStart = activeCols[0];
    let cEnd = activeCols[0];
    let cMass = colCounts[activeCols[0]];
    for (let k = 1; k < activeCols.length; k++) {
      const x = activeCols[k];
      if (x - cEnd > gapLimit) {
        clusters.push({ x0: cStart, x1: cEnd, mass: cMass });
        cStart = x;
        cEnd = x;
        cMass = colCounts[x];
      } else {
        cEnd = x;
        cMass += colCounts[x];
      }
    }
    clusters.push({ x0: cStart, x1: cEnd, mass: cMass });
    clusters.sort((a, b) => b.mass - a.mass);
    const mainCol = clusters[0];
    const x0 = Math.max(0, mainCol.x0 - 3);
    const x1 = Math.min(w - 1, mainCol.x1 + 3);

    const rowCounts = new Uint32Array(searchH);
    for (let y = 0; y < searchH; y++) {
      let c = 0;
      for (let x = x0; x <= x1; x++) if (active[y * w + x]) c++;
      rowCounts[y] = c;
    }

    const rowMin = Math.max(6, Math.round((x1 - x0) * 0.06));
    const rows: { x0: number; x1: number; y0: number; y1: number; mass: number }[] = [];
    let inR = false;
    let rStart = 0;
    let rMass = 0;
    for (let y = 0; y < searchH; y++) {
      if (rowCounts[y] >= rowMin) {
        if (!inR) {
          inR = true;
          rStart = y;
          rMass = 0;
        }
        rMass += rowCounts[y];
      } else if (inR) {
        if (y - rStart >= Math.max(7, Math.round(h * 0.024))) {
          rows.push({ x0, x1, y0: rStart, y1: y - 1, mass: rMass });
        }
        inR = false;
      }
    }
    if (inR && searchH - rStart >= 7) rows.push({ x0, x1, y0: rStart, y1: searchH - 1, mass: rMass });
    if (!rows.length) continue;

    const pickedRows = selectBestRowStack(rows);
    if (
      !bestMode ||
      pickedRows.length > bestMode.rows.length ||
      (pickedRows.length === bestMode.rows.length && mainCol.mass > bestMode.mass)
    ) {
      bestMode = { mode, sig, pkArr, rows: pickedRows, mass: mainCol.mass };
    }
  }

  if (!bestMode) return null;

  const decoded: Omit<DecodedLedRow, 'ocrText'>[] = [];

  for (const row of bestMode.rows) {
    const rw = row.x1 - row.x0 + 1;
    const rh = row.y1 - row.y0 + 1;
    let pkMin = 255;
    let pkMax = 0;
    let exMax = 0;
    const pks = new Uint8Array(rw * rh);
    const exs = new Float32Array(rw * rh);

    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const idx = (row.y0 + y) * w + (row.x0 + x);
        const pk = bestMode.pkArr[idx];
        const ex = bestMode.sig[idx];
        pks[y * rw + x] = pk;
        exs[y * rw + x] = ex;
        if (ex >= bestMode.mode.minActive) {
          if (pk > pkMax) pkMax = pk;
          if (ex > exMax) exMax = ex;
        }
        if (pk < pkMin) pkMin = pk;
      }
    }

    // Lọc kép: loại bỏ hoàn toàn viền bạc kim loại & quầng sáng mờ xung quanh LED
    const pkThresh = pkMin + (pkMax - pkMin) * 0.68;
    const exThresh = Math.max(bestMode.mode.minActive, exMax * 0.45);
    const rawCore = new Uint8Array(rw * rh);
    for (let k = 0; k < pks.length; k++) {
      rawCore[k] = pks[k] >= pkThresh && exs[k] >= exThresh ? 1 : 0;
    }

    // Nối nhẹ khe hở 1px giữa các chấm đèn LED rời rạc trong cùng 1 thanh số
    const core = new Uint8Array(rawCore);
    for (let y = 0; y < rh; y++) {
      for (let x = 1; x < rw - 1; x++) {
        if (!rawCore[y * rw + x] && rawCore[y * rw + x - 1] && rawCore[y * rw + x + 1]) {
          core[y * rw + x] = 1;
        }
      }
    }
    for (let y = 1; y < rh - 1; y++) {
      for (let x = 0; x < rw; x++) {
        if (!rawCore[y * rw + x] && rawCore[(y - 1) * rw + x] && rawCore[(y + 1) * rw + x]) {
          core[y * rw + x] = 1;
        }
      }
    }

    const vProj = new Uint32Array(rw);
    for (let x = 0; x < rw; x++) {
      let c = 0;
      for (let y = 0; y < rh; y++) if (core[y * rw + x]) c++;
      vProj[x] = c;
    }

    const rawSpans: { x0: number; x1: number }[] = [];
    let inS = false;
    let sx = 0;
    for (let x = 0; x < rw; x++) {
      if (vProj[x] > 0) {
        if (!inS) {
          inS = true;
          sx = x;
        }
      } else if (inS) {
        rawSpans.push({ x0: sx, x1: x - 1 });
        inS = false;
      }
    }
    if (inS) rawSpans.push({ x0: sx, x1: rw - 1 });

    const splitSpans = rawSpans.flatMap((sp) => splitWideSpan(sp, core, rw, rh));

    const spanInfos = splitSpans
      .map((sp) => {
        let dy0 = rh;
        let dy1 = -1;
        let lit = 0;
        for (let y = 0; y < rh; y++) {
          for (let x = sp.x0; x <= sp.x1; x++) {
            if (core[y * rw + x]) {
              if (y < dy0) dy0 = y;
              if (y > dy1) dy1 = y;
              lit++;
            }
          }
        }
        return { ...sp, dy0, dy1, dh: dy1 - dy0 + 1, dw: sp.x1 - sp.x0 + 1, lit };
      })
      .filter((s) => s.lit >= 2);

    const merged: typeof spanInfos = [];
    for (const sp of spanInfos) {
      const prev = merged[merged.length - 1];
      if (prev) {
        const gap = sp.x0 - prev.x1 - 1;
        const combW = sp.x1 - prev.x0 + 1;
        const prevIsFull1 = prev.dh >= rh * 0.65 && prev.dw <= Math.max(3, rh * 0.22);
        const curIsFull1 = sp.dh >= rh * 0.65 && sp.dw <= Math.max(3, rh * 0.22);
        if (
          gap <= 2 &&
          combW <= rh * 0.72 &&
          ((!prevIsFull1 && !curIsFull1) || prev.dh < rh * 0.45 || sp.dh < rh * 0.45)
        ) {
          prev.x1 = sp.x1;
          prev.dy0 = Math.min(prev.dy0, sp.dy0);
          prev.dy1 = Math.max(prev.dy1, sp.dy1);
          prev.dh = prev.dy1 - prev.dy0 + 1;
          prev.dw = prev.x1 - prev.x0 + 1;
          prev.lit += sp.lit;
          continue;
        }
      }
      merged.push({ ...sp });
    }

    const tokens: RowToken[] = [];
    for (const sp of merged) {
      const cy = (sp.dy0 + sp.dy1) / 2;
      if (sp.dh < rh * 0.35 && cy > rh * 0.58 && sp.dw <= rh * 0.35) {
        tokens.push({ type: 'dot', x0: sp.x0, x1: sp.x1 });
      } else if (sp.dh >= rh * 0.48) {
        const ranked = decodeSevenSegDigit(core, rw, sp.x0, sp.x1, sp.dy0, sp.dy1, rh);
        tokens.push({ type: 'digit', x0: sp.x0, x1: sp.x1, dy0: sp.dy0, dy1: sp.dy1, ranked });
      }
    }

    const sevenSegText = tokens.map((t) => (t.type === 'dot' ? '.' : t.ranked?.[0]?.digit || '')).join('');
    decoded.push({ row, rw, rh, core, sevenSegText, tokens });
  }

  return { modeName: bestMode.mode.name, rows: decoded };
}

function solvePumpMathEnsemble(decodedRows: DecodedLedRow[]) {
  if (decodedRows.length < 2) return null;

  function buildRowCandidates(rowObj: DecodedLedRow) {
    const cands: { digits: string; explicitNum: number | null; penalty: number; source: string }[] = [];
    const seen = new Set<string>();

    // 1. Ứng viên từ Tesseract OCR trên ảnh lõi dòng số (rất mạnh với màn hình chữ sắc nét / LCD)
    const cleanOcr = rowObj.ocrText.replace(/,/g, '.').replace(/[^0-9.]/g, '');
    const ocrDigitsOnly = cleanOcr.replace(/\./g, '');
    if (ocrDigitsOnly.length >= 4 && ocrDigitsOnly.length <= 8) {
      const explicitVal = cleanOcr.includes('.') ? Number(cleanOcr) : null;
      const key = `ocr:${ocrDigitsOnly}:${explicitVal ?? ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        cands.push({
          digits: ocrDigitsOnly,
          explicitNum: Number.isFinite(explicitVal) ? explicitVal : null,
          penalty: 0.01,
          source: 'ocr',
        });
      }
    }

    // 2. Ứng viên từ Bộ giải mã LED 7 đoạn (rất mạnh với đèn LED chấm Petrolimex/PVOIL thực tế)
    const dt = rowObj.tokens.filter((t) => t.type === 'digit' && t.ranked && t.ranked.length > 0);
    const raw7 = dt.map((t) => t.ranked![0].digit).join('');
    if (raw7.length >= 4 && raw7.length <= 8) {
      const key = `7s:${raw7}`;
      if (!seen.has(key)) {
        seen.add(key);
        cands.push({ digits: raw7, explicitNum: null, penalty: 0, source: '7seg' });
      }
      // Hoán đổi 1 chữ số nếu ứng viên thứ 2 bám sát ứng viên đầu
      for (let i = 0; i < dt.length; i++) {
        const t1 = dt[i].ranked![0];
        const t2 = dt[i].ranked![1];
        if (t2 && t1.score - t2.score < 0.35) {
          const alt = raw7.slice(0, i) + t2.digit + raw7.slice(i + 1);
          const altKey = `7s:${alt}`;
          if (!seen.has(altKey)) {
            seen.add(altKey);
            cands.push({ digits: alt, explicitNum: null, penalty: t1.score - t2.score + 0.03, source: '7seg_alt' });
          }
        }
      }
    }

    return cands;
  }

  const r0List = buildRowCandidates(decodedRows[0]);
  const r1List = buildRowCandidates(decodedRows[1]);
  const r2List = decodedRows[2] ? buildRowCandidates(decodedRows[2]) : [];

  let best: {
    cost: number;
    pumpDisplayAmount: number;
    liters: number;
    unitPrice: number;
    calculatedVnd: number;
    expectedVnd: number;
    absErr: number;
  } | null = null;

  for (const c2 of r2List) {
    const price = Number(c2.digits);
    if (!Number.isFinite(price) || price < 10000 || price > 60000) continue;

    for (const c1 of r1List) {
      const literOptions: { val: number; bonus: number }[] = [];
      if (c1.explicitNum && c1.explicitNum > 0.1 && c1.explicitNum < 1500) {
        literOptions.push({ val: c1.explicitNum, bonus: -0.005 });
      }
      for (const lDec of [3, 2, 1, 0]) {
        if (c1.digits.length <= lDec) continue;
        const val = Number(c1.digits) / Math.pow(10, lDec);
        if (val > 0.1 && val <= 1500) {
          literOptions.push({ val, bonus: lDec === 3 ? 0 : 0.01 });
        }
      }

      for (const lo of literOptions) {
        const expVnd = lo.val * price;
        for (const c0 of r0List) {
          const amountOpts: { display: number; vnd: number }[] = [];
          if (c0.explicitNum && c0.explicitNum > 0) {
            if (c0.explicitNum < 100000) {
              amountOpts.push({ display: c0.explicitNum, vnd: c0.explicitNum * 1000 });
            } else {
              amountOpts.push({ display: c0.explicitNum, vnd: c0.explicitNum });
            }
          }
          const rawNum = Number(c0.digits);
          amountOpts.push({ display: rawNum / 100, vnd: (rawNum / 100) * 1000 });
          amountOpts.push({ display: rawNum, vnd: rawNum });
          amountOpts.push({ display: rawNum / 10, vnd: (rawNum / 10) * 1000 });

          for (const ao of amountOpts) {
            if (!Number.isFinite(ao.vnd) || ao.vnd < 5000) continue;
            const absErr = Math.abs(ao.vnd - expVnd);
            const relErr = absErr / Math.max(1000, expVnd);
            if (absErr > 15000 && relErr > 0.03) continue;
            const cost = relErr * 10 + c0.penalty + c1.penalty + c2.penalty + lo.bonus;
            if (!best || cost < best.cost) {
              best = {
                cost,
                pumpDisplayAmount: Math.round(ao.display * 100) / 100,
                liters: Math.round(lo.val * 1000) / 1000,
                unitPrice: Math.round(price),
                calculatedVnd: Math.round(ao.vnd),
                expectedVnd: Math.round(expVnd),
                absErr: Math.round(absErr),
              };
            }
          }
        }
      }
    }
  }

  return best;
}

function parseFuelTypeFromText(rawText: string): string {
  const upper = String(rawText || '')
    .toUpperCase()
    .replace(/\s+/g, ' ');
  if (/0[.,]001\s*S/.test(upper)) return 'DO 0,001S-V';
  if (/0[.,]05\s*S/.test(upper) || /\bDO\b/.test(upper) || /DIESEL/.test(upper)) return 'DO 0,05S-II';
  if (/RON\s*95[\s-]*V/.test(upper) || /95[\s-]*V/.test(upper)) return 'RON 95-V';
  if (/RON\s*95/.test(upper) || /\b95[\s-]*III/.test(upper) || /\bA95\b/.test(upper)) return 'RON 95-III';
  if (/E5|92/.test(upper)) return 'E5 RON 92-II';
  return 'DO 0,05S-II';
}

function renderPumpDebugOverlay(
  sourceCanvas: HTMLCanvasElement,
  decodedRows: DecodedLedRow[],
  solved: ReturnType<typeof solvePumpMathEnsemble>
): string {
  const out = document.createElement('canvas');
  // Ghép ảnh gốc đánh dấu khung LED + dải kiểm tra lõi LED nhị phân ở dưới nếu phát hiện được
  const stripH = decodedRows.length > 0 ? 78 : 0;
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height + stripH;
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(sourceCanvas, 0, 0);

  const rowLabels = ['1. Thành tiền', '2. Số lít', '3. Đơn giá'];
  const colors = ['#10b981', '#38bdf8', '#fbbf24'];
  const solvedVals = solved
    ? [String(solved.pumpDisplayAmount), `${solved.liters} L`, `${solved.unitPrice}`]
    : decodedRows.map((r) => r.sevenSegText || r.ocrText);

  decodedRows.forEach((d, idx) => {
    const color = colors[idx % colors.length];
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, Math.round(out.width * 0.005));
    ctx.strokeRect(d.row.x0 - 2, d.row.y0 - 2, d.rw + 4, d.rh + 4);

    ctx.font = `700 ${Math.max(11, Math.round(out.width * 0.02))}px JetBrains Mono, monospace`;
    const tag = `${rowLabels[idx] || `Row ${idx + 1}`}: ${solvedVals[idx] || d.sevenSegText}`;
    const tw = ctx.measureText(tag).width + 10;
    const tx = Math.min(out.width - tw - 4, Math.max(4, d.row.x0));
    const ty = Math.max(14, d.row.y0 - 5);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(tx - 2, ty - 13, tw, 16);
    ctx.fillStyle = color;
    ctx.fillText(tag, tx + 3, ty - 1);
  });

  // Vẽ 3 lõi LED nhị phân đã lọc quầng sáng ở thanh dưới (CV Mask Preview)
  if (decodedRows.length > 0) {
    const yBase = sourceCanvas.height + 6;
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 11px Inter, system-ui, sans-serif';
    ctx.fillText('MẶT NẠ LÕI LED 7 ĐOẠN (ĐÃ LỌC VIỀN & QUẦNG SÁNG):', 10, yBase + 11);

    const slotW = Math.floor((out.width - 24) / Math.max(1, decodedRows.length));
    decodedRows.forEach((d, idx) => {
      const mini = document.createElement('canvas');
      mini.width = d.rw;
      mini.height = d.rh;
      const mctx = mini.getContext('2d')!;
      const imgData = mctx.createImageData(d.rw, d.rh);
      for (let k = 0; k < d.core.length; k++) {
        const lit = d.core[k];
        imgData.data[k * 4] = lit ? 52 : 15;
        imgData.data[k * 4 + 1] = lit ? 211 : 23;
        imgData.data[k * 4 + 2] = lit ? 153 : 42;
        imgData.data[k * 4 + 3] = 255;
      }
      mctx.putImageData(imgData, 0, 0);

      const dx = 10 + idx * slotW;
      const dy = yBase + 18;
      const drawW = Math.min(slotW - 10, 150);
      const drawH = Math.min(44, Math.round((d.rh / Math.max(1, d.rw)) * drawW));
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(mini, dx, dy, drawW, Math.max(18, drawH));
      ctx.strokeStyle = colors[idx % colors.length];
      ctx.lineWidth = 1;
      ctx.strokeRect(dx, dy, drawW, Math.max(18, drawH));
    });
  }

  return out.toDataURL('image/jpeg', 0.82);
}

// ============================================================
// HÀM CHÍNH: CHẠY TOÀN BỘ PIPELINE COMPUTER VISION + OCR TÍCH HỢP
// ============================================================
export async function analyzeFuelPhotosInBrowser(params: {
  plateImage: string | Blob;
  pumpImage: string | Blob;
  knownPlates?: string[];
  onProgress?: (p: CvProgress) => void;
}): Promise<CvExtractionResult> {
  const startedAt = performance.now();
  const report = (step: CvProgress['step'], percent: number, message: string) => {
    params.onProgress?.({ step, percent, message });
  };

  report('init_ocr', 10, 'Đang khởi tạo bộ máy Computer Vision & OCR trên trình duyệt...');
  const worker = await getOcrWorker();

  // 1. Phân tích ảnh Biển số xe
  report('plate_roi', 25, 'Bước 1/4: Định vị khung biển số xe (CV Localization)...');
  const plateRes = await analyzePlateImage(worker, params.plateImage, params.knownPlates || []);

  // 2. Phân tích ảnh Đồng hồ trụ bơm
  report('pump_led', 52, 'Bước 2/4: Tách 3 dòng LED 7 đoạn & loại bỏ quầng sáng...');
  const { img: pumpImg, canvas: pumpCanvas } = await loadSourceToRgba(params.pumpImage, 960);
  const ledExtracted = extractLedRows(pumpImg);

  const decodedRows: DecodedLedRow[] = [];
  if (ledExtracted) {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_LINE,
      tessedit_char_whitelist: '0123456789.,',
    });

    for (const r of ledExtracted.rows) {
      const up = upscaleBinaryCoreForOcr(r.core, r.rw, r.rh, 4, 24);
      const ocrRes = await worker.recognize(rgbaToDataUrl(up.rgba, up.width, up.height));
      decodedRows.push({
        ...r,
        ocrText: ocrRes.data.text.trim(),
      });
    }
  }

  // 3. Đọc nhãn loại dầu/xăng bên dưới cụm LED
  report('pump_label', 76, 'Bước 3/4: Nhận diện nhãn loại dầu/xăng (DO / RON 95)...');
  let rawLabelText = '';
  const searchH = detectSearchHeight(pumpImg);
  let lblCropBox = { x0: 0, y0: Math.floor(searchH * 0.55), x1: pumpImg.width, y1: searchH };
  if (decodedRows.length >= 2) {
    const lastRow = decodedRows[decodedRows.length - 1].row;
    lblCropBox = {
      x0: Math.max(0, lastRow.x0 - Math.round(pumpImg.width * 0.1)),
      y0: Math.min(searchH - 16, lastRow.y1 + 2),
      x1: Math.min(pumpImg.width, lastRow.x1 + Math.round(pumpImg.width * 0.16)),
      y1: Math.min(searchH, lastRow.y1 + Math.round(pumpImg.height * 0.34)),
    };
  }
  const lblScale = Math.max(1.5, Math.min(3, Math.round(240 / Math.max(40, lblCropBox.y1 - lblCropBox.y0))));
  const lblUp = upscaleRgbCrop(pumpImg, lblCropBox.x0, lblCropBox.y0, lblCropBox.x1, lblCropBox.y1, lblScale, 20);
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.AUTO,
    tessedit_char_whitelist: '',
  });
  const lblOcr = await worker.recognize(rgbaToDataUrl(lblUp.rgba, lblUp.width, lblUp.height));
  rawLabelText = lblOcr.data.text.trim();
  const fuelType = parseFuelTypeFromText(rawLabelText);

  // 4. Giải bài toán đối chiếu Petrolimex (Số lít × Đơn giá ≈ Thành tiền)
  report('math_validate', 90, 'Bước 4/4: Đối chiếu toán học Số lít × Đơn giá & chuẩn hóa JSON...');
  let solved = solvePumpMathEnsemble(decodedRows);

  // Fallback toàn ảnh nếu màn hình LCD đen-trắng (không phát sáng LED màu)
  if (!solved) {
    const fullPumpUp = upscaleRgbCrop(pumpImg, 0, 0, pumpImg.width, searchH, pumpImg.width < 500 ? 2 : 1, 16);
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
      tessedit_char_whitelist: '0123456789., ',
    });
    const fullPumpOcr = await worker.recognize(rgbaToDataUrl(fullPumpUp.rgba, fullPumpUp.width, fullPumpUp.height));
    const nums = (fullPumpOcr.data.text.match(/\d+[.,]?\d*/g) || [])
      .map((s) => Number(s.replace(',', '.')))
      .filter((n) => Number.isFinite(n) && n > 0);

    // Tìm bộ 3 (price, liters, total) khớp toán học trong danh sách số tìm được
    const priceCand = nums.find((n) => n >= 12000 && n <= 55000 && Number.isInteger(n));
    if (priceCand) {
      for (const l of nums) {
        if (l === priceCand || l <= 0.5 || l > 1500) continue;
        const exp = l * priceCand;
        const matchedAmt = nums.find(
          (a) =>
            a !== priceCand &&
            a !== l &&
            (Math.abs(a - exp) <= 5000 || (a < 100000 && Math.abs(a * 1000 - exp) <= 5000))
        );
        if (matchedAmt) {
          const calcVnd = matchedAmt < 100000 && Math.abs(matchedAmt * 1000 - exp) <= 5000 ? matchedAmt * 1000 : matchedAmt;
          solved = {
            cost: Math.abs(calcVnd - exp) / Math.max(1000, exp),
            pumpDisplayAmount: matchedAmt,
            liters: Math.round(l * 1000) / 1000,
            unitPrice: priceCand,
            calculatedVnd: Math.round(calcVnd),
            expectedVnd: Math.round(exp),
            absErr: Math.round(Math.abs(calcVnd - exp)),
          };
          break;
        }
      }
    }
  }

  const pumpDebugDataUrl = renderPumpDebugOverlay(pumpCanvas, decodedRows, solved);

  const pumpDisplayAmount = solved?.pumpDisplayAmount ?? 0;
  const liters = solved?.liters ?? 0;
  const unitPrice = solved?.unitPrice ?? 0;
  const expectedVnd = solved?.expectedVnd ?? Math.round(liters * unitPrice);
  const calculatedVnd = solved?.calculatedVnd ?? expectedVnd;
  const mathValid = Boolean(solved && solved.absErr <= 5000);

  const notes: string[] = [];
  if (solved) {
    if (pumpDisplayAmount < 100000 && calculatedVnd >= 100000) {
      notes.push(`Tự quy đổi màn hình nghìn đồng (${pumpDisplayAmount} → ${calculatedVnd.toLocaleString('vi-VN')} ₫)`);
    }
    if (solved.absErr <= 5000) {
      notes.push(`Khớp toán học (chênh lệch ${solved.absErr.toLocaleString('vi-VN')} ₫)`);
    } else {
      notes.push(`Cần kiểm tra lại số lít/đơn giá (lệch ${solved.absErr.toLocaleString('vi-VN')} ₫)`);
    }
  } else {
    notes.push('Ảnh trụ bơm hơi mờ/chói — vui lòng kiểm tra và điền lại số ở bảng bên dưới');
  }
  if (!plateRes.plateNumber) {
    notes.push('Chưa đọc rõ biển số — vui lòng nhập biển số vào bảng trước khi lưu');
  } else if (plateRes.matchedFleet && plateRes.rawPlateOcr && normalizePlate(plateRes.rawPlateOcr) !== normalizePlate(plateRes.plateNumber)) {
    notes.push(`Gợi ý khớp xe đội: ${plateRes.plateNumber} (OCR thô: ${plateRes.rawPlateOcr})`);
  }

  const pumpConf = solved ? Math.max(72, Math.min(99, Math.round(99 - solved.cost * 40))) : 25;
  const overallConfidence = Math.round(
    plateRes.plateNumber && solved ? plateRes.confidence * 0.45 + pumpConf * 0.55 : Math.min(plateRes.confidence, pumpConf)
  );

  const ledLabels = ['Thành tiền', 'Số lít', 'Đơn giá'];
  const ledRowsDetected: LedRowDebug[] = decodedRows.map((d, idx) => ({
    label: ledLabels[idx] || `Dòng ${idx + 1}`,
    sevenSeg: d.sevenSegText || '—',
    ocrText: d.ocrText || '—',
  }));

  const processingMs = Math.round(performance.now() - startedAt);

  const structuredJson = {
    schema_version: 'fuel_receipt_vn_v2',
    engine: 'builtin_browser_cv_7seg_wasm_ocr',
    plate_number: plateRes.plateNumber || null,
    plate_matched_fleet: plateRes.matchedFleet,
    fuel_type: fuelType,
    pump_display_amount: pumpDisplayAmount,
    liters,
    unit_price_vnd: unitPrice,
    calculated_total_vnd: calculatedVnd,
    expected_total_vnd: expectedVnd,
    math_validation_passed: mathValid,
    confidence_percent: overallConfidence,
    processing_ms: processingMs,
  };

  report('done', 100, `Hoàn tất nhận diện CV & OCR trong ${(processingMs / 1000).toFixed(1)} giây`);

  return {
    plateNumber: plateRes.plateNumber,
    rawPlateOcr: plateRes.rawPlateOcr,
    plateConfidence: plateRes.confidence,
    plateMatchedFleet: plateRes.matchedFleet,
    fuelType,
    pumpDisplayAmount,
    liters,
    unitPrice,
    calculatedVnd,
    expectedVnd,
    mathValid,
    validationNote: notes.join(' • '),
    overallConfidence,
    engineUsed: ledExtracted ? `CV Lõi LED (${ledExtracted.modeName.toUpperCase()} 7-Đoạn) + WASM OCR` : 'CV Phân vùng + WASM OCR',
    processingMs,
    plateDebugDataUrl: plateRes.debugDataUrl,
    pumpDebugDataUrl,
    ledRowsDetected,
    rawLabelText,
    structuredJson,
  };
}

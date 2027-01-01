import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'));

const adminApp =
  getApps().length > 0
    ? getApps()[0]
    : initializeApp({ projectId: firebaseConfig.projectId });

const adminAuth = getAuth(adminApp);
const adminDb = getFirestore(adminApp, firebaseConfig.firestoreDatabaseId);

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'fuel-fleet-api', timestamp: new Date().toISOString() });
});

// Verify Firebase ID token on all mutating / private API routes
async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Vui lòng đăng nhập tài khoản Google trước khi thao tác.' });
    }
    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
      return res.status(401).json({ error: 'Thiếu mã xác thực đăng nhập.' });
    }
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.user = {
      uid: decoded.uid,
      email: decoded.email || '',
      name: decoded.name || decoded.email || 'Người dùng',
    };
    return next();
  } catch (err) {
    console.error('Auth verification failed:', err?.message || err);
    return res.status(401).json({ error: 'Phiên đăng nhập hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.' });
  }
}

function normalizePlate(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 24);
}

function sanitizeString(raw, maxLen = 200) {
  return String(raw ?? '').trim().slice(0, maxLen);
}

function validateFuelReading({ plateNumber, fuelType, pumpDisplayAmount, liters, unitPrice, confidenceNote }) {
  const cleanPlate = sanitizeString(plateNumber, 24).toUpperCase();
  const cleanFuelType = sanitizeString(fuelType || 'DO 0,05S-II', 50);
  const safeLiters = Number(liters);
  const safeUnitPrice = Math.round(Number(unitPrice));
  const safeRawAmount = Number(pumpDisplayAmount);

  if (!cleanPlate) {
    throw new Error('Không đọc được biển số xe hợp lệ.');
  }
  if (!Number.isFinite(safeLiters) || safeLiters <= 0 || safeLiters > 2000) {
    throw new Error('Số lít nhiên liệu không hợp lệ (cần lớn hơn 0).');
  }
  if (!Number.isFinite(safeUnitPrice) || safeUnitPrice < 5000 || safeUnitPrice > 100000) {
    throw new Error('Đơn giá nhiên liệu không hợp lệ.');
  }

  const expectedAmount = Math.round(safeLiters * safeUnitPrice);
  let totalAmount = Number.isFinite(safeRawAmount) && safeRawAmount > 0 ? Math.round(safeRawAmount) : expectedAmount;
  const notes = [];

  // Tự động nhận diện đồng hồ cây xăng VN hiển thị theo nghìn đồng (VD: 1280.11 -> 1.280.110 đ)
  if (
    Number.isFinite(safeRawAmount) &&
    safeRawAmount > 0 &&
    safeRawAmount < 100000 &&
    Math.abs(safeRawAmount * 1000 - expectedAmount) <= 5000
  ) {
    totalAmount = Math.round(safeRawAmount * 1000);
    notes.push(`Đã quy đổi màn hình trụ bơm (${safeRawAmount} → ${totalAmount.toLocaleString('vi-VN')} ₫)`);
  }

  const diff = Math.abs(totalAmount - expectedAmount);
  let status = 'verified';

  if (diff > 5000) {
    status = 'needs_review';
    notes.push(
      `Lệch đối chiếu: ${safeLiters}L × ${safeUnitPrice.toLocaleString('vi-VN')}₫ = ${expectedAmount.toLocaleString('vi-VN')}₫, nhưng trụ bơm đọc ${totalAmount.toLocaleString('vi-VN')}₫`
    );
  }

  if (confidenceNote && sanitizeString(confidenceNote, 200)) {
    notes.push(`Ghi chú AI: ${sanitizeString(confidenceNote, 200)}`);
  }

  return {
    plateDetected: cleanPlate,
    normalizedPlate: normalizePlate(cleanPlate),
    fuelType: cleanFuelType,
    liters: Math.round(safeLiters * 1000) / 1000,
    unitPrice: safeUnitPrice,
    pumpRawAmount: Number.isFinite(safeRawAmount) ? safeRawAmount : totalAmount,
    expectedAmount,
    totalAmount,
    status,
    validationNote: notes.join(' • ').slice(0, 500),
  };
}

// Dữ liệu nhận diện được xử lý trực tiếp bằng Computer Vision + OCR tích hợp sẵn trên ứng dụng web
// và kiểm toán toán học lại tại máy chủ trước khi ghi sổ cái quỹ cây xăng.


// 1. Khởi tạo nhanh dữ liệu mẫu cho người dùng mới
app.post('/api/seed-demo', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const now = new Date().toISOString();

    const existingStations = await adminDb
      .collection('stations')
      .where('ownerId', '==', uid)
      .limit(1)
      .get();

    if (!existingStations.empty) {
      return res.json({ ok: true, seeded: false, message: 'Dữ liệu cây xăng đã tồn tại.' });
    }

    const batch = adminDb.batch();

    const st1Ref = adminDb.collection('stations').doc();
    batch.set(st1Ref, {
      ownerId: uid,
      name: 'Petrolimex CH 01 - Quốc Lộ 1A',
      address: 'Km 12, Quốc Lộ 1A, KCN Sóng Thần',
      currentBalance: 50000000,
      lowBalanceAlert: 10000000,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    const ledger1Ref = adminDb.collection('station_ledger').doc();
    batch.set(ledger1Ref, {
      ownerId: uid,
      stationId: st1Ref.id,
      stationName: 'Petrolimex CH 01 - Quốc Lộ 1A',
      entryType: 'TOPUP',
      amount: 50000000,
      balanceAfter: 50000000,
      fuelLogId: '',
      note: 'Kế toán nạp quỹ công nợ đầu kỳ',
      createdAt: now,
    });

    const st2Ref = adminDb.collection('stations').doc();
    batch.set(st2Ref, {
      ownerId: uid,
      name: 'PVOIL Trạm 05 - Ngã Tư Bình Phước',
      address: 'Ngã tư Bình Phước, TP. Thủ Đức',
      currentBalance: 8500000,
      lowBalanceAlert: 10000000,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    const ledger2Ref = adminDb.collection('station_ledger').doc();
    batch.set(ledger2Ref, {
      ownerId: uid,
      stationId: st2Ref.id,
      stationName: 'PVOIL Trạm 05 - Ngã Tư Bình Phước',
      entryType: 'TOPUP',
      amount: 8500000,
      balanceAfter: 8500000,
      fuelLogId: '',
      note: 'Số dư quỹ chuyển sang từ kỳ trước',
      createdAt: now,
    });

    const v1Ref = adminDb.collection('vehicles').doc();
    batch.set(v1Ref, {
      ownerId: uid,
      plateNumber: '68A-349.45',
      normalizedPlate: '68A34945',
      vehicleName: 'Hyundai tải xanh 3.5T',
      defaultFuelType: 'DO 0,05S-II',
      driverName: 'Nguyễn Văn Hùng',
      isActive: true,
      createdAt: now,
    });

    const v2Ref = adminDb.collection('vehicles').doc();
    batch.set(v2Ref, {
      ownerId: uid,
      plateNumber: '51C-824.19',
      normalizedPlate: '51C82419',
      vehicleName: 'Isuzu thùng mui bạt 5T',
      defaultFuelType: 'DO 0,05S-II',
      driverName: 'Trần Minh Tuấn',
      isActive: true,
      createdAt: now,
    });

    await batch.commit();
    return res.json({ ok: true, seeded: true, stationId: st1Ref.id });
  } catch (err) {
    console.error('Seed demo error:', err);
    return res.status(500).json({ error: err?.message || 'Không thể khởi tạo dữ liệu mẫu.' });
  }
});

// 2. Tạo cây xăng mới (kèm nạp quỹ ban đầu nếu > 0)
app.post('/api/stations', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const name = sanitizeString(req.body?.name, 120);
    const address = sanitizeString(req.body?.address, 240);
    const initialBalance = Math.max(0, Math.round(Number(req.body?.initialBalance || 0)));
    const lowBalanceAlert = Math.max(0, Math.round(Number(req.body?.lowBalanceAlert || 5000000)));

    if (!name) {
      return res.status(400).json({ error: 'Vui lòng nhập tên cây xăng.' });
    }

    const now = new Date().toISOString();
    const stationRef = adminDb.collection('stations').doc();

    await adminDb.runTransaction(async (tx) => {
      tx.set(stationRef, {
        ownerId: uid,
        name,
        address,
        currentBalance: initialBalance,
        lowBalanceAlert,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });

      if (initialBalance > 0) {
        const ledgerRef = adminDb.collection('station_ledger').doc();
        tx.set(ledgerRef, {
          ownerId: uid,
          stationId: stationRef.id,
          stationName: name,
          entryType: 'TOPUP',
          amount: initialBalance,
          balanceAfter: initialBalance,
          fuelLogId: '',
          note: 'Nạp quỹ ban đầu khi tạo cây xăng',
          createdAt: now,
        });
      }
    });

    return res.json({ ok: true, id: stationRef.id });
  } catch (err) {
    console.error('Create station error:', err);
    return res.status(500).json({ error: err?.message || 'Không thể tạo cây xăng.' });
  }
});

// 3. Kế toán nạp tiền quỹ vào cây xăng (Transaction nguyên tử)
app.post('/api/stations/:id/topup', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const stationId = sanitizeString(req.params.id, 128);
    const amount = Math.round(Number(req.body?.amount));
    const note = sanitizeString(req.body?.note || 'Kế toán nạp thêm tiền quỹ', 300);

    if (!Number.isFinite(amount) || amount <= 0 || amount > 5000000000) {
      return res.status(400).json({ error: 'Số tiền nạp phải lớn hơn 0 VNĐ.' });
    }

    const stationRef = adminDb.collection('stations').doc(stationId);
    const now = new Date().toISOString();

    const result = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(stationRef);
      if (!snap.exists || snap.data().ownerId !== uid) {
        throw new Error('Không tìm thấy cây xăng hoặc bạn không có quyền thao tác.');
      }
      const station = snap.data();
      const newBalance = Number(station.currentBalance || 0) + amount;

      tx.update(stationRef, {
        currentBalance: newBalance,
        updatedAt: now,
      });

      const ledgerRef = adminDb.collection('station_ledger').doc();
      tx.set(ledgerRef, {
        ownerId: uid,
        stationId,
        stationName: station.name,
        entryType: 'TOPUP',
        amount,
        balanceAfter: newBalance,
        fuelLogId: '',
        note,
        createdAt: now,
      });

      return { newBalance, stationName: station.name };
    });

    return res.json({ ok: true, ...result });
  } catch (err) {
    console.error('Top-up station error:', err);
    return res.status(400).json({ error: err?.message || 'Không thể nạp tiền quỹ.' });
  }
});

// 4. Lưu kết quả nhận diện CV-AI tích hợp + Kiểm tra toán học + Lưu ảnh Timemark + Trừ tiền quỹ cây xăng
app.post('/api/scan-fuel', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const {
      stationId,
      driverName,
      platePhotoDataUrl,
      pumpPhotoDataUrl,
      timemarkText,
      gpsLat,
      gpsLng,
      mode, // 'builtin_cv_ocr' | 'demo_sample' | 'manual_verified'
      extractedData,
      manualData,
    } = req.body || {};

    if (!stationId) {
      return res.status(400).json({ error: 'Vui lòng chọn cây xăng trước khi gửi.' });
    }
    if (!platePhotoDataUrl || !pumpPhotoDataUrl) {
      return res.status(400).json({ error: 'Cần đủ 2 ảnh: ảnh biển số xe và ảnh đồng hồ cây dầu.' });
    }
    if (String(platePhotoDataUrl).length > 450000 || String(pumpPhotoDataUrl).length > 450000) {
      return res.status(400).json({ error: 'Ảnh vượt quá kích thước nén cho phép. Vui lòng chụp lại.' });
    }

    const allowedModes = new Set(['builtin_cv_ocr', 'demo_sample', 'manual_verified']);
    const resolvedMode = allowedModes.has(String(mode || '')) ? String(mode) : 'builtin_cv_ocr';
    const payload = extractedData || manualData || {};

    let rawExtracted;
    if (resolvedMode === 'demo_sample' && !payload.plateNumber) {
      // Dữ liệu khớp chính xác bộ ảnh mẫu Petrolimex xe 68A-349.45
      rawExtracted = {
        plate_number: '68A-349.45',
        fuel_type: 'DO 0,05S-II',
        pump_display_amount: 1280.11,
        liters: 56.592,
        unit_price: 22620,
        confidence_note: 'Mẫu trụ bơm Petrolimex (1280.11 / 56.592L / 22.620₫)',
      };
    } else {
      rawExtracted = {
        plate_number: payload.plateNumber,
        fuel_type: payload.fuelType || 'DO 0,05S-II',
        pump_display_amount: Number(payload.pumpDisplayAmount || 0),
        liters: Number(payload.liters || 0),
        unit_price: Number(payload.unitPrice || 0),
        confidence_note: sanitizeString(payload.confidenceNote || '', 200),
      };
    }

    // Data Processing & Validation
    const validated = validateFuelReading({
      plateNumber: rawExtracted.plate_number,
      fuelType: rawExtracted.fuel_type,
      pumpDisplayAmount: rawExtracted.pump_display_amount,
      liters: rawExtracted.liters,
      unitPrice: rawExtracted.unit_price,
      confidenceNote: rawExtracted.confidence_note,
    });

    // Đối chiếu biển số với danh sách xe công ty trong Firestore
    const vehicleSnap = await adminDb
      .collection('vehicles')
      .where('ownerId', '==', uid)
      .where('normalizedPlate', '==', validated.normalizedPlate)
      .limit(1)
      .get();

    let vehicleId = '';
    let finalStatus = validated.status;
    let finalNote = validated.validationNote;

    if (!vehicleSnap.empty) {
      vehicleId = vehicleSnap.docs[0].id;
    } else {
      finalStatus = 'needs_review';
      finalNote = [finalNote, 'Biển số chưa đăng ký trong danh sách xe công ty']
        .filter(Boolean)
        .join(' • ')
        .slice(0, 500);
    }

    const now = new Date().toISOString();
    const safeDriver = sanitizeString(driverName || req.user.name, 80);
    const safeTimemark = sanitizeString(timemarkText || now, 240);
    const stationRef = adminDb.collection('stations').doc(sanitizeString(stationId, 128));
    const logRef = adminDb.collection('fuel_logs').doc();
    const photoRef = adminDb.collection('fuel_photos').doc();
    const ledgerRef = adminDb.collection('station_ledger').doc();

    const txResult = await adminDb.runTransaction(async (tx) => {
      const stSnap = await tx.get(stationRef);
      if (!stSnap.exists || stSnap.data().ownerId !== uid) {
        throw new Error('Không tìm thấy cây xăng đã chọn.');
      }
      const station = stSnap.data();
      const newBalance = Number(station.currentBalance || 0) - validated.totalAmount;

      tx.update(stationRef, {
        currentBalance: newBalance,
        updatedAt: now,
      });

      tx.set(photoRef, {
        ownerId: uid,
        fuelLogId: logRef.id,
        platePhotoDataUrl: String(platePhotoDataUrl),
        pumpPhotoDataUrl: String(pumpPhotoDataUrl),
        timemarkText: safeTimemark,
        createdAt: now,
      });

      const logDoc = {
        ownerId: uid,
        stationId: stationRef.id,
        stationName: station.name,
        vehicleId,
        plateDetected: validated.plateDetected,
        driverName: safeDriver,
        fuelType: validated.fuelType,
        liters: validated.liters,
        unitPrice: validated.unitPrice,
        totalAmount: validated.totalAmount,
        pumpRawAmount: validated.pumpRawAmount,
        expectedAmount: validated.expectedAmount,
        status: finalStatus,
        validationNote: finalNote,
        sourceMode: resolvedMode,
        timemarkText: safeTimemark,
        gpsLat: Number.isFinite(Number(gpsLat)) ? Number(gpsLat) : 0,
        gpsLng: Number.isFinite(Number(gpsLng)) ? Number(gpsLng) : 0,
        photoDocId: photoRef.id,
        capturedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      tx.set(logRef, logDoc);

      tx.set(ledgerRef, {
        ownerId: uid,
        stationId: stationRef.id,
        stationName: station.name,
        entryType: 'FUEL_DEDUCT',
        amount: -validated.totalAmount,
        balanceAfter: newBalance,
        fuelLogId: logRef.id,
        note: `Đổ ${validated.fuelType} xe ${validated.plateDetected} (${validated.liters}L)`,
        createdAt: now,
      });

      return {
        logId: logRef.id,
        log: { id: logRef.id, ...logDoc },
        stationBalanceAfter: newBalance,
        vehicleMatched: Boolean(vehicleId),
      };
    });

    return res.json({ ok: true, ...txResult });
  } catch (err) {
    console.error('Scan fuel error:', err);
    return res.status(400).json({ error: err?.message || 'Không thể xử lý lượt đổ dầu.' });
  }
});

// 5. Kế toán Duyệt / Điều chỉnh số liệu / Từ chối phiếu (Tự động bù trừ công nợ cây xăng!)
app.patch('/api/fuel-logs/:id/review', requireAuth, async (req, res) => {
  try {
    const uid = req.user.uid;
    const logId = sanitizeString(req.params.id, 128);
    const action = sanitizeString(req.body?.action, 24); // 'approve' | 'reject'
    const newLiters = req.body?.liters !== undefined ? Number(req.body.liters) : undefined;
    const newUnitPrice = req.body?.unitPrice !== undefined ? Math.round(Number(req.body.unitPrice)) : undefined;
    const newTotalAmount = req.body?.totalAmount !== undefined ? Math.round(Number(req.body.totalAmount)) : undefined;
    const newPlate = req.body?.plateDetected ? sanitizeString(req.body.plateDetected, 24).toUpperCase() : undefined;
    const reviewNote = sanitizeString(req.body?.reviewNote || '', 300);

    if (!['approve', 'reject'].includes(action)) {
      return res.status(400).json({ error: 'Thao tác duyệt không hợp lệ.' });
    }

    const logRef = adminDb.collection('fuel_logs').doc(logId);
    const now = new Date().toISOString();

    const result = await adminDb.runTransaction(async (tx) => {
      const logSnap = await tx.get(logRef);
      if (!logSnap.exists || logSnap.data().ownerId !== uid) {
        throw new Error('Không tìm thấy phiếu đổ dầu.');
      }
      const log = logSnap.data();
      const stationRef = adminDb.collection('stations').doc(log.stationId);
      const stSnap = await tx.get(stationRef);
      if (!stSnap.exists || stSnap.data().ownerId !== uid) {
        throw new Error('Không tìm thấy cây xăng liên quan.');
      }
      const station = stSnap.data();
      let currentBalance = Number(station.currentBalance || 0);

      // Tính số tiền cũ đang bị trừ (nếu phiếu đã rejected trước đó thì số đã trừ hiệu lực là 0)
      const previousEffectiveCost = log.status === 'rejected' ? 0 : Number(log.totalAmount || 0);

      if (action === 'reject') {
        const refundDelta = previousEffectiveCost;
        const newBalance = currentBalance + refundDelta;

        tx.update(logRef, {
          status: 'rejected',
          validationNote: reviewNote || 'Kế toán từ chối phiếu và hoàn tiền về quỹ cây xăng',
          updatedAt: now,
        });

        if (refundDelta !== 0) {
          tx.update(stationRef, { currentBalance: newBalance, updatedAt: now });
          const ledgerRef = adminDb.collection('station_ledger').doc();
          tx.set(ledgerRef, {
            ownerId: uid,
            stationId: log.stationId,
            stationName: station.name,
            entryType: 'ADJUSTMENT',
            amount: refundDelta,
            balanceAfter: newBalance,
            fuelLogId: logId,
            note: `Hoàn quỹ do từ chối phiếu xe ${log.plateDetected}`,
            createdAt: now,
          });
        }

        return { status: 'rejected', balanceAfter: newBalance };
      }

      // action === 'approve' (có thể kèm chỉnh sửa số lít / đơn giá / thành tiền)
      const updatedLiters = Number.isFinite(newLiters) && newLiters > 0 ? Math.round(newLiters * 1000) / 1000 : log.liters;
      const updatedUnitPrice = Number.isFinite(newUnitPrice) && newUnitPrice > 0 ? newUnitPrice : log.unitPrice;
      const updatedTotal =
        Number.isFinite(newTotalAmount) && newTotalAmount > 0 ? newTotalAmount : Math.round(updatedLiters * updatedUnitPrice);
      const updatedPlate = newPlate || log.plateDetected;

      // Chênh lệch quỹ: nếu tiền mới nhỏ hơn tiền cũ -> cộng hoàn lại; lớn hơn -> trừ thêm
      const balanceDelta = previousEffectiveCost - updatedTotal;
      const newBalance = currentBalance + balanceDelta;

      tx.update(logRef, {
        plateDetected: updatedPlate,
        liters: updatedLiters,
        unitPrice: updatedUnitPrice,
        totalAmount: updatedTotal,
        expectedAmount: Math.round(updatedLiters * updatedUnitPrice),
        status: 'approved',
        validationNote: reviewNote || (balanceDelta !== 0 ? 'Kế toán đã điều chỉnh số liệu & cân đối quỹ' : 'Kế toán đã duyệt khớp'),
        updatedAt: now,
      });

      if (balanceDelta !== 0) {
        tx.update(stationRef, { currentBalance: newBalance, updatedAt: now });
        const ledgerRef = adminDb.collection('station_ledger').doc();
        tx.set(ledgerRef, {
          ownerId: uid,
          stationId: log.stationId,
          stationName: station.name,
          entryType: 'ADJUSTMENT',
          amount: balanceDelta,
          balanceAfter: newBalance,
          fuelLogId: logId,
          note: `Kế toán điều chỉnh phiếu xe ${updatedPlate} (${balanceDelta > 0 ? '+' : ''}${balanceDelta.toLocaleString('vi-VN')} ₫)`,
          createdAt: now,
        });
      }

      return { status: 'approved', totalAmount: updatedTotal, balanceAfter: newBalance };
    });

    return res.json({ ok: true, ...result });
  } catch (err) {
    console.error('Review fuel log error:', err);
    return res.status(400).json({ error: err?.message || 'Không thể duyệt phiếu.' });
  }
});

// Serve static Vite build in production
const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    return res.sendFile(path.join(distDir, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 8080);
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.listen(PORT, host, () => {
  console.log(`Server listening at http://localhost:${PORT}`);
});

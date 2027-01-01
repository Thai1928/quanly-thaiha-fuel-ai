import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Location from 'expo-location';
import * as ImageManipulator from 'expo-image-manipulator';
import { captureRef } from 'react-native-view-shot';
import { TimemarkStamp } from '../components/TimemarkStamp';
import { API_BASE_URL, auth } from '../lib/firebase';

type StepMode = 'idle' | 'capture_plate' | 'capture_pump';

export default function DriverCameraScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const [step, setStep] = useState<StepMode>('idle');
  const [cameraReady, setCameraReady] = useState(false);

  const [stationId, setStationId] = useState('');
  const [stationName, setStationName] = useState('Petrolimex CH 01 - Quốc Lộ 1A');
  const [driverName, setDriverName] = useState('Tài xế đội xe');
  const [cvEngineUrl, setCvEngineUrl] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [idTokenInput, setIdTokenInput] = useState('');

  const [rawCaptureUri, setRawCaptureUri] = useState('');
  const [pendingStampType, setPendingStampType] = useState<'plate' | 'pump' | null>(null);
  const [plateBase64, setPlateBase64] = useState('');
  const [pumpBase64, setPumpBase64] = useState('');
  const [gpsText, setGpsText] = useState('Đang định vị...');
  const [coords, setCoords] = useState<{ lat: number; lng: number }>({ lat: 0, lng: 0 });
  const [timestampText, setTimestampText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resultSummary, setResultSummary] = useState<string>('');

  const cameraRef = useRef<CameraView | null>(null);
  const stampRef = useRef<View | null>(null);

  useEffect(() => {
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setGpsText('Chưa cấp quyền GPS');
        return;
      }
      try {
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        const lat = Number(loc.coords.latitude.toFixed(6));
        const lng = Number(loc.coords.longitude.toFixed(6));
        setCoords({ lat, lng });
        setGpsText(`${lat}, ${lng}`);
      } catch {
        setGpsText('Không lấy được GPS');
      }
    })();
  }, []);

  async function openStepCamera(nextStep: 'capture_plate' | 'capture_pump') {
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        Alert.alert('Thiếu quyền Camera', 'Vui lòng cấp quyền Camera để chụp ảnh đổ dầu.');
        return;
      }
    }
    setCameraReady(false);
    setStep(nextStep);
  }

  async function handleTakePhoto() {
    if (!cameraRef.current || !cameraReady) return;
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.7 });
      if (!photo?.uri) return;

      const nowStr = new Date().toLocaleString('vi-VN');
      setTimestampText(nowStr);
      setRawCaptureUri(photo.uri);
      setPendingStampType(step === 'capture_plate' ? 'plate' : 'pump');
      setStep('idle');
    } catch (err) {
      Alert.alert('Lỗi chụp ảnh', String(err));
    }
  }

  // Khi rawCaptureUri hiển thị vào TimemarkStamp ẩn, tự động chụp dính Timemark + nén Base64
  useEffect(() => {
    if (!rawCaptureUri || !pendingStampType) return;
    const timer = setTimeout(async () => {
      try {
        if (!stampRef.current) return;
        const stampedUri = await captureRef(stampRef, {
          format: 'jpg',
          quality: 0.75,
        });
        const compressed = await ImageManipulator.manipulateAsync(
          stampedUri,
          [{ resize: { width: 800 } }],
          { compress: 0.68, format: ImageManipulator.SaveFormat.JPEG, base64: true }
        );
        const dataUrl = `data:image/jpeg;base64,${compressed.base64}`;
        if (pendingStampType === 'plate') setPlateBase64(dataUrl);
        else setPumpBase64(dataUrl);
      } catch (err) {
        Alert.alert('Lỗi đóng dấu Timemark', String(err));
      } finally {
        setRawCaptureUri('');
        setPendingStampType(null);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [rawCaptureUri, pendingStampType]);

  async function handleSendToServer() {
    if (!plateBase64 || !pumpBase64) {
      Alert.alert('Thiếu ảnh', 'Vui lòng chụp đủ 2 ảnh: Biển số xe và Đồng hồ cây dầu.');
      return;
    }
    if (!API_BASE_URL) {
      Alert.alert('Thiếu cấu hình', 'Hãy điền EXPO_PUBLIC_API_BASE_URL trong file mobile/.env.');
      return;
    }
    const token = (await auth.currentUser?.getIdToken()) || idTokenInput.trim();
    if (!token) {
      Alert.alert('Cần xác thực', 'Vui lòng đăng nhập tài khoản hoặc dán mã xác thực vào ô Cấu hình.');
      return;
    }

    setSubmitting(true);
    setResultSummary('');
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };
      if (geminiKey.trim()) {
        headers['x-gemini-api-key'] = geminiKey.trim();
      }

      const res = await fetch(`${API_BASE_URL}/api/scan-fuel`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          stationId: stationId.trim(),
          driverName: driverName.trim(),
          platePhotoDataUrl: plateBase64,
          pumpPhotoDataUrl: pumpBase64,
          timemarkText: `${timestampText} • ${stationName} • GPS: ${gpsText}`,
          gpsLat: coords.lat,
          gpsLng: coords.lng,
          cvEngineUrl: cvEngineUrl.trim() || undefined,
          mode: cvEngineUrl.trim()
            ? 'self_hosted_cv'
            : geminiKey.trim()
              ? 'ai_gemini'
              : 'demo_sample',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Gửi thất bại');

      setResultSummary(
        `Đã lưu xe ${data.log.plateDetected} • ${data.log.liters}L • ${Number(data.log.totalAmount).toLocaleString('vi-VN')} ₫\nSố dư còn lại tại cây: ${Number(data.stationBalanceAfter).toLocaleString('vi-VN')} ₫`
      );
    } catch (err) {
      Alert.alert('Lỗi gửi dữ liệu', err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (step !== 'idle') {
    return (
      <View style={styles.cameraContainer}>
        {/* Lưu ý Expo SDK: CameraView KHÔNG bọc thẻ con bên trong; đặt overlay nằm song song */}
        <CameraView
          ref={cameraRef}
          style={StyleSheet.absoluteFill}
          facing="back"
          onCameraReady={() => setCameraReady(true)}
        />
        <View style={styles.overlayWrap} pointerEvents="none">
          <Text style={styles.overlayTitle}>
            {step === 'capture_plate' ? 'BƯỚC 1: ĐƯA BIỂN SỐ XE VÀO KHUNG XANH' : 'BƯỚC 2: ĐƯA ĐỒNG HỒ CÂY DẦU VÀO KHUNG XANH'}
          </Text>
          <View style={styles.greenBox} />
          <Text style={styles.overlaySub}>Timemark GPS: {gpsText}</Text>
        </View>

        <View style={styles.shutterRow}>
          <TouchableOpacity style={styles.cancelBtn} onPress={() => setStep('idle')}>
            <Text style={styles.cancelText}>Đóng</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.shutterBtn} onPress={handleTakePhoto}>
            <View style={styles.shutterInner} />
          </TouchableOpacity>
          <View style={{ width: 64 }} />
        </View>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.heading}>Chụp Đổ Dầu &amp; Gửi Kế Toán</Text>
      <Text style={styles.sub}>Chụp trực tiếp 2 ảnh, tự động đóng dấu ngày giờ + GPS chống gian lận.</Text>

      <View style={styles.card}>
        <Text style={styles.label}>Mã cây xăng (Station ID từ Web Dashboard)</Text>
        <TextInput
          style={styles.input}
          value={stationId}
          onChangeText={setStationId}
          placeholder="Dán ID cây xăng..."
        />
        <Text style={styles.label}>Tên cây xăng (in lên Timemark)</Text>
        <TextInput style={styles.input} value={stationName} onChangeText={setStationName} />
        <Text style={styles.label}>Tên tài xế</Text>
        <TextInput style={styles.input} value={driverName} onChangeText={setDriverName} />
        <Text style={styles.label}>Địa chỉ Server CV-AI Tự Build (0 API Key, VD: https://xxx.trycloudflare.com)</Text>
        <TextInput
          style={styles.input}
          value={cvEngineUrl}
          onChangeText={setCvEngineUrl}
          autoCapitalize="none"
          placeholder="https://..."
        />
        <Text style={styles.label}>Hoặc Gemini API Key (chỉ cần nếu không dùng Server CV-AI tự build)</Text>
        <TextInput
          style={styles.input}
          value={geminiKey}
          onChangeText={setGeminiKey}
          secureTextEntry
          placeholder="AIza..."
        />
        <Text style={styles.label}>Firebase ID Token (nếu test nhanh chưa cấu hình Google Sign-In Native)</Text>
        <TextInput
          style={styles.input}
          value={idTokenInput}
          onChangeText={setIdTokenInput}
          secureTextEntry
          placeholder="Token xác thực..."
        />
      </View>

      <View style={styles.photoGrid}>
        <View style={styles.photoBox}>
          <Text style={styles.stepTag}>Bước 1: Biển số xe</Text>
          {plateBase64 ? (
            <Image source={{ uri: plateBase64 }} style={styles.previewImg} />
          ) : (
            <View style={styles.emptyPreview}>
              <Text style={styles.emptyText}>Chưa chụp</Text>
            </View>
          )}
          <TouchableOpacity style={styles.camBtn} onPress={() => openStepCamera('capture_plate')}>
            <Text style={styles.camBtnText}>Chụp Biển Số</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.photoBox}>
          <Text style={styles.stepTag}>Bước 2: Cây dầu</Text>
          {pumpBase64 ? (
            <Image source={{ uri: pumpBase64 }} style={styles.previewImg} />
          ) : (
            <View style={styles.emptyPreview}>
              <Text style={styles.emptyText}>Chưa chụp</Text>
            </View>
          )}
          <TouchableOpacity style={styles.camBtn} onPress={() => openStepCamera('capture_pump')}>
            <Text style={styles.camBtnText}>Chụp Cây Dầu</Text>
          </TouchableOpacity>
        </View>
      </View>

      <TouchableOpacity
        style={[styles.submitBtn, submitting && { opacity: 0.6 }]}
        disabled={submitting}
        onPress={handleSendToServer}
      >
        {submitting ? (
          <ActivityIndicator color="#ffffff" />
        ) : (
          <Text style={styles.submitText}>Gửi AI Nhận Diện &amp; Trừ Quỹ</Text>
        )}
      </TouchableOpacity>

      {resultSummary ? (
        <View style={styles.resultBox}>
          <Text style={styles.resultText}>{resultSummary}</Text>
        </View>
      ) : null}

      {/* Khung render ẩn để đóng dấu Timemark dính lên ảnh */}
      {rawCaptureUri && pendingStampType ? (
        <View style={styles.hiddenStamp}>
          <TimemarkStamp
            ref={stampRef}
            imageUri={rawCaptureUri}
            label={pendingStampType === 'plate' ? 'Biển số xe' : 'Đồng hồ trụ bơm'}
            stationName={stationName}
            driverName={driverName}
            timestampText={timestampText}
            gpsText={gpsText}
          />
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 16, paddingBottom: 48, gap: 14 },
  heading: { fontSize: 20, fontWeight: '800', color: '#0f172a' },
  sub: { fontSize: 13, color: '#64748b' },
  card: { backgroundColor: '#ffffff', borderRadius: 14, padding: 14, borderWidth: 1, borderColor: '#e2e8f0', gap: 8 },
  label: { fontSize: 12, fontWeight: '700', color: '#475569' },
  input: { borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 14, backgroundColor: '#ffffff' },
  photoGrid: { flexDirection: 'row', gap: 10 },
  photoBox: { flex: 1, backgroundColor: '#ffffff', borderRadius: 14, padding: 10, borderWidth: 1, borderColor: '#e2e8f0', gap: 8 },
  stepTag: { fontSize: 12, fontWeight: '700', color: '#059669' },
  previewImg: { width: '100%', height: 120, borderRadius: 10, backgroundColor: '#0f172a' },
  emptyPreview: { width: '100%', height: 120, borderRadius: 10, backgroundColor: '#0f172a', alignItems: 'center', justifyContent: 'center' },
  emptyText: { color: '#94a3b8', fontSize: 12 },
  camBtn: { backgroundColor: '#0f172a', borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  camBtnText: { color: '#34d399', fontWeight: '700', fontSize: 13 },
  submitBtn: { backgroundColor: '#059669', borderRadius: 14, paddingVertical: 15, alignItems: 'center' },
  submitText: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
  resultBox: { backgroundColor: '#ecfdf5', borderWidth: 1, borderColor: '#a7f3d0', borderRadius: 12, padding: 14 },
  resultText: { color: '#065f46', fontSize: 13, fontWeight: '600', lineHeight: 20 },
  cameraContainer: { flex: 1, backgroundColor: '#000000' },
  overlayWrap: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  overlayTitle: { color: '#34d399', fontSize: 14, fontWeight: '800', backgroundColor: 'rgba(0,0,0,0.65)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  greenBox: { width: '88%', height: 220, borderWidth: 3, borderColor: '#34d399', borderRadius: 14 },
  overlaySub: { color: '#ffffff', fontSize: 12, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 },
  shutterRow: { position: 'absolute', bottom: 36, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around' },
  cancelBtn: { width: 64, paddingVertical: 10, alignItems: 'center', backgroundColor: 'rgba(15,23,42,0.8)', borderRadius: 10 },
  cancelText: { color: '#ffffff', fontWeight: '700' },
  shutterBtn: { width: 74, height: 74, borderRadius: 37, borderWidth: 4, borderColor: '#34d399', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' },
  shutterInner: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#059669' },
  hiddenStamp: { position: 'absolute', left: -9999, top: -9999 },
});

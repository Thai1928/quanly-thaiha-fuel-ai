import React, { forwardRef } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

export interface TimemarkStampProps {
  imageUri: string;
  label: string;
  stationName: string;
  driverName: string;
  timestampText: string;
  gpsText: string;
}

/**
 * Component hiển thị ảnh gốc kèm thanh Timemark nền đen mờ ở góc dưới.
 * Dùng cùng `captureRef(ref, { format: 'jpg', quality: 0.7 })` từ react-native-view-shot
 * để in chết chữ Timemark thành 1 file JPEG mới gửi về hệ thống.
 */
export const TimemarkStamp = forwardRef<View, TimemarkStampProps>(
  ({ imageUri, label, stationName, driverName, timestampText, gpsText }, ref) => {
    return (
      <View ref={ref} collapsable={false} style={styles.container}>
        <Image source={{ uri: imageUri }} style={styles.image} resizeMode="cover" />
        <View style={styles.bar}>
          <View style={styles.accentLine} />
          <View style={styles.textWrap}>
            <Text style={styles.title}>TIMEMARK • {label.toUpperCase()}</Text>
            <Text style={styles.mainLine}>
              {timestampText} | {stationName}
            </Text>
            <Text style={styles.subLine}>
              Tài xế: {driverName} • GPS: {gpsText}
            </Text>
          </View>
        </View>
      </View>
    );
  }
);

TimemarkStamp.displayName = 'TimemarkStamp';

const styles = StyleSheet.create({
  container: {
    width: 800,
    height: 600,
    backgroundColor: '#0f172a',
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
    flexDirection: 'row',
    paddingVertical: 12,
    paddingRight: 16,
  },
  accentLine: {
    width: 6,
    backgroundColor: '#10b981',
    marginRight: 12,
  },
  textWrap: {
    flex: 1,
    gap: 3,
  },
  title: {
    color: '#34d399',
    fontSize: 15,
    fontWeight: '700',
  },
  mainLine: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  subLine: {
    color: '#cbd5e1',
    fontSize: 12,
  },
});

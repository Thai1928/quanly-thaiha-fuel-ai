import { initializeApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

export const firebaseConfig = {
  apiKey: 'AIzaSyBQ4zZCvMlbCSo-r2dRP1lEdD4GT4Uzo-M',
  appId: '1:813304775034:web:08436476aa5f12edfc16c3',
  authDomain: 'acquired-copilot-83zd3.firebaseapp.com',
  messagingSenderId: '813304775034',
  projectId: 'acquired-copilot-83zd3',
  storageBucket: 'acquired-copilot-83zd3.firebasestorage.app',
  firestoreDatabaseId: 'fuel-fleet-db',
};

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL || 'https://quanly-thaiha.cloud.run';

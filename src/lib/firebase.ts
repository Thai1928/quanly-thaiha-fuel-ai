import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: { providerId?: string | null; email?: string | null }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const u = auth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid,
      email: u?.email,
      emailVerified: u?.emailVerified,
      isAnonymous: u?.isAnonymous,
      tenantId: u?.tenantId,
      providerInfo:
        u?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface SignInResult {
  user: ReturnType<typeof getAuth>['currentUser'];
  needsExternalBrowser?: boolean;
  standaloneUrl?: string;
  errorMessage?: string;
}

export async function signInWithGooglePopup(): Promise<SignInResult> {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return { user: null };
  }

  try {
    const cred = await signInWithPopup(auth, googleProvider);
    return { user: cred.user };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    const isEmbedded = window.self !== window.top;
    if (
      isEmbedded ||
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain'
    ) {
      return {
        user: null,
        needsExternalBrowser: true,
        standaloneUrl: standaloneUrl.toString(),
        errorMessage:
          code === 'auth/unauthorized-domain'
            ? 'Tên miền đang cập nhật quyền đăng nhập (chờ ~30–60 giây rồi tải lại trang) hoặc mở trên tab trình duyệt độc lập.'
            : 'Trình duyệt chặn cửa sổ đăng nhập Google. Vui lòng bấm nút mở trên tab trình duyệt mới bên dưới.',
      };
    }
    return {
      user: null,
      errorMessage: err instanceof Error ? err.message : 'Đăng nhập Google thất bại.',
    };
  }
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

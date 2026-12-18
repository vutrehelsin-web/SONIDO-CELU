import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { PersistentAudioRoom, SourceType, StreamStatus } from '../types';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Verificá tu configuración de Firebase.');
    }
  }
}
void testConnection();

export const ROOM_CODE_PATTERN = /^[A-Z0-9-]{4,24}$/;
export const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export function sanitizeRoomCode(input: string): string {
  const cleaned = input
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 24);
  return cleaned;
}

export async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  await upsertUserProfile(cred.user);
  return cred.user;
}

export async function signOutUser() {
  await signOut(auth);
}

export async function upsertUserProfile(user: User) {
  if (!user.emailVerified || !user.email) return;
  const userPath = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const existingSnap = await getDoc(ref);
    const displayName = (user.displayName || user.email.split('@')[0] || 'Usuario').slice(0, 120);
    const photoURL = user.photoURL ? user.photoURL.slice(0, 512) : undefined;

    if (!existingSnap.exists()) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        email: user.email.slice(0, 254),
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoURL) payload.photoURL = photoURL;
      await setDoc(ref, payload);
    } else {
      const payload: Record<string, unknown> = {
        displayName,
        updatedAt: serverTimestamp(),
      };
      if (photoURL) payload.photoURL = photoURL;
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function listUserRooms(uid: string): Promise<PersistentAudioRoom[]> {
  if (!VALID_ID_PATTERN.test(uid)) return [];
  const path = 'audioRooms';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PersistentAudioRoom, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createOrSaveRoom(
  user: User,
  room: {
    id?: string;
    name: string;
    code: string;
    sourceType: SourceType;
    sampleRate: 24000 | 44100 | 48000;
    channels: 1 | 2;
    bufferMs: number;
    gain: number;
    isActive: boolean;
    keepAliveEnabled: boolean;
    supabaseSync: boolean;
  },
): Promise<PersistentAudioRoom> {
  const code = sanitizeRoomCode(room.code);
  if (!ROOM_CODE_PATTERN.test(code)) {
    throw new Error('El código de sala debe tener entre 4 y 24 caracteres (A-Z, 0-9 o guión).');
  }
  const roomId = room.id && VALID_ID_PATTERN.test(room.id) ? room.id : `room_${code.toLowerCase()}`;
  const path = `audioRooms/${roomId}`;
  const ref = doc(db, 'audioRooms', roomId);

  try {
    const existingSnap = await getDoc(ref);
    const boundedBuffer = Math.max(40, Math.min(1000, Math.round(room.bufferMs)));
    const boundedGain = Math.max(0, Math.min(2, Number(room.gain.toFixed(2))));
    const trimmedName = room.name.trim().slice(0, 80) || `Sala ${code}`;

    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ownerId: user.uid,
        name: trimmedName,
        code,
        sourceType: room.sourceType,
        sampleRate: room.sampleRate,
        channels: room.channels,
        bufferMs: boundedBuffer,
        gain: boundedGain,
        isActive: room.isActive,
        keepAliveEnabled: room.keepAliveEnabled,
        supabaseSync: room.supabaseSync,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: trimmedName,
        sourceType: room.sourceType,
        sampleRate: room.sampleRate,
        channels: room.channels,
        bufferMs: boundedBuffer,
        gain: boundedGain,
        isActive: room.isActive,
        keepAliveEnabled: room.keepAliveEnabled,
        supabaseSync: room.supabaseSync,
        updatedAt: serverTimestamp(),
      });
    }

    return {
      id: roomId,
      ownerId: user.uid,
      name: trimmedName,
      code,
      sourceType: room.sourceType,
      sampleRate: room.sampleRate,
      channels: room.channels,
      bufferMs: boundedBuffer,
      gain: boundedGain,
      isActive: room.isActive,
      keepAliveEnabled: room.keepAliveEnabled,
      supabaseSync: room.supabaseSync,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeUserRoom(roomId: string) {
  if (!VALID_ID_PATTERN.test(roomId)) return;
  const path = `audioRooms/${roomId}`;
  try {
    await deleteDoc(doc(db, 'audioRooms', roomId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function logStreamStateToFirestore(
  user: User,
  roomId: string,
  payload: {
    roomCode: string;
    status: StreamStatus;
    sourceLabel: string;
    sampleRate: 24000 | 44100 | 48000;
    channels: 1 | 2;
    bufferMs: number;
    peakDb: number;
    activeReceivers: number;
    errorMessage?: string;
  },
) {
  if (!user.emailVerified || !VALID_ID_PATTERN.test(roomId)) return;
  const stateId = `st_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `audioRooms/${roomId}/states/${stateId}`;
  try {
    const docPayload: Record<string, unknown> = {
      ownerId: user.uid,
      roomCode: sanitizeRoomCode(payload.roomCode),
      status: payload.status,
      sourceLabel: (payload.sourceLabel || 'Audio HDMI / Sistema').slice(0, 120),
      sampleRate: payload.sampleRate,
      channels: payload.channels,
      bufferMs: Math.max(40, Math.min(1000, Math.round(payload.bufferMs))),
      peakDb: Math.max(-120, Math.min(12, Number(payload.peakDb.toFixed(1)))),
      activeReceivers: Math.max(0, Math.min(500, Math.round(payload.activeReceivers))),
      recordedAt: serverTimestamp(),
    };
    if (payload.errorMessage) {
      docPayload.errorMessage = payload.errorMessage.slice(0, 240);
    }
    await setDoc(doc(db, 'audioRooms', roomId, 'states', stateId), docPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function upsertDeviceToFirestore(
  user: User,
  roomId: string,
  payload: {
    roomCode: string;
    clientId: string;
    role: 'sender' | 'receiver';
    deviceLabel: string;
    browserInfo: string;
    bluetoothReady: boolean;
    wakeLockActive: boolean;
    connectionState: 'connected' | 'reconnecting' | 'disconnected';
  },
) {
  if (!user.emailVerified || !VALID_ID_PATTERN.test(roomId)) return;
  const safeClientId = payload.clientId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!VALID_ID_PATTERN.test(safeClientId)) return;
  const path = `audioRooms/${roomId}/devices/${safeClientId}`;
  const ref = doc(db, 'audioRooms', roomId, 'devices', safeClientId);
  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        ownerId: user.uid,
        roomCode: sanitizeRoomCode(payload.roomCode),
        clientId: safeClientId,
        role: payload.role,
        deviceLabel: payload.deviceLabel.slice(0, 120),
        browserInfo: payload.browserInfo.slice(0, 160),
        bluetoothReady: payload.bluetoothReady,
        wakeLockActive: payload.wakeLockActive,
        connectionState: payload.connectionState,
        lastSeenAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        deviceLabel: payload.deviceLabel.slice(0, 120),
        browserInfo: payload.browserInfo.slice(0, 160),
        bluetoothReady: payload.bluetoothReady,
        wakeLockActive: payload.wakeLockActive,
        connectionState: payload.connectionState,
        lastSeenAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

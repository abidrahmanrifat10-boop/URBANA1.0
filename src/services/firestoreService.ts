import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { User, signInWithPopup, signOut } from 'firebase/auth';
import {
  AREAS,
  AreaName,
  CITY_CATEGORIES,
  CityCategory,
  CityReport,
  PriorityLevel,
  WASTE_TYPES,
  WasteRecord,
  WasteType,
} from '../engine/urbanaEngine';
import {
  OperationType,
  SOLE_ADMIN_EMAIL,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
} from '../firebase';
import { AccountStatus, AuditEntry, AuthUser, SystemSettings, UserRole } from './authClient';

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function clampText(value: string, maxLen: number, fallback = ''): string {
  const cleaned = value.replace(/\|/g, '/').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

function clampPriority(p: number): PriorityLevel {
  if (p <= 1) return 1;
  if (p === 2) return 2;
  if (p === 3) return 3;
  return 4;
}

function normalizeArea(area: string): AreaName {
  return (AREAS as readonly string[]).includes(area) ? (area as AreaName) : 'Shaheb Bazar';
}

function normalizeCategory(cat: string): CityCategory {
  return (CITY_CATEGORIES as readonly string[]).includes(cat) ? (cat as CityCategory) : 'Other';
}

function normalizeWasteType(wt: string): WasteType {
  return (WASTE_TYPES as readonly string[]).includes(wt) ? (wt as WasteType) : 'Mixed';
}

function formatTs(ts: unknown): string {
  if (ts instanceof Timestamp) return ts.toDate().toISOString();
  return new Date().toISOString();
}

export function isSoleAdminEmail(email?: string | null, emailVerified?: boolean): boolean {
  return Boolean(emailVerified && email?.toLowerCase() === SOLE_ADMIN_EMAIL);
}

// ---------------- FIREBASE GOOGLE SIGN-IN ----------------

export async function signInWithGoogleAccount(): Promise<{ firebaseUser: User; profile: AuthUser }> {
  const result = await signInWithPopup(auth, googleProvider);
  const profile = await upsertUserProfile(result.user);
  return { firebaseUser: result.user, profile };
}

export async function signOutFirebaseAccount(): Promise<void> {
  await signOut(auth);
}

// ---------------- USER PROFILES (/users/{uid}) ----------------

export async function upsertUserProfile(user: User): Promise<AuthUser> {
  if (!VALID_ID_RE.test(user.uid)) {
    throw new Error('Invalid user identifier.');
  }
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const role: UserRole = isSoleAdminEmail(user.email, user.emailVerified) ? 'Admin' : 'Customer';
  const displayName = clampText(user.displayName || user.email?.split('@')[0] || 'Citizen', 60, 'Citizen');
  const email = clampText(user.email || '', 120, 'user@example.com');

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        email,
        role,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        id: user.uid,
        name: displayName,
        email,
        role,
        status: 'active',
        createdAt: new Date().toISOString(),
      };
    }

    const data = snap.data();
    const existingRole: UserRole =
      role === 'Admin' ? 'Admin' : data.role === 'Admin' ? 'Admin' : 'Customer';
    const existingStatus: AccountStatus =
      existingRole === 'Admin' ? 'active' : data.status === 'suspended' ? 'suspended' : 'active';

    if (existingStatus === 'suspended') {
      await signOut(auth);
      throw new Error('Your customer account has been suspended.');
    }

    if (data.displayName !== displayName) {
      await updateDoc(ref, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    }

    return {
      id: user.uid,
      name: String(data.displayName || displayName),
      email: String(data.email || email),
      role: existingRole,
      status: existingStatus,
      createdAt: formatTs(data.createdAt),
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes('suspended')) {
      throw err;
    }
    return handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function listFirestoreUsers(): Promise<AuthUser[]> {
  const path = 'users';
  try {
    const snap = await getDocs(collection(db, path));
    return snap.docs.map((d) => {
      const data = d.data();
      const role: UserRole = data.role === 'Admin' ? 'Admin' : 'Customer';
      return {
        id: d.id,
        name: String(data.displayName || 'User'),
        email: String(data.email || ''),
        role,
        status: role === 'Admin' ? 'active' : data.status === 'suspended' ? 'suspended' : 'active',
        createdAt: formatTs(data.createdAt),
      };
    });
  } catch (err) {
    return handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function setFirestoreUserStatus(userId: string, status: AccountStatus): Promise<void> {
  const path = `users/${userId}`;
  try {
    await updateDoc(doc(db, 'users', userId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeFirestoreUser(userId: string): Promise<void> {
  const path = `users/${userId}`;
  try {
    await deleteDoc(doc(db, 'users', userId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------- CITY REPORTS (/cityReports) ----------------

export function subscribeCityReports(
  uid: string,
  isAdmin: boolean,
  onData: (reports: CityReport[]) => void,
): Unsubscribe {
  const path = 'cityReports';
  const q = isAdmin
    ? query(collection(db, path))
    : query(collection(db, path), where('ownerUid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const list: CityReport[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: Number(data.numericId) || 1001,
            area: normalizeArea(String(data.area || '')),
            category: normalizeCategory(String(data.category || '')),
            description: String(data.description || ''),
            priority: clampPriority(Number(data.priority) || 2),
            resolved: Boolean(data.resolved),
            submittedBy: String(data.submittedBy || 'Citizen'),
            ownerEmail: undefined,
            createdAt: String(data.createdDateLabel || ''),
            ownerUid: String(data.ownerUid || ''),
          };
        })
        .sort((a, b) => a.id - b.id);
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function createCityReportDoc(
  ownerUid: string,
  submittedBy: string,
  report: CityReport,
): Promise<void> {
  const docId = `rep_${report.id}`;
  const path = `cityReports/${docId}`;
  try {
    await setDoc(doc(db, 'cityReports', docId), {
      numericId: Math.max(1, Math.min(9999999, Math.trunc(report.id))),
      ownerUid,
      submittedBy: clampText(submittedBy, 60, 'Citizen'),
      area: normalizeArea(report.area),
      category: normalizeCategory(report.category),
      description: clampText(report.description, 240, 'City report'),
      priority: clampPriority(report.priority),
      resolved: Boolean(report.resolved),
      createdDateLabel: clampText(report.createdAt || new Date().toLocaleDateString('en-GB'), 24, 'Today'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCityReportResolvedDoc(reportId: number, resolved: boolean): Promise<void> {
  const docId = `rep_${reportId}`;
  const path = `cityReports/${docId}`;
  try {
    await updateDoc(doc(db, 'cityReports', docId), {
      resolved,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCityReportDetailsDoc(
  reportId: number,
  description: string,
  priority: PriorityLevel,
): Promise<void> {
  const docId = `rep_${reportId}`;
  const path = `cityReports/${docId}`;
  try {
    await updateDoc(doc(db, 'cityReports', docId), {
      description: clampText(description, 240, 'City report'),
      priority: clampPriority(priority),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCityReportDoc(reportId: number): Promise<void> {
  const docId = `rep_${reportId}`;
  const path = `cityReports/${docId}`;
  try {
    await deleteDoc(doc(db, 'cityReports', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------- WASTE RECORDS (/wasteRecords) ----------------

export function subscribeWasteRecords(
  uid: string,
  isAdmin: boolean,
  onData: (records: WasteRecord[]) => void,
): Unsubscribe {
  const path = 'wasteRecords';
  const q = isAdmin
    ? query(collection(db, path))
    : query(collection(db, path), where('ownerUid', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const list: WasteRecord[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: Number(data.numericId) || 5001,
            area: normalizeArea(String(data.area || '')),
            wasteType: normalizeWasteType(String(data.wasteType || '')),
            amountKg: Math.max(1, Math.min(100000, Math.trunc(Number(data.amountKg) || 100))),
            urgency: clampPriority(Number(data.urgency) || 2),
            notes: String(data.notes || ''),
            collected: Boolean(data.collected),
            submittedBy: String(data.submittedBy || 'Citizen'),
            ownerUid: String(data.ownerUid || ''),
            createdAt: String(data.createdDateLabel || ''),
          };
        })
        .sort((a, b) => a.id - b.id);
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function createWasteRecordDoc(
  ownerUid: string,
  submittedBy: string,
  record: WasteRecord,
): Promise<void> {
  const docId = `waste_${record.id}`;
  const path = `wasteRecords/${docId}`;
  try {
    await setDoc(doc(db, 'wasteRecords', docId), {
      numericId: Math.max(1, Math.min(9999999, Math.trunc(record.id))),
      ownerUid,
      submittedBy: clampText(submittedBy, 60, 'Citizen'),
      area: normalizeArea(record.area),
      wasteType: normalizeWasteType(record.wasteType),
      amountKg: Math.max(1, Math.min(100000, Math.trunc(record.amountKg))),
      urgency: clampPriority(record.urgency),
      notes: clampText(record.notes || '', 240, ''),
      collected: Boolean(record.collected),
      createdDateLabel: clampText(record.createdAt || new Date().toLocaleDateString('en-GB'), 24, 'Today'),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateWasteCollectedDoc(recordId: number, collected: boolean): Promise<void> {
  const docId = `waste_${recordId}`;
  const path = `wasteRecords/${docId}`;
  try {
    await updateDoc(doc(db, 'wasteRecords', docId), {
      collected,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateWasteDetailsDoc(
  recordId: number,
  amountKg: number,
  urgency: PriorityLevel,
  notes: string,
): Promise<void> {
  const docId = `waste_${recordId}`;
  const path = `wasteRecords/${docId}`;
  try {
    await updateDoc(doc(db, 'wasteRecords', docId), {
      amountKg: Math.max(1, Math.min(100000, Math.trunc(amountKg))),
      urgency: clampPriority(urgency),
      notes: clampText(notes, 240, ''),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteWasteRecordDoc(recordId: number): Promise<void> {
  const docId = `waste_${recordId}`;
  const path = `wasteRecords/${docId}`;
  try {
    await deleteDoc(doc(db, 'wasteRecords', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------- ROAD LINKS (/roadLinks) ----------------

export interface RoadLinkItem {
  a: number;
  b: number;
  km: number;
}

export function subscribeRoadLinks(onData: (links: RoadLinkItem[]) => void): Unsubscribe {
  const path = 'roadLinks';
  const q = query(collection(db, path), where('visibility', '==', 'public'));
  return onSnapshot(
    q,
    (snapshot) => {
      const links = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          a: Number(data.areaA),
          b: Number(data.areaB),
          km: Number(data.km),
        };
      });
      onData(links);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function saveRoadLinkDoc(
  adminUid: string,
  a: number,
  b: number,
  km: number,
): Promise<void> {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const docId = `road_${lo}_${hi}`;
  const path = `roadLinks/${docId}`;
  const ref = doc(db, 'roadLinks', docId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        km: Math.max(1, Math.min(10000, Math.trunc(km))),
        updatedByUid: adminUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        areaA: lo,
        areaB: hi,
        km: Math.max(1, Math.min(10000, Math.trunc(km))),
        visibility: 'public',
        updatedByUid: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteRoadLinkDoc(a: number, b: number): Promise<void> {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const docId = `road_${lo}_${hi}`;
  const path = `roadLinks/${docId}`;
  try {
    await deleteDoc(doc(db, 'roadLinks', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ---------------- SYSTEM CONFIG (/systemConfig/global) ----------------

export function subscribeSystemConfig(onData: (settings: SystemSettings) => void): Unsubscribe {
  const path = 'systemConfig/global';
  return onSnapshot(
    doc(db, 'systemConfig', 'global'),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      onData({
        intakeOpen: typeof d.intakeOpen === 'boolean' ? d.intakeOpen : true,
        autoEscalateCritical:
          typeof d.autoEscalateCritical === 'boolean' ? d.autoEscalateCritical : true,
        maintenanceBanner: String(d.maintenanceBanner || ''),
        updatedBy: String(d.updatedBy || 'System'),
        updatedAt: formatTs(d.updatedAt),
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    },
  );
}

export async function saveSystemConfigDoc(settings: SystemSettings): Promise<void> {
  const path = 'systemConfig/global';
  const ref = doc(db, 'systemConfig', 'global');
  try {
    const snap = await getDoc(ref);
    const payload = {
      visibility: 'public',
      intakeOpen: Boolean(settings.intakeOpen),
      autoEscalateCritical: Boolean(settings.autoEscalateCritical),
      maintenanceBanner: clampText(settings.maintenanceBanner || '', 180, ''),
      updatedBy: clampText(settings.updatedBy || 'Abid Rahman', 60, 'Abid Rahman'),
      updatedAt: serverTimestamp(),
    };
    if (snap.exists()) {
      await updateDoc(ref, {
        intakeOpen: payload.intakeOpen,
        autoEscalateCritical: payload.autoEscalateCritical,
        maintenanceBanner: payload.maintenanceBanner,
        updatedBy: payload.updatedBy,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ---------------- AUDIT LOGS (/auditLogs) ----------------

export function subscribeAuditLogs(onData: (entries: AuditEntry[]) => void): Unsubscribe {
  const path = 'auditLogs';
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(60));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: AuditEntry[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          actor: String(data.actorName || 'Admin'),
          action: String(data.action || ''),
          target: String(data.target || ''),
          timestamp: formatTs(data.createdAt),
        };
      });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function appendAuditLogDoc(
  actorUid: string,
  actorName: string,
  action: string,
  target: string,
): Promise<void> {
  const logId = `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `auditLogs/${logId}`;
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      actorUid,
      actorName: clampText(actorName, 60, 'Admin'),
      action: clampText(action, 80, 'Action'),
      target: clampText(target, 120, 'System'),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

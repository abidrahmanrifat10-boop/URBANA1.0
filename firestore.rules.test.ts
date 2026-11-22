/**
 * Verification matrix for URBANA Firestore Security Rules against the Dirty Dozen payloads.
 * Intended for verification against Firebase Rules Emulator / static audit.
 */

export interface SecurityTestCase {
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED' | 'ALLOW';
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: SecurityTestCase[] = [
  {
    name: '1. Self-promotion to Admin on user creation',
    collection: 'users/user_attacker',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      uid: 'user_attacker',
      displayName: 'Mallory',
      email: 'mallory@example.com',
      role: 'Admin',
      status: 'active',
    },
  },
  {
    name: '2. Unverified email spoofing sole Admin',
    collection: 'systemConfig/global',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Ghost field shadow payload on cityReports',
    collection: 'cityReports/rep_ghost',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: {
      numericId: 1099,
      ownerUid: 'user_a',
      submittedBy: 'Alice',
      area: 'Shaheb Bazar',
      category: 'Traffic',
      description: 'Test',
      priority: 2,
      resolved: false,
      createdDateLabel: '22/11/2026',
      shadowAdminFlag: true,
    },
  },
  {
    name: '4. Oversized / invalid characters in document ID',
    collection: 'cityReports/' + 'x'.repeat(160),
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Cross-owner report spoofing',
    collection: 'cityReports/rep_spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { ownerUid: 'victim_uid' },
  },
  {
    name: '6. Customer creating pre-resolved report',
    collection: 'cityReports/rep_preresolved',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { resolved: true },
  },
  {
    name: '7. Customer deleting already-resolved report',
    collection: 'cityReports/rep_done',
    operation: 'delete',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Non-admin blanket list query on users PII',
    collection: 'users',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Forged client timestamp on wasteRecords',
    collection: 'wasteRecords/w_forged_time',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Out-of-bounds waste weight > 100000 kg',
    collection: 'wasteRecords/w_overflow',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { amountKg: 500000 },
  },
  {
    name: '11. Non-admin modifying roadLinks graph',
    collection: 'roadLinks/road_0_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Deleting or updating immutable auditLogs',
    collection: 'auditLogs/audit_1',
    operation: 'delete',
    expected: 'PERMISSION_DENIED',
  },
];

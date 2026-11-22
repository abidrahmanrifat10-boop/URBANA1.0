# URBANA Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Single-Admin Sovereignty**: Only the verified sole administrator (`abidrahmanrifat10@gmail.com` with `email_verified == true` or explicit `/admins/{uid}` marker) can read other users' PII, resolve/collect/modify civic or waste records, update city road links, modify `systemConfig`, or view/append `auditLogs`.
2. **Self-Role Escalation Prevention**: On `/users/{userId}` creation, non-admins can ONLY create profiles with `role == 'Customer'`, `status == 'active'`, `uid == request.auth.uid`, and server timestamps. Non-admins cannot mutate `role`, `status`, `uid`, or `createdAt` on update.
3. **PII Isolation**: `email` only lives inside `/users/{userId}` and `/admins/{adminId}` and is strictly readable only by the document owner or verified Admin. Public/customer-owned civic docs (`cityReports`, `wasteRecords`) never store emails.
4. **Owner-Scoped Queries**: `allow list` on `cityReports` and `wasteRecords` explicitly enforces `isAdmin() || resource.data.ownerUid == request.auth.uid`.
5. **Immutable Audit Trail**: `auditLogs` is strictly Admin-only create/read; update and delete are unconditionally denied.
6. **Terminal State Protection**: Customers can only create `cityReports` with `resolved: false` and `wasteRecords` with `collected: false`, and can only delete their own items while unresolved/uncollected.

## 2. "Dirty Dozen" Adversarial Payloads
1. **Self-Promotion on Sign-Up**: `/users/attacker` create with `role: 'Admin'` -> **DENIED**.
2. **Spoofed Admin Email (Unverified)**: Write with `request.auth.token.email == 'abidrahmanrifat10@gmail.com'` and `email_verified: false` -> **DENIED**.
3. **Ghost Field Injection (Shadow Update)**: `/cityReports/rep_1` create/update with extra `adminApproved: true` key -> **DENIED** by `hasOnly`.
4. **Oversized ID Poisoning**: `/cityReports/<200-char-invalid-id>` -> **DENIED** by `isValidId`.
5. **Cross-Owner Report Forgery**: User A creating `/cityReports/rep_2` with `ownerUid: 'userB'` -> **DENIED**.
6. **Customer Premature Resolution**: Customer creating `/cityReports/rep_3` with `resolved: true` -> **DENIED**.
7. **Customer Deleting Completed Ticket**: User A deleting their `/cityReports/rep_4` where `resolved: true` -> **DENIED**.
8. **Blanket User Directory Scraping**: Non-admin running `list` on `/users` -> **DENIED**.
9. **Client Timestamp Forgery**: Creating `/wasteRecords/w_1` with backdated `createdAt` (`!= request.time`) -> **DENIED**.
10. **Invalid Area / Out-of-Range Weight**: `/wasteRecords/w_2` with `amountKg: 999999` or `area: 'Unknown'` -> **DENIED**.
11. **Non-Admin Road Graph Mutation**: Customer writing `/roadLinks/0_1` -> **DENIED**.
12. **Audit Trail Tampering**: Even Admin attempting `update` or `delete` on `/auditLogs/log_1` -> **DENIED**.

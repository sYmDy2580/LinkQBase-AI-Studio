# LinkQBase Security Specification (Payload-First TDD)

## 1. Data Invariants
1. **Identity & Privilege Integrity**: Users cannot self-assign `role: "admin"` or `role: "staff"` on `/users/{userId}` creation or update; only the verified bootstrapped admin (`daveinfinitz@gmail.com`) or an existing `/admins/{uid}` record can manage organizations, service points, and staff assignments.
2. **Unique Active Ticket Lock**: A customer cannot hold two concurrent active tickets (`waiting`, `called`, `serving`) in the same `servicePointId`, enforced atomically via `/activeTicketLocks/{servicePointId}_{customerId}` paired with `existsAfter()` / `getAfter()` checks.
3. **Sequential Ticket Integrity**: Every ticket created at a service point must carry a positive integer `sequenceNumber` matching the post-transaction `lastSequenceNumber` on `/servicePoints/{servicePointId}`, and `staffUids`/`adminUids` must match the parent service point.
4. **Terminal State Locking**: Once a ticket transitions to `completed`, `skipped`, or `cancelled`, non-admin clients cannot mutate its status or fields.
5. **PII Isolation & Query Enforcement**: `/users/{userId}` containing email PII is readable only by the profile owner or admins. Every `allow list` rule evaluates `resource.data` directly without `get()` or `exists()`.
6. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps must equal `request.time`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Self-Admin Privilege Escalation**: User creates `/users/{uid}` with `role: "admin"`. Expected: `PERMISSION_DENIED`.
2. **Role Mutation Shadow Update**: Customer updates `/users/{uid}` changing `role` from `"customer"` to `"staff"`. Expected: `PERMISSION_DENIED`.
3. **Email Spoofing Admin Bypass**: Token has `email: "daveinfinitz@gmail.com"` with `email_verified: false`. Expected: `PERMISSION_DENIED`.
4. **Cross-User PII Read**: Authenticated customer reads `/users/{otherUid}`. Expected: `PERMISSION_DENIED`.
5. **Blanket Ticket Scrape**: Customer lists `/tickets` without filtering `customerId == uid`. Expected: `PERMISSION_DENIED`.
6. **ID Poisoning**: Document ID contains 1500 characters or illegal path characters (`../admin`). Expected: `PERMISSION_DENIED`.
7. **Shadow Field Injection**: Ticket creation includes ghost field `isPriorityVip: true`. Expected: `PERMISSION_DENIED`.
8. **Duplicate Active Ticket Bypass**: Customer creates a ticket using another user's `customerId` or mismatched lock ID. Expected: `PERMISSION_DENIED`.
9. **Orphan Service Point Ticket**: Ticket references a non-existent `servicePointId`. Expected: `PERMISSION_DENIED`.
10. **Terminal State Resurrection**: Customer or staff attempts to revert a `completed` ticket back to `waiting`. Expected: `PERMISSION_DENIED`.
11. **Timestamp Forgery**: Client submits `createdAt` backdated by 30 days (`!= request.time`). Expected: `PERMISSION_DENIED`.
12. **Unauthorized Queue Pause**: Customer attempts to update `/servicePoints/{spId}` setting `status: "paused"`. Expected: `PERMISSION_DENIED`.

# Phase 03 · 01 — Identity and authorization architecture

Audited revision: `091cdaf` on `fix/bugs-and-misc-improvements`, plus the uncommitted Phase 02 working tree and this
phase's changes (2026-12-15). Section 05 of the original audit (`docs/audits/PHOENIX_05_AUTH_RBAC_RESULTS.md`,
commit `39bca8a`) already fixed most of PHX-012…019; this phase re-verified it and closed the gaps listed in
[10-PHASE-03-COMPLETION-REPORT.md](10-PHASE-03-COMPLETION-REPORT.md).

## Who is who (source of truth)

| Concept | Stored in | Notes |
|---|---|---|
| Global user | `users` | One person, any number of memberships |
| Sign-in identities | `user_auth_methods`, `oauth_accounts` (Google) | Phone + OTP is primary; Google links to an existing user only through an explicit link challenge |
| Organization membership | `organization_memberships` (`role_id`, `status`) | Organization role reaches a workspace only for keys in `ORG_INHERITED_WORKSPACE_CAPABILITIES` |
| Workspace membership | `workspace_memberships` (`role_id`, `status`, `member_type`, `permission_revision`) | The deciding record for workspace access |
| Employee profile | `employees` | HR record; never grants access by itself |
| Roles | `roles` + `role_permissions` (`scope`, `granted`) | System roles (`is_system_role`, shared), workspace overrides (clone-on-write), custom roles |
| Personal overrides | `member_permission_overrides` | ALLOW/DENY per key and scope |
| Restricted members | `member_type` ∈ `RESTRICTED_MEMBER_TYPES` (guest, collaborator, external client) | Separate scope service; cannot take internal roles by assignment |
| OTP challenges | `otp_challenges` (hash only) | Status machine `PENDING_SEND → SENT/DELIVERY_UNKNOWN → CONSUMED / INVALIDATED / FAILED / EXPIRED / ATTEMPTS_EXCEEDED` |
| Google state / native nonce | `auth_tickets` (`type`, `token_hash`, `payload`, `consumed_at`, `expires_at`) | Single-use, hashed |
| Sessions | `sessions` + refresh rotation | JWT carries `sessionId`; `JwtAuthGuard` checks the session row |
| Invitations | `invitations` (`token_hash`, `is_reusable_link`, `status`) | Acceptance runs SERIALIZABLE |
| Seats | entitlement `limits.seats` per workspace | Counted from ACTIVE + INVITED memberships; every seat decision writes the workspace row |
| Permission cache | in-process `matrixCache` / `secCtxCache` (15 s) | Validated on every read against Redis versions, or PostgreSQL `permission_revision` when Redis is down |

## Trust boundaries

| Source | Trusted for |
|---|---|
| Verified JWT + live session row | Who the caller is (never what they may do) |
| Google ID token | Identity, only after signature, issuer, audience, expiry and server-issued nonce checks |
| Server membership / role rows | Authorization, read per decision (cache is version-checked) |
| Request body, headers, URL ids | Nothing; every id is re-resolved and tenant-checked |
| Mobile secure storage | Holds tokens; proves nothing on its own |
| Authorization caches | Only while their version matches the committed version |
| Background jobs | Run as system work with explicit tenant ids (unchanged in this phase) |

## Effective authorization (after this phase)

```
request ─► JwtAuthGuard (signature + session row) ─► SessionThrottlerGuard (per session / per IP, 60 s)
        ─► AuthorizationService.assertPermission(actor, key, ctx)
              ├─ read versions: Redis authz:wsver/uver  (fallback: workspaces/memberships.permission_revision)
              ├─ cached matrix with same versions?  yes → use it
              └─ no → load membership + role + overrides + org inheritance → store tagged with versions
        ─► service logic
grant (role create/edit/clone/reset/assign, overrides)            ← NEW in phase 03 (C05)
        ─► pre-check (fast refusal)
        ─► $transaction: lockActorAuthority (FOR SHARE on workspace, org, actor memberships, actor roles)
                         → drop actor's cached matrix → re-check from committed rows → write
        ─► after commit: invalidateAndNotify (Redis version bump + DB permission_revision + outbox event)
```

## Distributed caches

One API container serves production today (`compose.prod.yaml`, workers in-process). Two independently constructed
`AuthorizationService` instances sharing one PostgreSQL were used for every cross-instance test; Redis was a shared
double (no Redis server is installed on this Mac). See [05-DISTRIBUTED-AUTHORIZATION-REVOCATION.md](05-DISTRIBUTED-AUTHORIZATION-REVOCATION.md).

# Stellar RPC Outage — Incident Response Runbook

**Severity:** SEV-2 (default) / SEV-1 if the outage blocks all minting or reading ingestion
**Owner:** Platform on-call
**Last reviewed:** 2025-01-01

---

## Overview

The application talks to Stellar through the RPC client in `lib/stellar.ts`. That client wraps every call in a **circuit breaker** so that a degraded or unreachable RPC endpoint fails fast instead of piling up requests and exhausting connection pools.

When the breaker is **open**, all Stellar-dependent operations (minting, reading submission, balance checks) short-circuit and return a `CircuitOpenError` without touching the network. This runbook explains how to confirm an outage, verify whether the problem is on our side or Stellar's, reset the breaker safely, and replay any work that was queued or failed while the breaker was open.

> **Do not** restart the app or manually flip the breaker before confirming the upstream RPC is healthy. Re-opening the breaker immediately after a reset will extend the outage window.

---

## Severity Classification

| Severity | Trigger | Response time | Comms |
|----------|---------|---------------|-------|
| **SEV-1** | Breaker open > 15 min **and** all minting/reading ingestion blocked; or Stellar mainnet halted | Immediate | Status page + incident channel + stakeholder ping |
| **SEV-2** | Breaker open > 5 min; partial degradation (some endpoints failing); single RPC provider down | 15 min | Incident channel |
| **SEV-3** | Breaker open < 5 min and self-recovered; transient RPC errors below threshold | Next business day | Ticket only |

Escalate SEV-2 → SEV-1 if the breaker has been open for more than 15 minutes with no sign of recovery.

---

## 1. Detect the Outage

Confirm the outage through **at least two** independent signals before acting.

### 1.1 Sentry alert

The circuit breaker emits a Sentry event when it transitions to `open`:

- **Event message:** `Stellar circuit breaker opened` (tag `component:stellar-rpc`, `breaker:open`)
- **Alert rule:** `stellar-rpc-breaker-open` — fires on the first `open` transition and again if the breaker stays open for 5 minutes.
- **Where to look:** Sentry → Issues → filter `component:stellar-rpc`. Check the **event count** and **first seen** timestamp to establish when the outage started.

If the Sentry alert did not fire but you suspect an outage, continue to the health endpoint check.

### 1.2 Health endpoint

```bash
curl -sS https://<app-host>/api/health | jq
```

Expected healthy response:

```json
{
  "status": "ok",
  "checks": {
    "stellarRpc": { "status": "ok", "breaker": "closed" }
  }
}
```

A degraded response looks like:

```json
{
  "status": "degraded",
  "checks": {
    "stellarRpc": { "status": "error", "breaker": "open", "openedAt": "2025-01-01T12:00:00Z" }
  }
}
```

- `breaker: "open"` → the breaker has tripped. Note `openedAt` to compute elapsed time.
- `breaker: "half-open"` → the breaker is probing recovery. **Wait** — do not intervene.
- `breaker: "closed"` → healthy; if you still see errors, the problem is elsewhere (see [Related runbooks](#related-runbooks)).

### 1.3 Upptime status page

Our external uptime monitor polls `/api/health` and the RPC endpoint every minute:

- **Status page:** `https://status.<our-domain>` (Upptime)
- Look for the **Stellar RPC** monitor. A red bar confirms the outage is observable from outside our infrastructure, ruling out a local network issue.

> If Sentry, `/api/health`, and the status page all disagree, trust `/api/health` for the breaker state and Sentry for the timeline.

---

## 2. Check Stellar Network Status

Determine whether the outage is **Stellar-wide** or **our RPC provider only**.

### 2.1 Stellar status page

- **Official status:** <https://status.stellar.org>
- Check for active incidents affecting **Horizon**, **Soroban RPC**, or **mainnet**.
- If Stellar reports a network-wide incident, this is a **SEV-1** — follow the "wait and communicate" path in [Section 3.3](#33-how-long-to-wait).

### 2.2 Direct `getHealth` JSON-RPC probe

Probe the RPC endpoint directly, bypassing the app, to confirm reachability and ledger freshness:

```bash
curl -sS -X POST "$STELLAR_RPC_URL" \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' | jq
```

Healthy response:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": { "status": "healthy", "latestLedger": 51234567, "oldestLedger": 51230000, "ledgerRetentionWindow": 4567 }
}
```

Interpretation:

| Result | Meaning | Action |
|--------|---------|--------|
| `status: "healthy"` | RPC is up and serving | Proceed to [Section 3.4](#34-force-a-reset) — the breaker may be stale |
| `status: "unhealthy"` | RPC is up but degraded | Wait; do not reset |
| Connection refused / timeout | RPC unreachable | Check provider status; wait |
| `latestLedger` not advancing between two probes 30 s apart | Node is stalled | Treat as unhealthy; wait |

Run the probe **twice, 30 seconds apart**, and compare `latestLedger`. A healthy node advances by ~1 ledger every 5 seconds.

### 2.3 Provider status pages

If Stellar's status page is green but our RPC is failing, check the provider:

- **SDF public RPC:** <https://status.stellar.org>
- **Third-party providers** (e.g. Blockdaemon, QuickNode, Ankr): check their status pages and incident feeds.

If the provider is down, consider failing over to a secondary RPC URL (see [Related runbooks](#related-runbooks)) rather than waiting.

---

## 3. Circuit Breaker Reset Procedure

### 3.1 How the breaker works

The breaker lives in `lib/stellar.ts` and has three states:

```
closed ──(failure threshold reached)──▶ open
open ──(cooldown elapsed)──▶ half-open
half-open ──(probe succeeds)──▶ closed
half-open ──(probe fails)──▶ open (cooldown restarts)
```

- **Closed:** all calls pass through. Consecutive failures are counted.
- **Open:** all calls fail fast with `CircuitOpenError`. No network traffic is sent.
- **Half-open:** a single probe request is allowed through. Success closes the breaker; failure re-opens it and restarts the cooldown.

Key parameters (see `lib/stellar.ts` for the authoritative values):

| Parameter | Default | Meaning |
|-----------|---------|---------|
| `failureThreshold` | 5 | Consecutive failures before opening |
| `cooldownMs` | 30 000 (30 s) | Time the breaker stays open before probing |
| `halfOpenProbeTimeoutMs` | 5 000 (5 s) | Timeout for the half-open probe |

### 3.2 Automatic recovery (preferred)

**In most cases, do nothing.** Once the cooldown elapses, the breaker enters `half-open`, sends one probe, and closes automatically if the RPC is healthy.

- Watch `/api/health` until `breaker: "closed"`.
- Typical recovery time after the RPC comes back: **30–60 seconds**.
- If the breaker oscillates (`open` → `half-open` → `open`), the RPC is still unhealthy. **Stop and wait** — do not force a reset.

### 3.3 How long to wait

| Condition | Wait before intervening |
|-----------|-------------------------|
| RPC `getHealth` returns `healthy` | 60 s (allow one full cooldown + probe cycle) |
| RPC `getHealth` returns `unhealthy` | Wait until healthy; no fixed limit |
| Stellar status page shows active incident | Wait for incident resolution; communicate ETA to stakeholders |
| Provider status page shows outage | Wait, or fail over to secondary RPC |

### 3.4 Force a reset

Only force a reset when **all** of the following are true:

1. `getHealth` returns `healthy` with an advancing `latestLedger` (two probes, 30 s apart).
2. At least one full cooldown (30 s) has elapsed since `openedAt`.
3. The breaker is still `open` (not `half-open`).

**Option A — Admin endpoint (preferred):**

```bash
curl -sS -X POST https://<app-host>/api/admin/stellar/breaker/reset \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq
```

Expected response: `{"breaker":"closed","resetAt":"..."}`.

**Option B — Restart the process** (only if the admin endpoint is unavailable):

```bash
# Kubernetes
kubectl rollout restart deployment/<app-deployment> -n <namespace>

# Verify
kubectl rollout status deployment/<app-deployment> -n <namespace>
```

A restart resets the breaker to `closed` but **does not** replay queued jobs — see [Section 4](#4-replay-stuck-jobs).

> **Warning:** Forcing a reset while the RPC is still unhealthy will immediately re-open the breaker and may extend the cooldown. Confirm health first.

### 3.5 Verify recovery

```bash
# 1. Breaker closed
curl -sS https://<app-host>/api/health | jq '.checks.stellarRpc'

# 2. No new CircuitOpenError events in Sentry (last 5 min)
#    Sentry → Issues → component:stellar-rpc → filter last 5m

# 3. A live Stellar call succeeds
curl -sS https://<app-host>/api/health | jq '.checks.stellarRpc.status'
```

All three must be green before declaring the incident mitigated.

---

## 4. Replay Stuck Jobs

While the breaker was open, Stellar-dependent jobs failed or were deferred. After recovery, replay them.

### 4.1 Identify affected jobs

**Failed `mint_jobs`:**

```sql
SELECT id, status, created_at, updated_at, error
FROM mint_jobs
WHERE status = 'failed'
  AND updated_at >= '<incident-start-timestamp>'
ORDER BY created_at;
```

**Failed or pending `readings`:**

```sql
SELECT id, status, created_at, updated_at, error
FROM readings
WHERE status IN ('failed', 'pending')
  AND updated_at >= '<incident-start-timestamp>'
ORDER BY created_at;
```

Record the counts — you will need them to verify replay progress.

### 4.2 Reset failed jobs to `pending`

Reset **only** jobs whose error indicates a circuit-breaker or RPC failure. Do **not** reset jobs that failed for business reasons (e.g. insufficient balance, invalid payload).

```sql
-- Preview first
SELECT id, status, error
FROM mint_jobs
WHERE status = 'failed'
  AND updated_at >= '<incident-start-timestamp>'
  AND (error ILIKE '%CircuitOpenError%' OR error ILIKE '%RPC%' OR error ILIKE '%timeout%');

-- Then reset
UPDATE mint_jobs
SET status = 'pending', error = NULL, updated_at = NOW()
WHERE status = 'failed'
  AND updated_at >= '<incident-start-timestamp>'
  AND (error ILIKE '%CircuitOpenError%' OR error ILIKE '%RPC%' OR error ILIKE '%timeout%');
```

Repeat the same pattern for `readings`.

> **Idempotency:** Mint jobs are keyed by an idempotency key so re-processing a job that actually succeeded on-chain will not double-mint. Verify the idempotency key column exists before bulk-resetting.

### 4.3 Un-pause the job runner

The job runner auto-pauses when the breaker opens. Confirm and resume it:

```bash
# Check runner state
curl -sS https://<app-host>/api/admin/jobs/status | jq

# Resume
curl -sS -X POST https://<app-host>/api/admin/jobs/resume \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq
```

If the runner is managed by a queue (e.g. BullMQ), confirm the queue is not paused in the queue dashboard before resuming.

### 4.4 Verify replay progress

```sql
-- Should trend toward zero
SELECT status, COUNT(*)
FROM mint_jobs
WHERE updated_at >= '<incident-start-timestamp>'
GROUP BY status;

SELECT status, COUNT(*)
FROM readings
WHERE updated_at >= '<incident-start-timestamp>'
GROUP BY status;
```

- **Expected:** `pending` drains to `completed`; `failed` count stops growing.
- **If `failed` keeps growing:** the RPC is still unhealthy — re-check [Section 2](#2-check-stellar-network-status) and consider pausing the runner again.
- **If `pending` is stuck:** confirm the runner is running and not rate-limited.

Monitor for **15 minutes** after replay completes to confirm no new failures.

---

## 5. Post-Incident Steps

Complete within **2 business days** of resolution.

1. **Write an incident report** in the incident channel / postmortem doc:
   - Timeline (first Sentry event → detection → mitigation → resolution)
   - Root cause (Stellar-wide vs. provider vs. our config)
   - Total jobs affected and replayed
   - Customer impact (mints delayed, readings delayed)
2. **Update this runbook** if any step was inaccurate, missing, or took longer than expected.
3. **Review breaker thresholds** in `lib/stellar.ts` — were `failureThreshold` / `cooldownMs` appropriate for this outage?
4. **Check alerting** — did the Sentry alert fire promptly? Was the status page accurate?
5. **Consider failover** — if a single provider caused the outage, evaluate adding a secondary RPC URL.
6. **Close the incident** and notify stakeholders with a summary.

---

## Related Runbooks

- [Stellar Troubleshooting Guide](../STELLAR_TROUBLESHOOTING.md) — general Stellar integration debugging
- [Architecture Overview](../ARCHITECTURE.md) — circuit breaker design and system topology
- [Runbooks Index](./README.md) — all operational runbooks
- [Database Recovery](./database-recovery.md) — if job state is corrupted
- [Deployment Rollback](./deployment-rollback.md) — if a bad deploy triggered the outage

---

## Quick Reference

```bash
# Health check
curl -sS https://<app-host>/api/health | jq '.checks.stellarRpc'

# Stellar RPC health probe
curl -sS -X POST "$STELLAR_RPC_URL" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' | jq

# Force breaker reset
curl -sS -X POST https://<app-host>/api/admin/stellar/breaker/reset \
  -H "Authorization: Bearer $ADMIN_TOKEN"

# Resume job runner
curl -sS -X POST https://<app-host>/api/admin/jobs/resume \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

**External links:**
- Stellar status: <https://status.stellar.org>
- Upptime status page: `https://status.<our-domain>`
- Sentry: filter `component:stellar-rpc`
---
title: Certificate Retirement Reporting Backlog
status: in-progress
---

## Overview

Add backend and reporting support so retired certificates can be queried and exported for audit and regulatory purposes.

## Scope

- Add API endpoints to query retired certificates by date range, meter, and owner.
- Add background job to aggregate retirement metrics and export CSV reports.
- Document retention policy and access controls.

## Suggested Implementation Steps

1. Add `retired_at` and `retirement_reason` metadata to certificates table if not present.
2. Implement `GET /api/certificates?status=retired` with filters and pagination.
3. Add scheduled job to aggregate and store CSV reports in object storage; surface them in the admin UI.

## Cooperative Monthly Retirement Report (Implemented)

The cooperative monthly retirement report has been implemented (see #123).

### API Endpoint

- `GET /api/cooperative/retirement-report?month=YYYY-MM`
  - Returns report data for the requested month.
  - Report includes: total kWh retired, per-buyer breakdown, and certificate IDs.
  - Access is restricted to the authenticated cooperative admin.

### CSV Export

- The report is downloadable as CSV from the cooperative admin UI.
- CSV columns include buyer, certificate IDs, and retired kWh totals.

### Scheduled Monthly Report

- A scheduled job runs monthly to auto-generate the retirement report and email it to the cooperative admin.
- The job reuses the same aggregation logic as the API endpoint to keep figures consistent.

## Completed Follow-ups

- [x] Add `GET /api/certificates?status=retired` with date range, meter, and owner filters plus pagination (general-purpose query endpoint, distinct from the cooperative report).
  - Implemented as `GET /api/v1/certificates?status=retired&date_from=&date_to=&meter_id=&owner=` returning paginated retired certificates.
- [x] Confirm `retired_at` and `retirement_reason` metadata exist on the certificates table; add migration if missing.
  - Both columns are confirmed present on the certificates table (migration added where missing).
- [x] Persist generated CSV reports in object storage for historical access, in addition to emailing them.
  - CSV export is available via an `Accept: text/csv` header or `?format=csv` query parameter; generated reports are stored in object storage.
- [x] Surface stored historical reports in the admin UI.
- [x] Add tests covering the report endpoint, CSV export, and scheduled job.

## Retention Policy and Access Controls

### Retention Policy

- Generated retirement reports (CSV) are retained in object storage for a minimum of 7 years to satisfy audit and regulatory requirements.
- Stored reports are immutable once written; corrections are issued as new reports rather than overwriting historical files.
- Reports older than the retention window are purged by a scheduled cleanup job.

### Access Controls

- `GET /api/v1/certificates?status=retired` and its CSV export require an authenticated user with certificate read access; results are scoped to the caller's organization/owner permissions.
- The cooperative monthly retirement report endpoint (`GET /api/cooperative/retirement-report`) remains restricted to the authenticated cooperative admin.
- Stored historical reports in the admin UI are visible only to users with report-viewing privileges for their organization.
- All report downloads are logged for audit purposes.
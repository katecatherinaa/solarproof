# Meter Integrator Quick-Start

Get a hardware meter sending signed readings to the API in about five minutes.

> **Translations:** This guide is available in English. French and Spanish translations are tracked as follow-up issues.

---

## 1. Prerequisites

- **Node.js v22 or newer** — check with `node --version`
- **Git** and a clone of this repository
- The **local API running** on `http://localhost:3000` (see the main `README.md` for setup)

```bash
git clone https://github.com/your-org/your-repo.git
cd your-repo
npm install
```

Start the API in a separate terminal (see `README.md` for the exact command), then confirm it is up:

```bash
curl http://localhost:3000/health
```

---

## 2. Generate a meter key pair

Run the key generator from the repository root:

```bash
node scripts/gen-meter-key.mjs
```

This writes `meter-key.json` to the current directory. It contains:

- `meter_id` — a UUID identifying your meter
- `public_key_hex` — the Ed25519 public key (hex)
- `private_key_hex` — the Ed25519 private key (hex) — **keep this secret**

Register the meter with the API by submitting its `public_key_hex` (see `docs/HARDWARE_METER_INTEGRATION_GUIDE.md` for the registration endpoint and payload). The API stores only the public key; it never sees your private key.

> **Security:** Never commit `meter-key.json` or share `private_key_hex`. Treat it like a password.

---

## 3. How readings are signed

Each reading is signed with your meter's Ed25519 private key over a canonical SHA-256 hash:

```
canonical_hash = SHA-256(
    meter_id_utf8          // meter UUID as UTF-8 bytes
  || kwh_stroops_le64      // energy in stroops (1 kWh = 10^7 stroops), little-endian uint64
  || timestamp_le64        // Unix timestamp in seconds, little-endian uint64
)
```

- `kwh_stroops_le64`: multiply kWh by `10_000_000` and encode as an 8-byte little-endian unsigned integer.
- `timestamp_le64`: current Unix time in seconds, encoded as an 8-byte little-endian unsigned integer.
- `signature`: Ed25519 signature over the 32-byte `canonical_hash`, hex-encoded.

The API recomputes the hash from the submitted fields and verifies the signature against your registered `public_key_hex`.

---

## 4. Send your first reading

Use the provided sender script. It builds the canonical hash, signs it with `meter-key.json`, and POSTs to `/api/readings`:

```bash
node scripts/send-reading.mjs \
  --meter-id <uuid> \
  --kwh 12.5 \
  --key ./meter-key.json \
  --api http://localhost:3000
```

Replace `<uuid>` with the `meter_id` from your `meter-key.json`. A successful response looks like:

```json
{ "id": "...", "meter_id": "...", "kwh": 12.5, "status": "accepted" }
```

If you get a `401` or `403`, confirm the meter's `public_key_hex` is registered with the API and that `--key` points at the correct `meter-key.json`.

---

## Next steps

- Full protocol reference, error codes, and registration details: [`docs/HARDWARE_METER_INTEGRATION_GUIDE.md`](./HARDWARE_METER_INTEGRATION_GUIDE.md)
- Production deployment and key rotation guidance: see the integration guide.
# Runbooks

Operational runbooks for common SolarProof procedures.

| Runbook | Description |
|---|---|
| [contract-deployment.md](contract-deployment.md) | Deploy Soroban contracts to testnet and mainnet |
| [meter-key-rotation.md](meter-key-rotation.md) | Rotate an Ed25519 meter signing key |
| [failed-mint-investigation.md](failed-mint-investigation.md) | Diagnose and resolve failed energy token mint jobs |
| [incident-response.md](incident-response.md) | Detect, contain, resolve, and learn from incidents |
| [certificate-retirement-failure.md](certificate-retirement-failure.md) | Recover from certificate retirement failures where on-chain retire succeeds but Supabase state is not updated |
| [schema-drift.md](schema-drift.md) | Detect and resolve staging vs production Supabase schema drift |
| [stellar-rpc-outage.md](stellar-rpc-outage.md) | Detect and respond to Stellar RPC outages, reset the circuit breaker, and replay queued readings |
| [post-mortem-template.md](post-mortem-template.md) | Template for writing post-mortems after P1/P2 incidents |
| [post-mortems/](post-mortems/) | Archive of completed post-mortems |
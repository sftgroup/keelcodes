# Changelog

All notable changes to `@keelcodes/sdk` are documented here. This format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.15.3]

### Changed

- `payment.plans()` now composes from the B1 read faces
  (`GET /v1/billing/catalog?module=mpc` + `GET /v1/wallet/mpc/billing-meta`)
  instead of the deprecated `GET /v1/payment/plans`. The public response shape
  (`{ code, message, data }` with `mode/configured/fees[]/topup/billing`) is
  unchanged. (WALL-005E)
- `payment.ledgerBalance()` is now a client-side composition of
  `POST /v1/wallet/session/ledger-balance` + `GET /v1/billing/balance` +
  `GET /v1/billing/catalog` + `GET /v1/wallet/mpc/billing-meta` instead of the
  deprecated `POST /v1/payment/ledger-balance`. The legacy envelope
  (`{ code, message, data:{deprecated,successor,address,balanceWei,balance,creditOwner,credits,fees,topupHint} }`)
  is preserved. An optional `address` parameter lets callers skip the
  wallet-module session lookup. (WALL-005G)

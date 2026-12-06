# INC-2291 — checkout P99 latency spike (raw notes)

All times UTC, 2026-10-14.

- 09:02 deploy `inventory-service` v4.18.0 (adds per-SKU row lock on reserve)
- 09:07 P99 of GET /checkout goes 380 ms → 2.4 s; P50 unchanged
- 09:09 alert `checkout-p99-high` fires, on-call paged
- 09:15 traces show `inventory.reserve` waiting on `SELECT … FOR UPDATE` for hot SKUs (flash sale SKU 88213)
- 09:21 decision: roll back inventory-service to v4.17.2
- 09:26 rollback complete; P99 back to 410 ms by 09:31
- 10:40 root cause confirmed: lock held across the pricing call (network I/O inside the transaction)

Request path: browser → web-bff → cart-service → pricing-service; web-bff → inventory-service → postgres; web-bff → payment-service → card network.

Fix plan:
1. move the pricing call out of the transaction
2. reserve with `SKIP LOCKED` + retry queue for hot SKUs
3. add a lock-wait histogram and alert at 50 ms
4. canary 5% for 30 min for any change that touches reserve

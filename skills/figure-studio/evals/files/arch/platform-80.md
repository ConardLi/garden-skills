# Commerce platform — full inventory (79 components)

服务清单按业务域分组，`->` 后面是它同步或异步调用的下游。数据存储和外部系统也算组件。

## 接入层

- cdn -> waf
- waf -> api-gateway
- api-gateway -> bff-web, bff-app, auth-service, rate-limiter
- bff-web -> catalog-service, search-service, cart-service, checkout-service, user-service
- bff-app -> catalog-service, cart-service, checkout-service, order-service, notification-service
- auth-service -> user-service, session-store, risk-engine
- rate-limiter

## 账户域

- user-service -> profile-service
- profile-service
- session-store
- risk-engine
- kyc-service -> risk-engine

## 商品域

- catalog-service -> pricing-service, inventory-service
- search-service -> search-index
- search-index
- pricing-service -> promotion-service
- promotion-service
- inventory-service -> inventory-cache, event-bus
- inventory-cache

## 交易域

- cart-service -> pricing-service, inventory-service
- checkout-service -> order-service, payment-service, tax-service, risk-engine
- order-service -> order-db, event-bus, invoice-service
- order-db
- payment-service -> payment-db, card-network, bank-gateway, event-bus
- payment-db
- refund-service -> payment-service, order-service
- invoice-service
- tax-service

## 履约域

- warehouse-service -> inventory-service
- shipping-service -> carrier-adapter, tracking-service
- carrier-adapter -> carrier-api
- tracking-service
- returns-service -> refund-service, warehouse-service

## 触达域

- notification-service -> template-service, email-sender, sms-sender, push-sender
- email-sender -> email-provider
- sms-sender -> sms-provider
- push-sender
- template-service

## 数据平台

- event-bus -> stream-processor, shipping-service, notification-service, warehouse-service
- cdc-connector -> event-bus
- stream-processor -> feature-store, data-lake
- feature-store
- data-lake -> warehouse
- warehouse -> bi-dashboard
- bi-dashboard
- recommendation-service -> feature-store, ml-serving
- ml-serving

## 平台与运维

- config-service
- secrets-vault
- service-mesh -> metrics, tracing
- metrics -> alert-manager
- log-pipeline -> data-lake
- tracing
- alert-manager
- feature-flags

## 外部系统

- card-network
- bank-gateway
- carrier-api
- sms-provider
- email-provider

## 商家域

- merchant-portal -> merchant-service
- merchant-service -> catalog-service, settlement-service
- settlement-service -> settlement-db, payout-service, commission-service
- settlement-db
- payout-service -> bank-gateway
- reconciliation-job -> payment-db, settlement-db
- commission-service

## 客服域

- ticket-service -> order-service, knowledge-base
- chatbot -> knowledge-base, ticket-service
- agent-console -> ticket-service
- knowledge-base
- csat-survey -> notification-service
- faq-search

## 增长域

- coupon-service -> promotion-service
- loyalty-service -> user-service, event-bus
- referral-service -> coupon-service
- ab-testing -> feature-flags
- campaign-service -> segment-service, notification-service
- segment-service -> warehouse
- attribution-job -> data-lake

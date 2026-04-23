# Gym Management System

面向 100–500 名活躍會員的小型健身房營運管理系統。四大模組：**會籍與合約**、**預約與排程**、**金流與帳務（ECPay）**、**簽到與到場率**。

- 後端：NestJS 10 + Prisma 5 + PostgreSQL 15 + Redis 7 + BullMQ
- 驗證：JWT（access + refresh）+ 角色守衛（ADMIN / COACH / STAFF / MEMBER）
- 金流：ECPay 信用卡 AIO + 定期定額 + B2C 電子發票（四載具）
- 通知：LINE Messaging API + Email SMTP
- 同步：Google Calendar OAuth 雙向
- 管理介面：純 HTML 單頁 Admin Console（`/admin/`）

共 9 個階段全部實作完畢，**100+ 個單元測試通過**。

## 一鍵啟動（Docker）

```bash
git clone https://github.com/<你的 GitHub>/gym-management.git
cd gym-management
docker compose up -d --build
```

等待 `gym-app` 完成 migration 與 seed（30–60 秒），然後：

- Admin Console：http://localhost:3000/admin/
- Swagger：http://localhost:3000/api/docs
- 健康檢查：http://localhost:3000/api/v1/health

預設登入：

| Email             | 密碼       | 角色  |
|-------------------|------------|-------|
| admin@gym.local   | admin123!  | ADMIN |

登入後可在左側導覽操作：會員建立、方案瀏覽、會籍開卡 / 暫停 / 恢復 / 續約、課表查詢、預約取消、支付（含手動標成功）、退費、QR 動態簽到、到場率報表。

## 本機開發

```bash
# 1) 啟動 Postgres + Redis
docker compose up -d postgres redis

# 2) 安裝 + migration + seed
pnpm install
cp .env.example .env
pnpm prisma:migrate
pnpm prisma:seed

# 3) Dev 伺服器（熱重載）
pnpm start:dev

# 4) 測試
pnpm test           # 100+ unit tests
pnpm test:e2e       # 需 Postgres
```

## 架構總覽

```
┌─ Admin Console (/admin/*.html)            ← 內建純前端，可直接試用
└─ API Gateway (NestJS, /api/v1/*)
      ├─ Auth        JWT + Roles + Public decorator
      ├─ Members     CRUD + 健康問卷 + 分頁搜尋
      ├─ Memberships 方案 / 開卡 / 暫停配額 / 續約 / auto-renew / cron 提醒
      ├─ Scheduling  課表 / 1v1 + 小班策略 / 候補遞補 / EXCLUDE 約束
      ├─ Billing     Payment / Refund / Subscription / Commission + 審計
      ├─ Attendance  動態 QR (15s TTL) / NFC / No-show cron / 報表
      ├─ Integrations ECPay（MAC + webhook + 發票 AES） + Google Calendar
      └─ Notifications 事件驅動通知 → LINE + Email
                       EventEmitter2 連接模組
┌─ PostgreSQL ─┐  ┌─ Redis (cache + BullMQ) ─┐
│ ACID, EXCLUDE │  │ qr:* / gcal:* / jobs   │
└───────────────┘  └─────────────────────────┘
```

## 模組與路徑速查

| 模組 | 主要路徑 |
|-----|---------|
| Auth | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout` |
| Members | `POST/GET/PATCH /members`, `PATCH /members/:id/status`, `POST /members/:id/health-profile` |
| Plans | `GET /plans`, `POST/PATCH /plans/:id` |
| Memberships | `POST /memberships`, `POST /memberships/:id/{suspend,resume,renew}`, `PATCH /memberships/:id/auto-renew`, `GET /memberships/expiring` |
| Scheduling | `POST /classes/templates`, `POST/GET/PATCH /classes/instances`, `POST/DELETE /bookings`, `POST /bookings/:id/reschedule`, `GET /coaches/:id/availability` |
| Billing | `POST /payments/checkout`, `GET /payments/:id/ecpay-form`, `POST /refunds`, `POST /refunds/:id/approve`, `POST /subscriptions`, `POST /commissions/:id/pay` |
| Attendance | `POST /check-ins/qr-token`, `POST /check-ins/scan`, `POST /check-ins/manual`, `GET /attendance/reports` |
| Integrations | `POST /payments/webhooks/ecpay` (public), `POST /integrations/google/connect`, `GET /integrations/google/callback` |
| Notifications | `POST /notifications/send` |

## 事件總線

`EventEmitter2` 連接各模組；`src/events/events.types.ts` 定義：

```
member.created → Notifications
membership.activated → Notifications
membership.suspended → Scheduling / Billing / Notifications
membership.resumed → Notifications
membership.expiring.soon → Notifications (cron)
booking.created → Integrations (Google) / Notifications
booking.cancelled → Scheduling (promote waitlist) / Integrations
booking.no_show → Memberships / Notifications
payment.succeeded → Memberships (延展) / Billing (開發票) / Notifications
payment.failed → Notifications
attendance.recorded → (future training module)
subscription.failed.finally → Notifications
```

## 背景任務

| Queue | Job | 來源 | 功能 |
|-------|-----|------|------|
| `membership` | `auto-resume` | 暫停帶 endDate 時排入 | 到期自動恢復 |
| `scheduling` | `promote-waitlist` | booking 取消時 | 候補自動遞補 + 重排序 |
| `billing` | `subscription-charge` | 每天 04:00 cron | 定期定額扣款（ECPay）|
| `billing` | `issue-invoice` | 扣款成功 / 付款成功 | 開立 B2C 電子發票 |
| `integrations` | `calendar-create` / `calendar-delete` | booking 事件 | Google Calendar 同步 |
| `notifications` | `send-notification` | 業務事件 | LINE / Email 分流 |

Cron：

| 排程 | 頻率 | 功能 |
|------|------|------|
| `ExpiryScheduler` | 每天 09:00 | 7/3/1 天到期提醒 |
| `ExpiryScheduler.markExpired` | 每天 00:05 | 掃 EXPIRED |
| `SubscriptionsService` | 每天 04:00 | 扣款觸發 |
| `CommissionsService` | 每月 1 號 10:00 | 上月抽成 PENDING → APPROVED |
| `NoShowScheduler` | 每 30 分鐘 | 標 NO_SHOW + 扣次 |

## ECPay 沙箱測試

`.env` 已預設沙箱憑證（2000132 / 5294y06JbISpM5x9 / v77hoKGq4kWxNNIS）。

1. 在 Admin Console 建會員 → 建訂單（method=CREDIT_CARD）
2. `GET /payments/:id/ecpay-form` 取回 `{ action, params }`
3. 用 hidden form auto-submit 到 ECPay 沙箱，刷測試卡 `4311-9511-1111-1111`
4. 本機開發需 ngrok 把 `localhost:3000` 公開，並把 `ECPAY_RETURN_URL` 設成公開 URL 才能收到 webhook

## Google Calendar

在 Google Cloud Console 建 OAuth 用戶端，加入 redirect URI `http://localhost:3000/api/v1/integrations/google/callback`，把 `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` 寫進 `.env`。教練登入後 POST `/integrations/google/connect` 取得授權 URL。

## LINE / Email

設好 `LINE_CHANNEL_ACCESS_TOKEN` 與 SMTP 四個變數後，事件會自動觸發通知。未設定時會降級為「log 訊息內容」不 throw。

## 測試策略

| 層 | 工具 | 範圍 |
|----|------|------|
| Unit | Jest | Service 業務邏輯（mock Prisma / Redis） |
| E2E | Jest + Supertest | `test/*.e2e-spec.ts`（需 Postgres） |

關鍵測試覆蓋：
- 暫停 30 天 → endDate 自動延後 30 天；年度配額超出拒絕
- 10 人搶 6 人小班：前 6 CONFIRMED、後 4 WAITLIST
- 取消後 queue 遞補第一候補 → CONFIRMED + 重排序號
- 教練撞堂（EXCLUDE constraint）→ 400
- QR 第二次掃 / 15 秒後掃 → 400（GETDEL 原子性）
- No-show 對 SESSION_BASED 扣次、TIME_BASED 不扣、sessionDeducted=true 不重複
- ECPay CheckMacValue 確定性、排序無關、竄改拒絕
- 退費超額拒絕、全額 → REFUNDED、部分 → PARTIAL_REFUND
- 抽成三種規則（FIXED / PERCENTAGE / TIERED）
- 模板變數插值、缺欄位不顯示 undefined

## 開發路線圖

| Phase | 內容 | 狀態 |
|-------|------|------|
| 0 | 基礎建設 | ✅ |
| 1 | Auth + Members | ✅ |
| 2 | Memberships（暫停 / 續約 / 到期） | ✅ |
| 3 | Scheduling（課表 / 預約 / 候補） | ✅ |
| 4 | Billing 本地邏輯 | ✅ |
| 5 | ECPay 整合 | ✅ |
| 6 | Attendance（QR / No-show / 報表） | ✅ |
| 7 | Google Calendar 同步 | ✅ |
| 8 | Notifications（LINE / Email） | ✅ |
| 9 | Admin Console + Docker + CI | ✅ |

## 目錄結構

```
gym-management/
├── prisma/
│   ├── schema.prisma              # 完整 DB schema
│   ├── seed.ts
│   └── migrations/
├── src/
│   ├── main.ts
│   ├── app.module.ts
│   ├── common/ (decorators / filters / guards / pipes)
│   ├── config/
│   ├── events/
│   ├── health/
│   ├── prisma/ · redis/
│   └── modules/
│       ├── auth/
│       ├── members/
│       ├── memberships/  (+ suspensions, expiry scheduler)
│       ├── scheduling/   (+ strategies, waitlist processor)
│       ├── billing/      (+ payments, refunds, subscriptions, commissions, audit)
│       ├── attendance/   (+ qr-token, no-show, reports)
│       ├── integrations/ (ecpay + google + webhook + processor)
│       └── notifications/(+ channels, templates, handler)
├── test/
├── public/index.html              # Admin Console
├── Dockerfile
├── docker-compose.yml
└── .github/workflows/ci.yml
```

## 授權

MIT

# 小型健身房管理系統 — 完整技術規格與實作指南

**版本**：v1.0 **目的**：本文件為可由 Claude Code 直接讀取、逐步實作的完整規格書 (SRS \+ Implementation Guide)。所有程式碼片段、DDL、API 契約皆為可直接使用的版本。 **範圍**：營運管理層四大模組 — 會籍與合約、預約與排程、金流與帳務、簽到與到場率。

---

## 目錄

1. [專案概述](#1-專案概述)  
2. [技術選型](#2-技術選型)  
3. [系統架構](#3-系統架構)  
4. [專案結構](#4-專案結構)  
5. [環境設置](#5-環境設置)  
6. [資料庫設計](#6-資料庫設計)  
7. [共用基礎設施](#7-共用基礎設施)  
8. [模組 1：Auth](#8-模組-1auth)  
9. [模組 2：Members](#9-模組-2members)  
10. [模組 3：Memberships](#10-模組-3memberships)  
11. [模組 4：Scheduling](#11-模組-4scheduling)  
12. [模組 5：Billing](#12-模組-5billing)  
13. [模組 6：Attendance](#13-模組-6attendance)  
14. [模組 7：Integrations](#14-模組-7integrations)  
15. [模組 8：Notifications](#15-模組-8notifications)  
16. [背景任務](#16-背景任務)  
17. [實作路線圖](#17-實作路線圖)  
18. [測試策略](#18-測試策略)  
19. [部署](#19-部署)  
20. [附錄](#20-附錄)

---

## 1\. 專案概述

### 1.1 目標

建立一個服務 100–500 名活躍會員的小型健身房營運管理系統，支援多樣化的會籍方案、精細的預約規則、完整的台灣在地化金流與發票、以及強化到場率追蹤。

### 1.2 核心功能需求

| 模組 | 關鍵需求 |
| :---- | :---- |
| 會籍與合約 | 月費/季票/年費/次卡/PT 包堂/團課包；續約/到期提醒；暫停（受傷/出國/其他）會自動延後到期日 |
| 預約與排程 | 一對一 vs 小班不同規則；候補名單與自動遞補；取消政策（時限 \+ 扣次 / 不扣次）；Google Calendar 雙邊同步 |
| 金流與帳務 | ECPay 信用卡定期定額；台灣電子發票（四種載具）；退費與折讓；教練抽成月結 |
| 簽到與到場率 | 動態 QR Code（15 秒 TTL，防重放）；NFC 卡；手動；自動關聯當日預約 |

### 1.3 非功能性需求

- API p95 latency \< 300ms  
- 所有金流操作必須 ACID，保留 raw response 供稽核  
- 敏感操作（退費、暫停、發票作廢）需審計紀錄  
- 在地化：台灣電子發票、LINE 通知優先於 Email

---

## 2\. 技術選型

### 2.1 核心棧

| 層級 | 技術 | 版本 | 理由 |
| :---- | :---- | :---- | :---- |
| Runtime | Node.js | 20 LTS | 長期支援 |
| 語言 | TypeScript | 5.3+ | 型別安全 |
| 後端框架 | NestJS | 10+ | DI、Guards、模組化，適合複雜業務邏輯 |
| ORM | Prisma | 5+ | Schema declarative、遷移 DX 佳 |
| 資料庫 | PostgreSQL | 15+ | ACID、EXCLUDE 約束、JSONB |
| Cache | Redis | 7+ | 同時作為 BullMQ broker |
| Queue | BullMQ | 5+ | Node 生態最佳、支援 cron/delay/retry |
| 驗證 | Zod | 3+ | Schema 可從前後端共用 |
| 測試 | Jest \+ Supertest | \- | \- |
| Logger | Pino | 8+ | 結構化日誌 |
| Package Manager | pnpm | 8+ | 單一 lockfile、workspace 支援 |

### 2.2 整合服務

| 服務 | 用途 | 備註 |
| :---- | :---- | :---- |
| ECPay 綠界 | 信用卡 \+ 電子發票 | 一家搞定 |
| Google Calendar API | 行事曆雙邊同步 | OAuth2 |
| LINE Messaging API / Notify | 通知 | 台灣用戶優先 |
| SendGrid (or Resend) | Email 備援 | 發票寄送 |

### 2.3 開發工具

- **Docker Compose** 跑本地 Postgres \+ Redis  
- **Prisma Studio** 看資料  
- **Bull Board** 看 queue 狀態

---

## 3\. 系統架構

### 3.1 高層架構

┌──────────────────────────────────────────────────────────┐

│ Clients                                                    │

│  ├─ Admin Web (Next.js)     — 老闆/櫃檯                    │

│  ├─ Coach Web (Next.js)     — 教練                         │

│  └─ Member App (Expo/LIFF)  — 會員                         │

└──────────────────────────────────────────────────────────┘

                       │ HTTPS / JWT (Bearer)

                       ▼

┌──────────────────────────────────────────────────────────┐

│ API Gateway (NestJS)                                       │

│  Middleware: RequestId, Auth, RateLimit, Logging           │

│                                                            │

│  ├─ AuthModule              — JWT、refresh token           │

│  ├─ MembersModule           — 會員 CRUD                    │

│  ├─ MembershipsModule       — 方案、會籍、暫停            │

│  ├─ SchedulingModule        — 課表、預約、候補             │

│  ├─ BillingModule           — 支付、發票、退費、抽成       │

│  ├─ AttendanceModule        — 簽到 / QR                    │

│  ├─ NotificationsModule     — Email / LINE / SMS           │

│  └─ IntegrationsModule      — ECPay / Google Calendar      │

│                                                            │

│  Event Bus (EventEmitter2): 模組間鬆耦合                   │

└──────────────────────────────────────────────────────────┘

       │                  │                    │

       ▼                  ▼                    ▼

┌─────────────┐   ┌──────────────┐   ┌────────────────┐

│ PostgreSQL  │   │ Redis        │   │ BullMQ Workers │

│ (Primary DB)│   │ (Cache/Queue)│   │ (同一進程或分開)│

└─────────────┘   └──────────────┘   └────────────────┘

                                            │

                                            ▼

                                  ┌──────────────────┐

                                  │ External Services│

                                  │ ECPay, Google,   │

                                  │ LINE, Email      │

                                  └──────────────────┘

### 3.2 事件驅動設計

模組間透過 `EventEmitter2` 解耦。核心事件：

| 事件 | 發布者 | 訂閱者 | 用途 |
| :---- | :---- | :---- | :---- |
| `member.created` | Members | Memberships, Notifications | 建立預設會員資料 |
| `membership.activated` | Memberships | Notifications, Integrations | 寄歡迎信 |
| `membership.suspended` | Memberships | Scheduling, Billing | 取消未來預約、暫停訂閱 |
| `membership.resumed` | Memberships | Notifications | 通知恢復 |
| `membership.expiring.soon` | Cron | Notifications | 到期前提醒 |
| `booking.created` | Scheduling | Integrations | 建 Google Calendar event |
| `booking.cancelled` | Scheduling | Scheduling (self), Integrations | 觸發候補遞補、刪 Calendar |
| `booking.no_show` | Attendance | Memberships, Notifications | 扣次、通知 |
| `payment.succeeded` | Billing | Memberships, Billing (self) | 延展會籍、開發票 |
| `payment.failed` | Billing | Notifications | 通知續卡 |
| `attendance.recorded` | Attendance | (future) Training module | 連接訓練紀錄 |

---

## 4\. 專案結構

gym-management/

├── src/

│   ├── main.ts                         \# Bootstrap

│   ├── app.module.ts                   \# Root module

│   │

│   ├── config/                         \# 設定檔

│   │   ├── configuration.ts

│   │   └── validation.schema.ts

│   │

│   ├── common/                         \# 共用工具

│   │   ├── decorators/

│   │   │   ├── current-user.decorator.ts

│   │   │   └── roles.decorator.ts

│   │   ├── filters/

│   │   │   └── http-exception.filter.ts

│   │   ├── guards/

│   │   │   ├── jwt-auth.guard.ts

│   │   │   └── roles.guard.ts

│   │   ├── interceptors/

│   │   │   ├── logging.interceptor.ts

│   │   │   └── idempotency.interceptor.ts

│   │   ├── pipes/

│   │   │   └── zod-validation.pipe.ts

│   │   └── utils/

│   │       ├── date.ts

│   │       └── ecpay-mac.ts

│   │

│   ├── prisma/                         \# Prisma client wrapper

│   │   ├── prisma.module.ts

│   │   └── prisma.service.ts

│   │

│   ├── events/                         \# Event bus 型別定義

│   │   └── events.types.ts

│   │

│   ├── modules/

│   │   ├── auth/

│   │   │   ├── auth.module.ts

│   │   │   ├── auth.controller.ts

│   │   │   ├── auth.service.ts

│   │   │   ├── dto/

│   │   │   └── strategies/

│   │   │

│   │   ├── members/

│   │   │   ├── members.module.ts

│   │   │   ├── members.controller.ts

│   │   │   ├── members.service.ts

│   │   │   ├── dto/

│   │   │   └── members.repository.ts

│   │   │

│   │   ├── memberships/

│   │   │   ├── memberships.module.ts

│   │   │   ├── plans.controller.ts

│   │   │   ├── memberships.controller.ts

│   │   │   ├── plans.service.ts

│   │   │   ├── memberships.service.ts

│   │   │   ├── suspensions.service.ts

│   │   │   ├── expiry-scheduler.service.ts

│   │   │   └── dto/

│   │   │

│   │   ├── scheduling/

│   │   │   ├── scheduling.module.ts

│   │   │   ├── classes.controller.ts

│   │   │   ├── bookings.controller.ts

│   │   │   ├── classes.service.ts

│   │   │   ├── bookings.service.ts

│   │   │   ├── waitlist.service.ts

│   │   │   ├── strategies/

│   │   │   │   ├── booking-strategy.interface.ts

│   │   │   │   ├── one-on-one.strategy.ts

│   │   │   │   └── small-group.strategy.ts

│   │   │   └── dto/

│   │   │

│   │   ├── billing/

│   │   │   ├── billing.module.ts

│   │   │   ├── payments.controller.ts

│   │   │   ├── invoices.controller.ts

│   │   │   ├── refunds.controller.ts

│   │   │   ├── commissions.controller.ts

│   │   │   ├── payments.service.ts

│   │   │   ├── subscriptions.service.ts

│   │   │   ├── invoices.service.ts

│   │   │   ├── refunds.service.ts

│   │   │   ├── commissions.service.ts

│   │   │   └── dto/

│   │   │

│   │   ├── attendance/

│   │   │   ├── attendance.module.ts

│   │   │   ├── check-ins.controller.ts

│   │   │   ├── check-ins.service.ts

│   │   │   ├── qr-token.service.ts

│   │   │   └── dto/

│   │   │

│   │   ├── integrations/

│   │   │   ├── integrations.module.ts

│   │   │   ├── ecpay/

│   │   │   │   ├── ecpay.service.ts

│   │   │   │   ├── ecpay-webhook.controller.ts

│   │   │   │   └── ecpay.types.ts

│   │   │   ├── google-calendar/

│   │   │   │   ├── google-calendar.service.ts

│   │   │   │   └── google-oauth.controller.ts

│   │   │   └── line/

│   │   │       └── line.service.ts

│   │   │

│   │   └── notifications/

│   │       ├── notifications.module.ts

│   │       ├── notifications.service.ts

│   │       ├── templates/

│   │       └── processors/

│   │           └── notifications.processor.ts

│   │

│   └── jobs/                           \# BullMQ processors

│       ├── jobs.module.ts

│       ├── membership-expiry.processor.ts

│       ├── subscription-charge.processor.ts

│       ├── waitlist-promotion.processor.ts

│       └── commission-settlement.processor.ts

│

├── prisma/

│   ├── schema.prisma

│   ├── migrations/

│   └── seed.ts

│

├── test/

│   ├── unit/

│   ├── integration/

│   └── e2e/

│

├── docker-compose.yml                  \# Postgres \+ Redis

├── Dockerfile

├── .env.example

├── package.json

├── tsconfig.json

├── nest-cli.json

└── README.md

---

## 5\. 環境設置

### 5.1 `package.json`

{

  "name": "gym-management",

  "version": "0.1.0",

  "scripts": {

    "build": "nest build",

    "start": "nest start",

    "start:dev": "nest start \--watch",

    "start:debug": "nest start \--debug \--watch",

    "start:prod": "node dist/main",

    "lint": "eslint \\"{src,apps,libs,test}/\*\*/\*.ts\\" \--fix",

    "test": "jest",

    "test:watch": "jest \--watch",

    "test:e2e": "jest \--config ./test/jest-e2e.json",

    "prisma:generate": "prisma generate",

    "prisma:migrate": "prisma migrate dev",

    "prisma:deploy": "prisma migrate deploy",

    "prisma:studio": "prisma studio",

    "prisma:seed": "ts-node prisma/seed.ts"

  },

  "dependencies": {

    "@nestjs/common": "^10.3.0",

    "@nestjs/core": "^10.3.0",

    "@nestjs/config": "^3.1.1",

    "@nestjs/platform-express": "^10.3.0",

    "@nestjs/jwt": "^10.2.0",

    "@nestjs/passport": "^10.0.3",

    "@nestjs/schedule": "^4.0.0",

    "@nestjs/event-emitter": "^2.0.3",

    "@nestjs/bullmq": "^10.0.1",

    "@nestjs/throttler": "^5.1.1",

    "@nestjs/swagger": "^7.2.0",

    "@prisma/client": "^5.8.0",

    "bullmq": "^5.1.0",

    "ioredis": "^5.3.2",

    "passport": "^0.7.0",

    "passport-jwt": "^4.0.1",

    "bcrypt": "^5.1.1",

    "zod": "^3.22.4",

    "nestjs-zod": "^3.0.0",

    "nanoid": "^5.0.4",

    "date-fns": "^3.2.0",

    "date-fns-tz": "^2.0.0",

    "pino": "^8.17.2",

    "nestjs-pino": "^4.0.0",

    "googleapis": "^130.0.0",

    "axios": "^1.6.5",

    "@line/bot-sdk": "^8.3.1",

    "reflect-metadata": "^0.2.1",

    "rxjs": "^7.8.1"

  },

  "devDependencies": {

    "@nestjs/cli": "^10.3.0",

    "@nestjs/testing": "^10.3.0",

    "@types/node": "^20.11.0",

    "@types/jest": "^29.5.11",

    "@types/bcrypt": "^5.0.2",

    "@types/passport-jwt": "^4.0.0",

    "jest": "^29.7.0",

    "ts-jest": "^29.1.1",

    "ts-node": "^10.9.2",

    "typescript": "^5.3.3",

    "prisma": "^5.8.0",

    "supertest": "^6.3.3"

  }

}

### 5.2 `.env.example`

\# Application

NODE\_ENV=development

PORT=3000

API\_URL=http://localhost:3000

TZ=Asia/Taipei

\# Database

DATABASE\_URL="postgresql://postgres:postgres@localhost:5432/gym?schema=public"

\# Redis

REDIS\_HOST=localhost

REDIS\_PORT=6379

REDIS\_PASSWORD=

\# JWT

JWT\_SECRET=change-me-in-prod-min-32-chars

JWT\_EXPIRES\_IN=15m

JWT\_REFRESH\_SECRET=change-me-too-min-32-chars

JWT\_REFRESH\_EXPIRES\_IN=7d

\# ECPay (Sandbox)

ECPAY\_MERCHANT\_ID=2000132

ECPAY\_HASH\_KEY=5294y06JbISpM5x9

ECPAY\_HASH\_IV=v77hoKGq4kWxNNIS

ECPAY\_PAYMENT\_URL=https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5

ECPAY\_INVOICE\_URL=https://einvoice-stage.ecpay.com.tw/B2CInvoice

ECPAY\_RETURN\_URL=https://your-domain.com/api/v1/payments/webhooks/ecpay

ECPAY\_CLIENT\_BACK\_URL=https://your-domain.com/payment-done

\# Google OAuth

GOOGLE\_CLIENT\_ID=

GOOGLE\_CLIENT\_SECRET=

GOOGLE\_REDIRECT\_URI=http://localhost:3000/api/v1/integrations/google/callback

\# LINE

LINE\_CHANNEL\_ID=

LINE\_CHANNEL\_SECRET=

LINE\_CHANNEL\_ACCESS\_TOKEN=

\# Email

SMTP\_HOST=

SMTP\_PORT=587

SMTP\_USER=

SMTP\_PASS=

SMTP\_FROM=noreply@your-gym.com

### 5.3 `docker-compose.yml`

version: '3.9'

services:

  postgres:

    image: postgres:15-alpine

    environment:

      POSTGRES\_USER: postgres

      POSTGRES\_PASSWORD: postgres

      POSTGRES\_DB: gym

    ports:

      \- "5432:5432"

    volumes:

      \- postgres\_data:/var/lib/postgresql/data

    healthcheck:

      test: \["CMD-SHELL", "pg\_isready \-U postgres"\]

      interval: 5s

      timeout: 5s

      retries: 5

  redis:

    image: redis:7-alpine

    ports:

      \- "6379:6379"

    volumes:

      \- redis\_data:/data

    healthcheck:

      test: \["CMD", "redis-cli", "ping"\]

      interval: 5s

      timeout: 5s

      retries: 5

volumes:

  postgres\_data:

  redis\_data:

### 5.4 `tsconfig.json`

{

  "compilerOptions": {

    "module": "commonjs",

    "declaration": true,

    "removeComments": true,

    "emitDecoratorMetadata": true,

    "experimentalDecorators": true,

    "allowSyntheticDefaultImports": true,

    "target": "ES2022",

    "sourceMap": true,

    "outDir": "./dist",

    "baseUrl": "./",

    "incremental": true,

    "skipLibCheck": true,

    "strictNullChecks": true,

    "noImplicitAny": true,

    "strictBindCallApply": true,

    "forceConsistentCasingInFileNames": true,

    "noFallthroughCasesInSwitch": true,

    "esModuleInterop": true,

    "resolveJsonModule": true,

    "paths": {

      "@/\*": \["src/\*"\]

    }

  }

}

### 5.5 初始化指令

\# 1\. 安裝依賴

pnpm install

\# 2\. 啟動 Docker

docker compose up \-d

\# 3\. 複製環境變數

cp .env.example .env

\# 4\. 跑 migration

pnpm prisma:migrate

\# 5\. 跑 seed

pnpm prisma:seed

\# 6\. 啟動開發伺服器

pnpm start:dev

---

## 6\. 資料庫設計

### 6.1 Prisma Schema (完整版)

建立 `prisma/schema.prisma`：

generator client {

  provider \= "prisma-client-js"

}

datasource db {

  provider \= "postgresql"

  url      \= env("DATABASE\_URL")

}

// \============ ENUMS \============

enum UserRole {

  ADMIN

  COACH

  STAFF

  MEMBER

}

enum MemberStatus {

  ACTIVE

  INACTIVE

  BLACKLISTED

}

enum PlanType {

  TIME\_BASED     // 月/季/年費

  SESSION\_BASED  // 次卡

  PT\_PACKAGE     // 一對一包堂

  GROUP\_PACKAGE  // 小班團課包

}

enum MembershipStatus {

  PENDING

  ACTIVE

  SUSPENDED

  EXPIRED

  CANCELLED

}

enum SuspensionReason {

  INJURY

  TRAVEL

  MEDICAL

  PERSONAL

  OTHER

}

enum ClassType {

  ONE\_ON\_ONE

  SMALL\_GROUP

  LARGE\_GROUP

}

enum ClassInstanceStatus {

  SCHEDULED

  IN\_PROGRESS

  COMPLETED

  CANCELLED

}

enum BookingStatus {

  CONFIRMED

  WAITLIST

  CANCELLED

  NO\_SHOW

  ATTENDED

}

enum PaymentStatus {

  PENDING

  SUCCESS

  FAILED

  REFUNDED

  PARTIAL\_REFUND

}

enum PaymentMethod {

  CREDIT\_CARD

  ATM

  LINE\_PAY

  CASH

  BANK\_TRANSFER

}

enum SubscriptionStatus {

  ACTIVE

  PAUSED

  CANCELLED

  FAILED

}

enum InvoiceStatus {

  PENDING

  ISSUED

  VOIDED

  ALLOWANCE

}

enum InvoiceCarrierType {

  MEMBER    // 會員載具

  MOBILE    // 手機條碼

  CITIZEN   // 自然人憑證

  DONATE    // 捐贈

  PAPER     // 紙本

}

enum RefundStatus {

  PENDING

  APPROVED

  REJECTED

  COMPLETED

}

enum CheckInMethod {

  QR

  NFC\_CARD

  MANUAL

  FACE

}

enum CommissionStatus {

  PENDING

  APPROVED

  PAID

}

// \============ MODELS \============

model User {

  id           String   @id @default(uuid()) @db.Uuid

  email        String   @unique

  passwordHash String   @map("password\_hash")

  role         UserRole

  isActive     Boolean  @default(true) @map("is\_active")

  member       Member?

  coach        Coach?

  createdAt    DateTime @default(now()) @map("created\_at")

  updatedAt    DateTime @updatedAt @map("updated\_at")

  approvedSuspensions MembershipSuspension\[\] @relation("ApprovedBy")

  approvedRefunds     Refund\[\]               @relation("ApprovedBy")

  @@map("users")

}

model Member {

  id               String   @id @default(uuid()) @db.Uuid

  userId           String?  @unique @map("user\_id") @db.Uuid

  memberNo         String   @unique @map("member\_no") // M00001

  name             String

  phone            String   @unique

  email            String?

  dob              DateTime?

  gender           String?  // M / F / OTHER

  emergencyContact Json?    @map("emergency\_contact")  // { name, phone, relation }

  healthProfile    Json?    @map("health\_profile")     // PAR-Q、傷病史、用藥

  status           MemberStatus @default(ACTIVE)

  notes            String?

  createdAt        DateTime @default(now()) @map("created\_at")

  updatedAt        DateTime @updatedAt @map("updated\_at")

  user          User?           @relation(fields: \[userId\], references: \[id\])

  memberships   Membership\[\]

  bookings      Booking\[\]

  payments      Payment\[\]

  checkIns      CheckIn\[\]

  subscriptions Subscription\[\]

  @@index(\[phone\])

  @@index(\[status\])

  @@map("members")

}

model Coach {

  id              String   @id @default(uuid()) @db.Uuid

  userId          String   @unique @map("user\_id") @db.Uuid

  name            String

  specialties     String\[\]

  bio             String?

  googleRefreshToken String? @map("google\_refresh\_token")

  isActive        Boolean  @default(true) @map("is\_active")

  createdAt       DateTime @default(now()) @map("created\_at")

  updatedAt       DateTime @updatedAt @map("updated\_at")

  user             User                @relation(fields: \[userId\], references: \[id\])

  classInstances   ClassInstance\[\]

  commissionRules  CommissionRule\[\]

  commissions      CommissionRecord\[\]

  @@map("coaches")

}

model Plan {

  id                  String   @id @default(uuid()) @db.Uuid

  name                String

  type                PlanType

  price               Decimal  @db.Decimal(10, 2\)

  durationDays        Int?     @map("duration\_days")

  sessionCount        Int?     @map("session\_count")

  allowedClassTypes   ClassType\[\] @map("allowed\_class\_types")

  minAdvanceHours     Int?     @map("min\_advance\_hours")

  cancelDeadlineHours Int      @default(24) @map("cancel\_deadline\_hours")

  maxSuspendDaysYearly Int     @default(30) @map("max\_suspend\_days\_yearly")

  isActive            Boolean  @default(true) @map("is\_active")

  description         String?

  createdAt           DateTime @default(now()) @map("created\_at")

  updatedAt           DateTime @updatedAt @map("updated\_at")

  memberships   Membership\[\]

  subscriptions Subscription\[\]

  @@map("plans")

}

model Membership {

  id                String           @id @default(uuid()) @db.Uuid

  memberId          String           @map("member\_id") @db.Uuid

  planId            String           @map("plan\_id") @db.Uuid

  startDate         DateTime         @map("start\_date") @db.Date

  endDate           DateTime         @map("end\_date") @db.Date

  originalEndDate   DateTime         @map("original\_end\_date") @db.Date

  remainingSessions Int?             @map("remaining\_sessions")

  totalSessions     Int?             @map("total\_sessions")

  status            MembershipStatus @default(PENDING)

  autoRenew         Boolean          @default(false) @map("auto\_renew")

  pricePaid         Decimal          @db.Decimal(10, 2\) @map("price\_paid")

  notes             String?

  createdAt         DateTime         @default(now()) @map("created\_at")

  updatedAt         DateTime         @updatedAt @map("updated\_at")

  member       Member                 @relation(fields: \[memberId\], references: \[id\])

  plan         Plan                   @relation(fields: \[planId\], references: \[id\])

  suspensions  MembershipSuspension\[\]

  bookings     Booking\[\]

  subscription Subscription?

  paymentItems PaymentItem\[\]

  @@index(\[memberId, status\])

  @@index(\[endDate\])

  @@map("memberships")

}

model MembershipSuspension {

  id             String           @id @default(uuid()) @db.Uuid

  membershipId   String           @map("membership\_id") @db.Uuid

  startDate      DateTime         @map("start\_date") @db.Date

  endDate        DateTime?        @map("end\_date") @db.Date

  reason         SuspensionReason

  reasonDetail   String?          @map("reason\_detail")

  daysExtended   Int?             @map("days\_extended")

  medicalCertUrl String?          @map("medical\_cert\_url")

  approvedById   String?          @map("approved\_by\_id") @db.Uuid

  createdAt      DateTime         @default(now()) @map("created\_at")

  membership Membership @relation(fields: \[membershipId\], references: \[id\])

  approvedBy User?      @relation("ApprovedBy", fields: \[approvedById\], references: \[id\])

  @@index(\[membershipId\])

  @@index(\[startDate, endDate\])

  @@map("membership\_suspensions")

}

model ClassTemplate {

  id                String      @id @default(uuid()) @db.Uuid

  name              String

  classType         ClassType   @map("class\_type")

  defaultCapacity   Int         @map("default\_capacity")

  durationMinutes   Int         @map("duration\_minutes")

  defaultPrice      Decimal?    @db.Decimal(10, 2\) @map("default\_price")

  requiredPlanTypes PlanType\[\]  @map("required\_plan\_types")

  description       String?

  isActive          Boolean     @default(true) @map("is\_active")

  createdAt         DateTime    @default(now()) @map("created\_at")

  instances ClassInstance\[\]

  @@map("class\_templates")

}

model ClassInstance {

  id             String              @id @default(uuid()) @db.Uuid

  templateId     String?             @map("template\_id") @db.Uuid

  coachId        String              @map("coach\_id") @db.Uuid

  name           String

  classType      ClassType           @map("class\_type")

  startTime      DateTime            @map("start\_time") @db.Timestamptz

  endTime        DateTime            @map("end\_time") @db.Timestamptz

  capacity       Int

  bookedCount    Int                 @default(0) @map("booked\_count")

  waitlistCount  Int                 @default(0) @map("waitlist\_count")

  status         ClassInstanceStatus @default(SCHEDULED)

  googleEventId  String?             @map("google\_event\_id")

  cancelReason   String?             @map("cancel\_reason")

  createdAt      DateTime            @default(now()) @map("created\_at")

  template    ClassTemplate?     @relation(fields: \[templateId\], references: \[id\])

  coach       Coach              @relation(fields: \[coachId\], references: \[id\])

  bookings    Booking\[\]

  commissions CommissionRecord\[\]

  @@index(\[coachId, startTime\])

  @@index(\[startTime, status\])

  @@map("class\_instances")

}

model Booking {

  id              String        @id @default(uuid()) @db.Uuid

  memberId        String        @map("member\_id") @db.Uuid

  classInstanceId String        @map("class\_instance\_id") @db.Uuid

  membershipId    String?       @map("membership\_id") @db.Uuid

  status          BookingStatus @default(CONFIRMED)

  waitlistPosition Int?         @map("waitlist\_position")

  bookedAt        DateTime      @default(now()) @map("booked\_at")

  cancelledAt     DateTime?     @map("cancelled\_at")

  cancelReason    String?       @map("cancel\_reason")

  sessionDeducted Boolean       @default(false) @map("session\_deducted")

  googleEventId   String?       @map("google\_event\_id")

  member        Member        @relation(fields: \[memberId\], references: \[id\])

  classInstance ClassInstance @relation(fields: \[classInstanceId\], references: \[id\])

  membership    Membership?   @relation(fields: \[membershipId\], references: \[id\])

  checkIn       CheckIn?

  @@index(\[memberId, status\])

  @@index(\[classInstanceId, status\])

  @@index(\[classInstanceId, waitlistPosition\])

  @@map("bookings")

}

model Payment {

  id                String        @id @default(uuid()) @db.Uuid

  memberId          String        @map("member\_id") @db.Uuid

  amount            Decimal       @db.Decimal(10, 2\)

  currency          String        @default("TWD") @db.Char(3)

  method            PaymentMethod

  status            PaymentStatus @default(PENDING)

  merchantTradeNo   String        @unique @map("merchant\_trade\_no")

  externalTxnId     String?       @map("external\_txn\_id")

  rawRequest        Json?         @map("raw\_request")

  rawResponse       Json?         @map("raw\_response")

  idempotencyKey    String?       @unique @map("idempotency\_key")

  paidAt            DateTime?     @map("paid\_at")

  createdAt         DateTime      @default(now()) @map("created\_at")

  updatedAt         DateTime      @updatedAt @map("updated\_at")

  member  Member        @relation(fields: \[memberId\], references: \[id\])

  items   PaymentItem\[\]

  invoice Invoice?

  refunds Refund\[\]

  @@index(\[memberId, status\])

  @@index(\[createdAt\])

  @@map("payments")

}

model PaymentItem {

  id             String   @id @default(uuid()) @db.Uuid

  paymentId      String   @map("payment\_id") @db.Uuid

  itemType       String   @map("item\_type") // MEMBERSHIP / RENEWAL / PRODUCT / LATE\_FEE

  referenceId    String?  @map("reference\_id") @db.Uuid

  description    String

  quantity       Int      @default(1)

  unitPrice      Decimal  @db.Decimal(10, 2\) @map("unit\_price")

  membershipId   String?  @map("membership\_id") @db.Uuid

  payment    Payment     @relation(fields: \[paymentId\], references: \[id\])

  membership Membership? @relation(fields: \[membershipId\], references: \[id\])

  @@map("payment\_items")

}

model Subscription {

  id                String             @id @default(uuid()) @db.Uuid

  memberId          String             @map("member\_id") @db.Uuid

  membershipId      String             @unique @map("membership\_id") @db.Uuid

  planId            String             @map("plan\_id") @db.Uuid

  ecpayCreditToken  String?            @map("ecpay\_credit\_token")

  nextChargeDate    DateTime           @map("next\_charge\_date") @db.Date

  lastChargedAt     DateTime?          @map("last\_charged\_at")

  status            SubscriptionStatus @default(ACTIVE)

  failedAttempts    Int                @default(0) @map("failed\_attempts")

  createdAt         DateTime           @default(now()) @map("created\_at")

  updatedAt         DateTime           @updatedAt @map("updated\_at")

  member     Member     @relation(fields: \[memberId\], references: \[id\])

  membership Membership @relation(fields: \[membershipId\], references: \[id\])

  plan       Plan       @relation(fields: \[planId\], references: \[id\])

  @@index(\[status, nextChargeDate\])

  @@map("subscriptions")

}

model Invoice {

  id               String             @id @default(uuid()) @db.Uuid

  paymentId        String             @unique @map("payment\_id") @db.Uuid

  invoiceNumber    String?            @unique @map("invoice\_number")

  randomCode       String?            @map("random\_code") @db.Char(4)

  issuedAt         DateTime?          @map("issued\_at")

  buyerIdentifier  String?            @map("buyer\_identifier") // 統編

  buyerName        String?            @map("buyer\_name")

  carrierType      InvoiceCarrierType @map("carrier\_type")

  carrierId        String?            @map("carrier\_id")        // /ABC1234

  donateNpoBan     String?            @map("donate\_npo\_ban")

  salesAmount      Decimal            @db.Decimal(10, 2\) @map("sales\_amount")

  taxAmount        Decimal            @db.Decimal(10, 2\) @map("tax\_amount")

  totalAmount      Decimal            @db.Decimal(10, 2\) @map("total\_amount")

  status           InvoiceStatus      @default(PENDING)

  ecpayInvoiceId   String?            @map("ecpay\_invoice\_id")

  rawResponse      Json?              @map("raw\_response")

  createdAt        DateTime           @default(now()) @map("created\_at")

  payment    Payment  @relation(fields: \[paymentId\], references: \[id\])

  allowances Refund\[\]

  @@map("invoices")

}

model Refund {

  id                    String       @id @default(uuid()) @db.Uuid

  paymentId             String       @map("payment\_id") @db.Uuid

  amount                Decimal      @db.Decimal(10, 2\)

  reason                String

  reasonDetail          String?      @map("reason\_detail")

  status                RefundStatus @default(PENDING)

  invoiceAllowanceRef   String?      @map("invoice\_allowance\_ref") @db.Uuid

  refundedAt            DateTime?    @map("refunded\_at")

  approvedById          String?      @map("approved\_by\_id") @db.Uuid

  rawResponse           Json?        @map("raw\_response")

  createdAt             DateTime     @default(now()) @map("created\_at")

  payment          Payment  @relation(fields: \[paymentId\], references: \[id\])

  invoiceAllowance Invoice? @relation(fields: \[invoiceAllowanceRef\], references: \[id\])

  approvedBy       User?    @relation("ApprovedBy", fields: \[approvedById\], references: \[id\])

  @@map("refunds")

}

model CommissionRule {

  id            String   @id @default(uuid()) @db.Uuid

  coachId       String   @map("coach\_id") @db.Uuid

  classType     ClassType @map("class\_type")

  ruleType      String   @map("rule\_type") // FIXED / PERCENTAGE / TIERED

  value         Decimal  @db.Decimal(10, 2\)

  effectiveFrom DateTime @map("effective\_from") @db.Date

  effectiveTo   DateTime? @map("effective\_to") @db.Date

  coach Coach @relation(fields: \[coachId\], references: \[id\])

  @@index(\[coachId, effectiveFrom\])

  @@map("commission\_rules")

}

model CommissionRecord {

  id                 String           @id @default(uuid()) @db.Uuid

  coachId            String           @map("coach\_id") @db.Uuid

  classInstanceId    String           @map("class\_instance\_id") @db.Uuid

  bookingId          String?          @map("booking\_id") @db.Uuid

  amount             Decimal          @db.Decimal(10, 2\)

  calculationDetail  Json             @map("calculation\_detail")

  period             String           // '2026-04'

  status             CommissionStatus @default(PENDING)

  settledAt          DateTime?        @map("settled\_at")

  createdAt          DateTime         @default(now()) @map("created\_at")

  coach         Coach         @relation(fields: \[coachId\], references: \[id\])

  classInstance ClassInstance @relation(fields: \[classInstanceId\], references: \[id\])

  @@index(\[coachId, period\])

  @@index(\[period, status\])

  @@map("commission\_records")

}

model CheckIn {

  id            String        @id @default(uuid()) @db.Uuid

  memberId      String        @map("member\_id") @db.Uuid

  bookingId     String?       @unique @map("booking\_id") @db.Uuid

  checkedInAt   DateTime      @default(now()) @map("checked\_in\_at")

  checkedOutAt  DateTime?     @map("checked\_out\_at")

  method        CheckInMethod

  deviceId      String?       @map("device\_id")

  location      String?

  member  Member   @relation(fields: \[memberId\], references: \[id\])

  booking Booking? @relation(fields: \[bookingId\], references: \[id\])

  @@index(\[memberId, checkedInAt\])

  @@map("check\_ins")

}

model AuditLog {

  id         String   @id @default(uuid()) @db.Uuid

  userId     String?  @map("user\_id") @db.Uuid

  action     String

  entityType String   @map("entity\_type")

  entityId   String?  @map("entity\_id") @db.Uuid

  diff       Json?

  ipAddress  String?  @map("ip\_address")

  createdAt  DateTime @default(now()) @map("created\_at")

  @@index(\[entityType, entityId\])

  @@index(\[userId, createdAt\])

  @@map("audit\_logs")

}

### 6.2 Raw SQL Migration（補 EXCLUDE 約束）

Prisma 不支援 `EXCLUDE USING gist`，在 `prisma/migrations/00000000000001_add_exclusion_constraints/migration.sql` 加入：

\-- 需要 btree\_gist 擴充

CREATE EXTENSION IF NOT EXISTS btree\_gist;

\-- 同一教練在同一時段不能有兩堂已排程的課

ALTER TABLE class\_instances

  ADD CONSTRAINT class\_instances\_coach\_time\_excl

  EXCLUDE USING gist (

    coach\_id WITH \=,

    tstzrange(start\_time, end\_time) WITH &&

  )

  WHERE (status \= 'SCHEDULED');

\-- 同一會員同時段不能有兩張重疊的同類型 ACTIVE 會籍（TIME\_BASED）

\-- 這個約束比較複雜，需要子查詢。改用 application-level 驗證 \+ unique partial index

CREATE UNIQUE INDEX memberships\_active\_time\_based\_per\_member

  ON memberships(member\_id)

  WHERE status \= 'ACTIVE';

\-- 註：如果允許會員同時持有多張不同類型的會籍（例如月卡 \+ PT 包堂），

\-- 應改為 (member\_id, plan\_type) 複合索引。請依業務決定。

### 6.3 Seed 資料 (`prisma/seed.ts`)

import { PrismaClient, UserRole, PlanType, ClassType } from '@prisma/client';

import \* as bcrypt from 'bcrypt';

const prisma \= new PrismaClient();

async function main() {

  // Admin

  const adminPassword \= await bcrypt.hash('admin123\!', 10);

  await prisma.user.upsert({

    where: { email: 'admin@gym.local' },

    update: {},

    create: {

      email: 'admin@gym.local',

      passwordHash: adminPassword,

      role: UserRole.ADMIN,

    },

  });

  // Sample plans

  await prisma.plan.createMany({

    data: \[

      {

        name: '月卡',

        type: PlanType.TIME\_BASED,

        price: 2000,

        durationDays: 30,

        allowedClassTypes: \[ClassType.LARGE\_GROUP\],

        cancelDeadlineHours: 12,

      },

      {

        name: '季票',

        type: PlanType.TIME\_BASED,

        price: 5400,

        durationDays: 90,

        allowedClassTypes: \[ClassType.LARGE\_GROUP\],

      },

      {

        name: '10 次卡',

        type: PlanType.SESSION\_BASED,

        price: 3000,

        durationDays: 180,

        sessionCount: 10,

        allowedClassTypes: \[ClassType.SMALL\_GROUP\],

      },

      {

        name: 'PT 10 堂',

        type: PlanType.PT\_PACKAGE,

        price: 18000,

        durationDays: 180,

        sessionCount: 10,

        allowedClassTypes: \[ClassType.ONE\_ON\_ONE\],

        cancelDeadlineHours: 24,

      },

    \],

    skipDuplicates: true,

  });

  // Sample class templates

  await prisma.classTemplate.createMany({

    data: \[

      {

        name: '一對一個人訓練',

        classType: ClassType.ONE\_ON\_ONE,

        defaultCapacity: 1,

        durationMinutes: 60,

        requiredPlanTypes: \[PlanType.PT\_PACKAGE\],

      },

      {

        name: '小班肌力訓練',

        classType: ClassType.SMALL\_GROUP,

        defaultCapacity: 6,

        durationMinutes: 60,

        requiredPlanTypes: \[PlanType.SESSION\_BASED, PlanType.GROUP\_PACKAGE\],

      },

      {

        name: '團體有氧',

        classType: ClassType.LARGE\_GROUP,

        defaultCapacity: 20,

        durationMinutes: 45,

        requiredPlanTypes: \[PlanType.TIME\_BASED\],

      },

    \],

    skipDuplicates: true,

  });

  console.log('✓ Seed completed');

}

main().finally(() \=\> prisma.$disconnect());

---

## 7\. 共用基礎設施

### 7.1 `PrismaService`

`src/prisma/prisma.service.ts`:

import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';

import { PrismaClient } from '@prisma/client';

@Injectable()

export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {

  async onModuleInit() {

    await this.$connect();

  }

  async onModuleDestroy() {

    await this.$disconnect();

  }

}

`src/prisma/prisma.module.ts`:

import { Global, Module } from '@nestjs/common';

import { PrismaService } from './prisma.service';

@Global()

@Module({

  providers: \[PrismaService\],

  exports: \[PrismaService\],

})

export class PrismaModule {}

### 7.2 Zod Validation Pipe

`src/common/pipes/zod-validation.pipe.ts`:

import { PipeTransform, BadRequestException } from '@nestjs/common';

import { ZodSchema } from 'zod';

export class ZodValidationPipe implements PipeTransform {

  constructor(private schema: ZodSchema) {}

  transform(value: unknown) {

    const result \= this.schema.safeParse(value);

    if (\!result.success) {

      throw new BadRequestException({

        message: 'Validation failed',

        errors: result.error.flatten(),

      });

    }

    return result.data;

  }

}

### 7.3 全域錯誤過濾器

`src/common/filters/http-exception.filter.ts`:

import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus } from '@nestjs/common';

import { Request, Response } from 'express';

import { Prisma } from '@prisma/client';

@Catch()

export class AllExceptionsFilter implements ExceptionFilter {

  catch(exception: unknown, host: ArgumentsHost) {

    const ctx \= host.switchToHttp();

    const res \= ctx.getResponse\<Response\>();

    const req \= ctx.getRequest\<Request\>();

    let status \= HttpStatus.INTERNAL\_SERVER\_ERROR;

    let payload: any \= { message: 'Internal server error' };

    if (exception instanceof HttpException) {

      status \= exception.getStatus();

      payload \= exception.getResponse();

    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {

      // 唯一性衝突

      if (exception.code \=== 'P2002') {

        status \= HttpStatus.CONFLICT;

        payload \= { message: 'Resource already exists', fields: exception.meta?.target };

      }

      // 外鍵約束

      else if (exception.code \=== 'P2003') {

        status \= HttpStatus.BAD\_REQUEST;

        payload \= { message: 'Referenced resource not found' };

      }

      // EXCLUDE 約束

      else if (exception.code \=== 'P2010' || (exception.message || '').includes('exclusion')) {

        status \= HttpStatus.CONFLICT;

        payload \= { message: 'Time slot already booked' };

      }

    }

    res.status(status).json({

      ...((typeof payload \=== 'string') ? { message: payload } : payload),

      timestamp: new Date().toISOString(),

      path: req.url,

    });

  }

}

### 7.4 事件型別

`src/events/events.types.ts`:

export enum AppEvent {

  MemberCreated \= 'member.created',

  MembershipActivated \= 'membership.activated',

  MembershipSuspended \= 'membership.suspended',

  MembershipResumed \= 'membership.resumed',

  MembershipExpiringSoon \= 'membership.expiring.soon',

  BookingCreated \= 'booking.created',

  BookingCancelled \= 'booking.cancelled',

  BookingNoShow \= 'booking.no\_show',

  PaymentSucceeded \= 'payment.succeeded',

  PaymentFailed \= 'payment.failed',

  AttendanceRecorded \= 'attendance.recorded',

}

export interface MembershipSuspendedEvent {

  membershipId: string;

  memberId: string;

  startDate: Date;

  endDate: Date | null;

  reason: string;

}

export interface BookingCreatedEvent {

  bookingId: string;

  memberId: string;

  classInstanceId: string;

  coachId: string;

}

export interface BookingCancelledEvent {

  bookingId: string;

  classInstanceId: string;

  cancelledAt: Date;

  wasWaitlisted: boolean;

}

export interface PaymentSucceededEvent {

  paymentId: string;

  memberId: string;

  amount: number;

  membershipIds: string\[\];

}

### 7.5 應用根模組

`src/app.module.ts`:

import { Module } from '@nestjs/common';

import { ConfigModule, ConfigService } from '@nestjs/config';

import { EventEmitterModule } from '@nestjs/event-emitter';

import { ScheduleModule } from '@nestjs/schedule';

import { BullModule } from '@nestjs/bullmq';

import { LoggerModule } from 'nestjs-pino';

import { ThrottlerModule } from '@nestjs/throttler';

import { APP\_FILTER, APP\_GUARD } from '@nestjs/core';

import { PrismaModule } from './prisma/prisma.module';

import { AuthModule } from './modules/auth/auth.module';

import { MembersModule } from './modules/members/members.module';

import { MembershipsModule } from './modules/memberships/memberships.module';

import { SchedulingModule } from './modules/scheduling/scheduling.module';

import { BillingModule } from './modules/billing/billing.module';

import { AttendanceModule } from './modules/attendance/attendance.module';

import { NotificationsModule } from './modules/notifications/notifications.module';

import { IntegrationsModule } from './modules/integrations/integrations.module';

import { JobsModule } from './jobs/jobs.module';

import { AllExceptionsFilter } from './common/filters/http-exception.filter';

import { JwtAuthGuard } from './common/guards/jwt-auth.guard';

@Module({

  imports: \[

    ConfigModule.forRoot({ isGlobal: true }),

    LoggerModule.forRoot({

      pinoHttp: {

        transport: process.env.NODE\_ENV \!== 'production'

          ? { target: 'pino-pretty' } : undefined,

      },

    }),

    EventEmitterModule.forRoot(),

    ScheduleModule.forRoot(),

    ThrottlerModule.forRoot(\[{ ttl: 60000, limit: 100 }\]),

    BullModule.forRootAsync({

      inject: \[ConfigService\],

      useFactory: (cfg: ConfigService) \=\> ({

        connection: {

          host: cfg.get('REDIS\_HOST'),

          port: cfg.get('REDIS\_PORT'),

          password: cfg.get('REDIS\_PASSWORD'),

        },

      }),

    }),

    PrismaModule,

    AuthModule,

    MembersModule,

    MembershipsModule,

    SchedulingModule,

    BillingModule,

    AttendanceModule,

    NotificationsModule,

    IntegrationsModule,

    JobsModule,

  \],

  providers: \[

    { provide: APP\_FILTER, useClass: AllExceptionsFilter },

    { provide: APP\_GUARD, useClass: JwtAuthGuard },

  \],

})

export class AppModule {}

### 7.6 `main.ts`

import { NestFactory } from '@nestjs/core';

import { ValidationPipe } from '@nestjs/common';

import { Logger } from 'nestjs-pino';

import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';

import { AppModule } from './app.module';

async function bootstrap() {

  const app \= await NestFactory.create(AppModule, { bufferLogs: true });

  app.useLogger(app.get(Logger));

  app.setGlobalPrefix('api/v1');

  app.enableCors();

  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));

  if (process.env.NODE\_ENV \!== 'production') {

    const swaggerConfig \= new DocumentBuilder()

      .setTitle('Gym API')

      .setVersion('1.0')

      .addBearerAuth()

      .build();

    const doc \= SwaggerModule.createDocument(app, swaggerConfig);

    SwaggerModule.setup('api/docs', app, doc);

  }

  const port \= process.env.PORT || 3000;

  await app.listen(port);

}

bootstrap();

---

## 8\. 模組 1：Auth

### 8.1 職責

- 登入（email \+ password、未來可擴充 LINE Login）  
- JWT access token \+ refresh token  
- Role-based guards (`ADMIN / COACH / STAFF / MEMBER`)

### 8.2 DTOs

import { z } from 'zod';

export const LoginSchema \= z.object({

  email: z.string().email(),

  password: z.string().min(8),

});

export type LoginDto \= z.infer\<typeof LoginSchema\>;

export const RefreshSchema \= z.object({ refreshToken: z.string() });

export type RefreshDto \= z.infer\<typeof RefreshSchema\>;

### 8.3 `AuthService`

import { Injectable, UnauthorizedException } from '@nestjs/common';

import { JwtService } from '@nestjs/jwt';

import \* as bcrypt from 'bcrypt';

import { PrismaService } from '@/prisma/prisma.service';

import { ConfigService } from '@nestjs/config';

@Injectable()

export class AuthService {

  constructor(

    private prisma: PrismaService,

    private jwt: JwtService,

    private cfg: ConfigService,

  ) {}

  async login(email: string, password: string) {

    const user \= await this.prisma.user.findUnique({ where: { email } });

    if (\!user || \!user.isActive) throw new UnauthorizedException('Invalid credentials');

    const ok \= await bcrypt.compare(password, user.passwordHash);

    if (\!ok) throw new UnauthorizedException('Invalid credentials');

    return this.issueTokens(user.id, user.role);

  }

  async refresh(refreshToken: string) {

    try {

      const payload \= this.jwt.verify(refreshToken, {

        secret: this.cfg.get('JWT\_REFRESH\_SECRET'),

      });

      return this.issueTokens(payload.sub, payload.role);

    } catch {

      throw new UnauthorizedException('Invalid refresh token');

    }

  }

  private async issueTokens(userId: string, role: string) {

    const payload \= { sub: userId, role };

    const accessToken \= this.jwt.sign(payload, {

      secret: this.cfg.get('JWT\_SECRET'),

      expiresIn: this.cfg.get('JWT\_EXPIRES\_IN'),

    });

    const refreshToken \= this.jwt.sign(payload, {

      secret: this.cfg.get('JWT\_REFRESH\_SECRET'),

      expiresIn: this.cfg.get('JWT\_REFRESH\_EXPIRES\_IN'),

    });

    return { accessToken, refreshToken };

  }

}

### 8.4 Guards & Decorators

`src/common/decorators/roles.decorator.ts`:

import { SetMetadata } from '@nestjs/common';

import { UserRole } from '@prisma/client';

export const ROLES\_KEY \= 'roles';

export const Roles \= (...roles: UserRole\[\]) \=\> SetMetadata(ROLES\_KEY, roles);

`src/common/guards/roles.guard.ts`:

import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';

import { Reflector } from '@nestjs/core';

import { ROLES\_KEY } from '../decorators/roles.decorator';

@Injectable()

export class RolesGuard implements CanActivate {

  constructor(private reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {

    const required \= this.reflector.getAllAndOverride\<string\[\]\>(ROLES\_KEY, \[

      ctx.getHandler(), ctx.getClass(),

    \]);

    if (\!required) return true;

    const { user } \= ctx.switchToHttp().getRequest();

    if (\!required.includes(user.role)) throw new ForbiddenException();

    return true;

  }

}

### 8.5 API

| Method | Path | Body | Response |
| :---- | :---- | :---- | :---- |
| POST | `/auth/login` | `{email, password}` | `{accessToken, refreshToken}` |
| POST | `/auth/refresh` | `{refreshToken}` | `{accessToken, refreshToken}` |
| POST | `/auth/logout` | \- | `204` (blacklist token in Redis 可選) |

---

## 9\. 模組 2：Members

### 9.1 職責

會員 CRUD、健康問卷 (PAR-Q)、緊急聯絡人、狀態管理。

### 9.2 DTOs

export const CreateMemberSchema \= z.object({

  name: z.string().min(1).max(50),

  phone: z.string().regex(/^09\\d{8}$/, 'Invalid TW mobile'),

  email: z.string().email().optional(),

  dob: z.string().datetime().optional(),

  gender: z.enum(\['M', 'F', 'OTHER'\]).optional(),

  emergencyContact: z.object({

    name: z.string(),

    phone: z.string(),

    relation: z.string(),

  }).optional(),

  healthProfile: z.object({

    parqAnswers: z.record(z.boolean()),

    injuries: z.array(z.string()).optional(),

    medications: z.array(z.string()).optional(),

    chronicConditions: z.array(z.string()).optional(),

  }).optional(),

});

### 9.3 Service 核心邏輯

@Injectable()

export class MembersService {

  constructor(private prisma: PrismaService, private events: EventEmitter2) {}

  async create(dto: CreateMemberDto) {

    const memberNo \= await this.generateMemberNo();

    const member \= await this.prisma.member.create({

      data: { ...dto, memberNo },

    });

    this.events.emit(AppEvent.MemberCreated, { memberId: member.id });

    return member;

  }

  async findAll(params: { page: number; limit: number; status?: MemberStatus; search?: string }) {

    const { page, limit, status, search } \= params;

    const where: Prisma.MemberWhereInput \= {

      ...(status && { status }),

      ...(search && {

        OR: \[

          { name: { contains: search, mode: 'insensitive' } },

          { phone: { contains: search } },

          { memberNo: { contains: search } },

        \],

      }),

    };

    const \[total, items\] \= await this.prisma.$transaction(\[

      this.prisma.member.count({ where }),

      this.prisma.member.findMany({

        where, skip: (page \- 1\) \* limit, take: limit,

        orderBy: { createdAt: 'desc' },

      }),

    \]);

    return { total, items, page, limit };

  }

  private async generateMemberNo(): Promise\<string\> {

    const count \= await this.prisma.member.count();

    return \`M${String(count \+ 1).padStart(5, '0')}\`;

  }

}

### 9.4 API

| Method | Path | Roles | 說明 |
| :---- | :---- | :---- | :---- |
| POST | `/members` | ADMIN, STAFF | 建立會員 |
| GET | `/members` | ADMIN, STAFF, COACH | 列表（分頁、搜尋） |
| GET | `/members/:id` | ADMIN, STAFF, COACH | 單一會員 |
| PATCH | `/members/:id` | ADMIN, STAFF | 更新 |
| PATCH | `/members/:id/status` | ADMIN | 改狀態 |
| POST | `/members/:id/health-profile` | ADMIN, STAFF | 更新健康問卷 |

---

## 10\. 模組 3：Memberships

### 10.1 職責

- 方案 CRUD  
- 開卡（建立 membership）  
- 暫停 / 恢復  
- 續約  
- 到期與提醒

### 10.2 `MembershipsService` 核心邏輯

@Injectable()

export class MembershipsService {

  constructor(

    private prisma: PrismaService,

    private events: EventEmitter2,

    @InjectQueue('membership') private queue: Queue,

  ) {}

  /\*\* 開卡 \*/

  async create(dto: CreateMembershipDto) {

    const plan \= await this.prisma.plan.findUniqueOrThrow({ where: { id: dto.planId } });

    return this.prisma.$transaction(async (tx) \=\> {

      const startDate \= new Date(dto.startDate);

      const endDate \= plan.durationDays

        ? addDays(startDate, plan.durationDays)

        : addDays(startDate, 365); // 次卡/包堂預設 1 年有效

      const membership \= await tx.membership.create({

        data: {

          memberId: dto.memberId,

          planId: plan.id,

          startDate,

          endDate,

          originalEndDate: endDate,

          remainingSessions: plan.sessionCount,

          totalSessions: plan.sessionCount,

          status: dto.activateImmediately ? 'ACTIVE' : 'PENDING',

          pricePaid: dto.pricePaid ?? plan.price,

        },

      });

      if (membership.status \=== 'ACTIVE') {

        this.events.emit(AppEvent.MembershipActivated, { membershipId: membership.id });

      }

      return membership;

    });

  }

}

### 10.3 暫停邏輯（最關鍵）

@Injectable()

export class SuspensionsService {

  constructor(

    private prisma: PrismaService,

    private events: EventEmitter2,

    @InjectQueue('membership') private queue: Queue,

  ) {}

  async suspend(membershipId: string, dto: SuspendMembershipDto, userId: string) {

    return this.prisma.$transaction(async (tx) \=\> {

      // 1\. 取會籍 \+ 方案 \+ lock

      const m \= await tx.membership.findUniqueOrThrow({

        where: { id: membershipId },

        include: { plan: true, suspensions: true },

      });

      // 2\. 驗證

      if (m.status \!== 'ACTIVE') {

        throw new BadRequestException('Only ACTIVE membership can be suspended');

      }

      const startDate \= new Date(dto.startDate);

      const endDate \= dto.endDate ? new Date(dto.endDate) : null;

      if (startDate \< new Date()) {

        throw new BadRequestException('Cannot suspend retroactively');

      }

      if (endDate && endDate \<= startDate) {

        throw new BadRequestException('endDate must be after startDate');

      }

      if (dto.reason \=== 'INJURY' && \!dto.medicalCertUrl) {

        throw new BadRequestException('Medical certificate required for injury');

      }

      // 3\. 年度配額檢查

      const thisYear \= new Date().getFullYear();

      const usedDays \= m.suspensions

        .filter(s \=\> s.startDate.getFullYear() \=== thisYear)

        .reduce((sum, s) \=\> sum \+ (s.daysExtended ?? this.daysBetween(s.startDate, s.endDate ?? new Date())), 0);

      const requestDays \= endDate ? this.daysBetween(startDate, endDate) : 0;

      if (usedDays \+ requestDays \> m.plan.maxSuspendDaysYearly) {

        throw new BadRequestException(

          \`Exceeds yearly quota (${m.plan.maxSuspendDaysYearly} days). Used: ${usedDays}, requested: ${requestDays}\`,

        );

      }

      // 4\. 建立暫停紀錄

      const suspension \= await tx.membershipSuspension.create({

        data: {

          membershipId,

          startDate,

          endDate,

          reason: dto.reason,

          reasonDetail: dto.reasonDetail,

          daysExtended: endDate ? requestDays : null,

          medicalCertUrl: dto.medicalCertUrl,

          approvedById: userId,

        },

      });

      // 5\. 更新會籍

      const startsToday \= isSameDay(startDate, new Date());

      await tx.membership.update({

        where: { id: membershipId },

        data: {

          status: startsToday ? 'SUSPENDED' : 'ACTIVE',

          endDate: endDate ? addDays(m.endDate, requestDays) : m.endDate,

        },

      });

      // 6\. 若立即生效：取消期間內預約（不罰）

      if (startsToday) {

        await tx.booking.updateMany({

          where: {

            memberId: m.memberId,

            status: { in: \['CONFIRMED', 'WAITLIST'\] },

            classInstance: { startTime: { gte: startDate, lte: endDate ?? new Date('2999-12-31') } },

          },

          data: { status: 'CANCELLED', cancelReason: 'MEMBERSHIP\_SUSPENDED', cancelledAt: new Date() },

        });

      }

      // 7\. 暫停訂閱

      await tx.subscription.updateMany({

        where: { membershipId, status: 'ACTIVE' },

        data: { status: 'PAUSED' },

      });

      // 8\. 排程：到期自動恢復

      if (endDate) {

        await this.queue.add('auto-resume', { suspensionId: suspension.id }, {

          delay: endDate.getTime() \- Date.now(),

          attempts: 3,

        });

      }

      // 9\. 發事件

      this.events.emit(AppEvent.MembershipSuspended, {

        membershipId, memberId: m.memberId, startDate, endDate, reason: dto.reason,

      });

      return suspension;

    });

  }

  async resume(membershipId: string) {

    return this.prisma.$transaction(async (tx) \=\> {

      const m \= await tx.membership.findUniqueOrThrow({

        where: { id: membershipId },

        include: { suspensions: { where: { endDate: null }, take: 1 } },

      });

      if (m.status \!== 'SUSPENDED') throw new BadRequestException('Not in SUSPENDED state');

      const activeSuspension \= m.suspensions\[0\];

      if (\!activeSuspension) throw new BadRequestException('No active suspension found');

      const resumeDate \= new Date();

      const daysExtended \= this.daysBetween(activeSuspension.startDate, resumeDate);

      await tx.membershipSuspension.update({

        where: { id: activeSuspension.id },

        data: { endDate: resumeDate, daysExtended },

      });

      await tx.membership.update({

        where: { id: membershipId },

        data: {

          status: 'ACTIVE',

          endDate: addDays(m.originalEndDate, this.totalSuspensionDays(m.id)),

        },

      });

      await tx.subscription.updateMany({

        where: { membershipId, status: 'PAUSED' },

        data: { status: 'ACTIVE' },

      });

      this.events.emit(AppEvent.MembershipResumed, { membershipId });

    });

  }

  private daysBetween(a: Date, b: Date): number {

    return Math.ceil((b.getTime() \- a.getTime()) / 86400000);

  }

}

### 10.4 到期提醒排程

@Injectable()

export class ExpiryScheduler {

  constructor(

    private prisma: PrismaService,

    private events: EventEmitter2,

  ) {}

  // 每天 09:00 執行

  @Cron('0 9 \* \* \*', { timeZone: 'Asia/Taipei' })

  async sendExpiryReminders() {

    const thresholds \= \[7, 3, 1\];

    for (const days of thresholds) {

      const target \= addDays(new Date(), days);

      const memberships \= await this.prisma.membership.findMany({

        where: {

          status: 'ACTIVE',

          endDate: {

            gte: startOfDay(target),

            lte: endOfDay(target),

          },

        },

        include: { member: true, plan: true },

      });

      for (const m of memberships) {

        this.events.emit(AppEvent.MembershipExpiringSoon, {

          membershipId: m.id, memberId: m.memberId, daysLeft: days,

        });

      }

    }

  }

  // 每天 00:05 掃描已過期會籍

  @Cron('5 0 \* \* \*', { timeZone: 'Asia/Taipei' })

  async markExpired() {

    await this.prisma.membership.updateMany({

      where: { status: 'ACTIVE', endDate: { lt: new Date() } },

      data: { status: 'EXPIRED' },

    });

  }

}

### 10.5 API

| Method | Path | 說明 |
| :---- | :---- | :---- |
| GET | `/plans` | 列出所有可購買方案 |
| POST | `/plans` | (ADMIN) 建立方案 |
| PATCH | `/plans/:id` | (ADMIN) 更新方案 |
| POST | `/memberships` | (ADMIN, STAFF) 開卡 |
| GET | `/members/:id/memberships` | 會員的會籍列表 |
| POST | `/memberships/:id/suspend` | (ADMIN, STAFF) 暫停 |
| POST | `/memberships/:id/resume` | (ADMIN, STAFF) 恢復 |
| POST | `/memberships/:id/renew` | 續約（建立新 membership） |
| PATCH | `/memberships/:id/auto-renew` | 切換自動續約 |
| GET | `/memberships/expiring?days=7` | 即將到期清單 |

---

## 11\. 模組 4：Scheduling

### 11.1 職責

- 課程範本、課表（class\_instance）CRUD  
- 預約、候補、取消、改期  
- 不同課類型的策略模式  
- Google Calendar 同步（委派給 Integrations）

### 11.2 Booking Strategy 介面

// strategies/booking-strategy.interface.ts

export interface BookingContext {

  member: Member;

  classInstance: ClassInstance & { template: ClassTemplate | null };

  membership: Membership & { plan: Plan };

  now: Date;

}

export interface CancelContext {

  booking: Booking & { classInstance: ClassInstance };

  membership: Membership & { plan: Plan };

  now: Date;

}

export interface CancelResult {

  deductSession: boolean;

  refundPayment: boolean;

  promoteWaitlist: boolean;

}

export interface BookingStrategy {

  validate(ctx: BookingContext): Promise\<void\>;

  book(ctx: BookingContext, tx: Prisma.TransactionClient): Promise\<Booking\>;

  cancel(ctx: CancelContext, tx: Prisma.TransactionClient): Promise\<CancelResult\>;

}

### 11.3 小班策略（含候補）

// strategies/small-group.strategy.ts

@Injectable()

export class SmallGroupStrategy implements BookingStrategy {

  async validate(ctx: BookingContext) {

    const { member, classInstance, membership, now } \= ctx;

    if (membership.status \!== 'ACTIVE') {

      throw new BadRequestException('Membership not active');

    }

    if (\!membership.plan.allowedClassTypes.includes(classInstance.classType)) {

      throw new BadRequestException('Plan does not cover this class type');

    }

    if (membership.remainingSessions \!== null && membership.remainingSessions \<= 0\) {

      throw new BadRequestException('No remaining sessions');

    }

    if (classInstance.endTime \< now) {

      throw new BadRequestException('Class already ended');

    }

    if (membership.plan.minAdvanceHours) {

      const hoursUntil \= (classInstance.startTime.getTime() \- now.getTime()) / 3600000;

      if (hoursUntil \< membership.plan.minAdvanceHours) {

        throw new BadRequestException(\`Must book ${membership.plan.minAdvanceHours}h in advance\`);

      }

    }

  }

  async book(ctx: BookingContext, tx: Prisma.TransactionClient) {

    const { classInstance, member, membership } \= ctx;

    // 用 SELECT FOR UPDATE 鎖 class\_instance 避免超賣

    const locked \= await tx.$queryRaw\<ClassInstance\[\]\>\`

      SELECT \* FROM class\_instances WHERE id \= ${classInstance.id}::uuid FOR UPDATE

    \`;

    const current \= locked\[0\];

    const isFull \= current.booked\_count \>= current.capacity;

    const status \= isFull ? 'WAITLIST' : 'CONFIRMED';

    const waitlistPosition \= isFull ? current.waitlist\_count \+ 1 : null;

    const booking \= await tx.booking.create({

      data: {

        memberId: member.id,

        classInstanceId: classInstance.id,

        membershipId: membership.id,

        status,

        waitlistPosition,

      },

    });

    if (isFull) {

      await tx.classInstance.update({

        where: { id: classInstance.id },

        data: { waitlistCount: { increment: 1 } },

      });

    } else {

      await tx.classInstance.update({

        where: { id: classInstance.id },

        data: { bookedCount: { increment: 1 } },

      });

      // 扣次（僅 SESSION\_BASED / GROUP\_PACKAGE）

      if (membership.plan.type \!== 'TIME\_BASED' && membership.remainingSessions \!== null) {

        await tx.membership.update({

          where: { id: membership.id },

          data: { remainingSessions: { decrement: 1 } },

        });

        await tx.booking.update({ where: { id: booking.id }, data: { sessionDeducted: true } });

      }

    }

    return booking;

  }

  async cancel(ctx: CancelContext, tx: Prisma.TransactionClient): Promise\<CancelResult\> {

    const { booking, membership, now } \= ctx;

    const hoursBefore \= (booking.classInstance.startTime.getTime() \- now.getTime()) / 3600000;

    const deadline \= membership.plan.cancelDeadlineHours;

    const isLate \= hoursBefore \< deadline;

    const wasConfirmed \= booking.status \=== 'CONFIRMED';

    await tx.booking.update({

      where: { id: booking.id },

      data: { status: 'CANCELLED', cancelledAt: now },

    });

    if (wasConfirmed) {

      await tx.classInstance.update({

        where: { id: booking.classInstanceId },

        data: { bookedCount: { decrement: 1 } },

      });

    } else if (booking.status \=== 'WAITLIST') {

      await tx.classInstance.update({

        where: { id: booking.classInstanceId },

        data: { waitlistCount: { decrement: 1 } },

      });

    }

    // 晚取消且未扣次 → 扣次（懲罰）

    // 早取消且已扣次 → 退回一次

    let deductSession \= false;

    if (wasConfirmed && booking.sessionDeducted && \!isLate) {

      await tx.membership.update({

        where: { id: membership.id },

        data: { remainingSessions: { increment: 1 } },

      });

    } else if (wasConfirmed && \!booking.sessionDeducted && isLate) {

      deductSession \= true;

      await tx.membership.update({

        where: { id: membership.id },

        data: { remainingSessions: { decrement: 1 } },

      });

    }

    return {

      deductSession,

      refundPayment: false,

      promoteWaitlist: wasConfirmed,

    };

  }

}

### 11.4 1-on-1 策略

// strategies/one-on-one.strategy.ts

@Injectable()

export class OneOnOneStrategy implements BookingStrategy {

  async validate(ctx: BookingContext) {

    const { membership } \= ctx;

    if (membership.plan.type \!== 'PT\_PACKAGE') {

      throw new BadRequestException('PT package required');

    }

    if ((membership.remainingSessions ?? 0\) \<= 0\) {

      throw new BadRequestException('No remaining sessions');

    }

    // 1-on-1 沒有 waitlist；容量一定是 1

  }

  async book(ctx: BookingContext, tx: Prisma.TransactionClient) {

    const { classInstance, member, membership } \= ctx;

    const locked \= await tx.$queryRaw\<ClassInstance\[\]\>\`

      SELECT \* FROM class\_instances WHERE id \= ${classInstance.id}::uuid FOR UPDATE

    \`;

    if (locked\[0\].booked\_count \>= locked\[0\].capacity) {

      throw new ConflictException('Slot already taken');

    }

    const booking \= await tx.booking.create({

      data: {

        memberId: member.id,

        classInstanceId: classInstance.id,

        membershipId: membership.id,

        status: 'CONFIRMED',

        sessionDeducted: true,

      },

    });

    await tx.classInstance.update({

      where: { id: classInstance.id },

      data: { bookedCount: { increment: 1 } },

    });

    await tx.membership.update({

      where: { id: membership.id },

      data: { remainingSessions: { decrement: 1 } },

    });

    return booking;

  }

  async cancel(ctx: CancelContext, tx: Prisma.TransactionClient): Promise\<CancelResult\> {

    // 1-on-1 的取消政策通常更嚴格（例如 24 小時）

    const { booking, membership, now } \= ctx;

    const hoursBefore \= (booking.classInstance.startTime.getTime() \- now.getTime()) / 3600000;

    const isLate \= hoursBefore \< membership.plan.cancelDeadlineHours;

    await tx.booking.update({

      where: { id: booking.id },

      data: { status: 'CANCELLED', cancelledAt: now },

    });

    await tx.classInstance.update({

      where: { id: booking.classInstanceId },

      data: { bookedCount: { decrement: 1 } },

    });

    if (\!isLate && booking.sessionDeducted) {

      await tx.membership.update({

        where: { id: membership.id },

        data: { remainingSessions: { increment: 1 } },

      });

    }

    return { deductSession: isLate, refundPayment: false, promoteWaitlist: false };

  }

}

### 11.5 `BookingsService`

@Injectable()

export class BookingsService {

  private strategies: Record\<ClassType, BookingStrategy\>;

  constructor(

    private prisma: PrismaService,

    private events: EventEmitter2,

    @InjectQueue('scheduling') private queue: Queue,

    one: OneOnOneStrategy,

    small: SmallGroupStrategy,

    large: SmallGroupStrategy, // 大團課也用 small-group 邏輯

  ) {

    this.strategies \= {

      ONE\_ON\_ONE: one,

      SMALL\_GROUP: small,

      LARGE\_GROUP: large,

    };

  }

  async create(memberId: string, classInstanceId: string, membershipId?: string) {

    return this.prisma.$transaction(async (tx) \=\> {

      const classInstance \= await tx.classInstance.findUniqueOrThrow({

        where: { id: classInstanceId }, include: { template: true },

      });

      const member \= await tx.member.findUniqueOrThrow({ where: { id: memberId } });

      const membership \= await this.pickMembership(tx, memberId, classInstance.classType, membershipId);

      const strategy \= this.strategies\[classInstance.classType\];

      const ctx: BookingContext \= { member, classInstance, membership, now: new Date() };

      await strategy.validate(ctx);

      const booking \= await strategy.book(ctx, tx);

      this.events.emit(AppEvent.BookingCreated, {

        bookingId: booking.id,

        memberId, classInstanceId,

        coachId: classInstance.coachId,

      });

      return booking;

    });

  }

  async cancel(bookingId: string, userId: string, reason: string) {

    return this.prisma.$transaction(async (tx) \=\> {

      const booking \= await tx.booking.findUniqueOrThrow({

        where: { id: bookingId },

        include: {

          classInstance: true,

          membership: { include: { plan: true } },

        },

      });

      if (booking.status \=== 'CANCELLED') throw new BadRequestException('Already cancelled');

      const strategy \= this.strategies\[booking.classInstance.classType\];

      const result \= await strategy.cancel({

        booking, membership: booking.membership\!, now: new Date(),

      }, tx);

      this.events.emit(AppEvent.BookingCancelled, {

        bookingId, classInstanceId: booking.classInstanceId,

        cancelledAt: new Date(), wasWaitlisted: booking.status \=== 'WAITLIST',

      });

      if (result.promoteWaitlist) {

        await this.queue.add('promote-waitlist', { classInstanceId: booking.classInstanceId });

      }

      return { booking, result };

    });

  }

  /\*\* 挑可用的會籍（可能有多張） \*/

  private async pickMembership(

    tx: Prisma.TransactionClient,

    memberId: string,

    classType: ClassType,

    preferId?: string,

  ) {

    if (preferId) {

      return tx.membership.findUniqueOrThrow({

        where: { id: preferId }, include: { plan: true },

      });

    }

    const memberships \= await tx.membership.findMany({

      where: {

        memberId,

        status: 'ACTIVE',

        plan: { allowedClassTypes: { has: classType } },

      },

      include: { plan: true },

      orderBy: \[

        { remainingSessions: 'asc' }, // 先用快用完的

        { endDate: 'asc' },            // 其次用快到期的

      \],

    });

    if (\!memberships.length) throw new BadRequestException('No valid membership for this class');

    return memberships\[0\];

  }

}

### 11.6 候補遞補 Job

// jobs/waitlist-promotion.processor.ts

@Processor('scheduling')

export class WaitlistPromotionProcessor extends WorkerHost {

  constructor(

    private prisma: PrismaService,

    private events: EventEmitter2,

  ) { super(); }

  async process(job: Job\<{ classInstanceId: string }\>) {

    await this.prisma.$transaction(async (tx) \=\> {

      const ci \= await tx.classInstance.findUniqueOrThrow({ where: { id: job.data.classInstanceId } });

      if (ci.booked\_count \>= ci.capacity) return;

      const first \= await tx.booking.findFirst({

        where: { classInstanceId: ci.id, status: 'WAITLIST' },

        orderBy: { waitlistPosition: 'asc' },

        include: { membership: { include: { plan: true } } },

      });

      if (\!first) return;

      await tx.booking.update({

        where: { id: first.id },

        data: { status: 'CONFIRMED', waitlistPosition: null, sessionDeducted: true },

      });

      await tx.classInstance.update({

        where: { id: ci.id },

        data: { bookedCount: { increment: 1 }, waitlistCount: { decrement: 1 } },

      });

      if (first.membership && first.membership.plan.type \!== 'TIME\_BASED') {

        await tx.membership.update({

          where: { id: first.membership.id },

          data: { remainingSessions: { decrement: 1 } },

        });

      }

      // 重排候補序號

      await tx.$executeRaw\`

        UPDATE bookings SET waitlist\_position \= waitlist\_position \- 1

        WHERE class\_instance\_id \= ${ci.id}::uuid AND status \= 'WAITLIST'

      \`;

      this.events.emit('booking.promoted', { bookingId: first.id });

    });

  }

}

### 11.7 API

| Method | Path | 說明 |
| :---- | :---- | :---- |
| POST | `/classes/templates` | (ADMIN) 建立課程範本 |
| POST | `/classes/instances` | (ADMIN, COACH) 建立單堂或 recurring |
| GET | `/classes/instances` | 查詢課表 `?from&to&coachId&classType` |
| PATCH | `/classes/instances/:id` | (ADMIN, COACH) 調整或取消整堂 |
| POST | `/bookings` | 預約 `{classInstanceId, membershipId?}` |
| DELETE | `/bookings/:id` | 取消 |
| POST | `/bookings/:id/reschedule` | 改期 `{newClassInstanceId}` |
| GET | `/coaches/:id/availability` | 查教練可約時段 `?date` |

---

## 12\. 模組 5：Billing

### 12.1 職責

- 訂單建立 → 轉導 ECPay  
- Webhook 回呼處理  
- 自動扣款（每日 cron）  
- 電子發票開立（四種載具）  
- 退費（含折讓發票）  
- 教練抽成月結

### 12.2 ECPay Checkout Flow

\[會員\] → POST /payments/checkout {membershipId, carrierInfo}

              │

              ▼

\[API\] 建立 PENDING payment \+ 產生 CheckMacValue

              │

              ▼

\[API\] 回傳 HTML form (action=ECPAY\_PAYMENT\_URL) 或 URL

              │

              ▼

\[會員瀏覽器\] 自動 POST 到 ECPay，完成刷卡

              │

              ▼

\[ECPay\] 同時:

   ├─ ReturnURL (server-to-server) → /payments/webhooks/ecpay

   └─ ClientBackURL (browser redirect) → /payment-done

              │

              ▼

\[Webhook\] 驗 CheckMacValue → 更新 payment → 觸發延展會籍 \+ 開發票

### 12.3 `EcpayService`

// integrations/ecpay/ecpay.service.ts

@Injectable()

export class EcpayService {

  constructor(private cfg: ConfigService, private prisma: PrismaService) {}

  buildCheckoutParams(payment: Payment, items: PaymentItem\[\]) {

    const params: Record\<string, string\> \= {

      MerchantID: this.cfg.get('ECPAY\_MERCHANT\_ID')\!,

      MerchantTradeNo: payment.merchantTradeNo,

      MerchantTradeDate: format(new Date(), 'yyyy/MM/dd HH:mm:ss'),

      PaymentType: 'aio',

      TotalAmount: Number(payment.amount).toString(),

      TradeDesc: encodeURIComponent('Gym membership'),

      ItemName: items.map(i \=\> i.description).join('\#'),

      ReturnURL: this.cfg.get('ECPAY\_RETURN\_URL')\!,

      ClientBackURL: this.cfg.get('ECPAY\_CLIENT\_BACK\_URL')\!,

      ChoosePayment: 'Credit',

      EncryptType: '1',

    };

    params.CheckMacValue \= this.calcCheckMacValue(params);

    return { action: this.cfg.get('ECPAY\_PAYMENT\_URL'), params };

  }

  calcCheckMacValue(params: Record\<string, string\>): string {

    const key \= this.cfg.get('ECPAY\_HASH\_KEY');

    const iv \= this.cfg.get('ECPAY\_HASH\_IV');

    const sorted \= Object.keys(params)

      .filter(k \=\> k \!== 'CheckMacValue')

      .sort((a, b) \=\> a.toLowerCase().localeCompare(b.toLowerCase()))

      .map(k \=\> \`${k}=${params\[k\]}\`)

      .join('&');

    const raw \= \`HashKey=${key}&${sorted}\&HashIV=${iv}\`;

    const encoded \= encodeURIComponent(raw)

      .toLowerCase()

      .replace(/%20/g, '+')

      .replace(/%2d/g, '-')

      .replace(/%5f/g, '\_')

      .replace(/%2e/g, '.')

      .replace(/%21/g, '\!')

      .replace(/%2a/g, '\*')

      .replace(/%28/g, '(')

      .replace(/%29/g, ')');

    return createHash('sha256').update(encoded).digest('hex').toUpperCase();

  }

  verifyWebhook(body: Record\<string, string\>): boolean {

    const received \= body.CheckMacValue;

    const calc \= this.calcCheckMacValue(body);

    return received \=== calc;

  }

  async issueInvoice(params: {

    paymentId: string;

    carrierType: InvoiceCarrierType;

    carrierId?: string;

    buyerIdentifier?: string;

    buyerName?: string;

    donateNpoBan?: string;

  }) {

    // 呼叫 ECPay B2C Invoice API

    // 實作略 — 使用 AES-CBC \+ RSA 加密封包，JSON POST

    // 文件：https://einvoice-stage.ecpay.com.tw/

  }

}

### 12.4 Webhook Handler

// integrations/ecpay/ecpay-webhook.controller.ts

@Controller('payments/webhooks/ecpay')

export class EcpayWebhookController {

  constructor(

    private ecpay: EcpayService,

    private payments: PaymentsService,

    private invoices: InvoicesService,

    private events: EventEmitter2,

  ) {}

  @Public()  // 跳過 JWT

  @Post()

  async handle(@Body() body: Record\<string, string\>) {

    if (\!this.ecpay.verifyWebhook(body)) {

      throw new BadRequestException('Invalid MAC');

    }

    const payment \= await this.payments.findByMerchantTradeNo(body.MerchantTradeNo);

    if (\!payment) throw new NotFoundException();

    if (body.RtnCode \=== '1') {

      await this.payments.markSucceeded(payment.id, {

        externalTxnId: body.TradeNo,

        paidAt: new Date(),

        rawResponse: body,

      });

      this.events.emit(AppEvent.PaymentSucceeded, {

        paymentId: payment.id,

        memberId: payment.memberId,

        amount: Number(payment.amount),

      });

    } else {

      await this.payments.markFailed(payment.id, body);

      this.events.emit(AppEvent.PaymentFailed, { paymentId: payment.id });

    }

    return '1|OK';  // ECPay 要求的回應格式

  }

}

### 12.5 事件 Listener：支付成功後延展會籍 \+ 開發票

@Injectable()

export class BillingEventHandler {

  constructor(

    private prisma: PrismaService,

    @InjectQueue('billing') private queue: Queue,

  ) {}

  @OnEvent(AppEvent.PaymentSucceeded)

  async onPaymentSucceeded(event: PaymentSucceededEvent) {

    // 1\. 啟用關聯的會籍

    const items \= await this.prisma.paymentItem.findMany({

      where: { paymentId: event.paymentId },

    });

    for (const item of items) {

      if (item.membershipId) {

        await this.prisma.membership.update({

          where: { id: item.membershipId },

          data: { status: 'ACTIVE' },

        });

      }

    }

    // 2\. 排程開發票（異步，避免 webhook 超時）

    await this.queue.add('issue-invoice', { paymentId: event.paymentId });

  }

}

### 12.6 自動扣款 Cron

@Injectable()

export class SubscriptionsService {

  @Cron('0 4 \* \* \*', { timeZone: 'Asia/Taipei' })

  async processDailyCharges() {

    const today \= startOfDay(new Date());

    const subs \= await this.prisma.subscription.findMany({

      where: { status: 'ACTIVE', nextChargeDate: { lte: today } },

    });

    for (const sub of subs) {

      await this.queue.add('subscription-charge', { subscriptionId: sub.id }, {

        attempts: 1, // 失敗由業務邏輯決定重試，不靠 bullmq

      });

    }

  }

}

// Processor

@Processor('billing')

export class SubscriptionChargeProcessor extends WorkerHost {

  async process(job: Job\<{ subscriptionId: string }\>) {

    const sub \= await this.prisma.subscription.findUniqueOrThrow({

      where: { id: job.data.subscriptionId },

      include: { plan: true, membership: true },

    });

    try {

      const result \= await this.ecpay.chargeRecurring(sub.ecpayCreditToken\!, Number(sub.plan.price));

      // 建立 payment, 延展 membership, 重設 nextChargeDate

      await this.prisma.$transaction(async (tx) \=\> {

        const payment \= await tx.payment.create({

          data: {

            memberId: sub.memberId, amount: sub.plan.price,

            method: 'CREDIT\_CARD', status: 'SUCCESS',

            merchantTradeNo: \`REC${Date.now()}${sub.id.slice(0, 6)}\`,

            externalTxnId: result.tradeNo,

            paidAt: new Date(),

            items: { create: \[{

              itemType: 'RENEWAL',

              description: \`${sub.plan.name} 自動續約\`,

              unitPrice: sub.plan.price,

              membershipId: sub.membershipId,

            }\]},

          },

        });

        await tx.membership.update({

          where: { id: sub.membershipId },

          data: { endDate: addDays(sub.membership.endDate, sub.plan.durationDays\!) },

        });

        await tx.subscription.update({

          where: { id: sub.id },

          data: {

            lastChargedAt: new Date(),

            nextChargeDate: addDays(sub.nextChargeDate, sub.plan.durationDays\!),

            failedAttempts: 0,

          },

        });

        // 觸發發票

        await this.queue.add('issue-invoice', { paymentId: payment.id });

      });

    } catch (e) {

      await this.prisma.subscription.update({

        where: { id: sub.id },

        data: { failedAttempts: { increment: 1 } },

      });

      if (sub.failedAttempts \+ 1 \>= 3\) {

        await this.prisma.subscription.update({

          where: { id: sub.id }, data: { status: 'FAILED' },

        });

        this.events.emit('subscription.failed.finally', { subscriptionId: sub.id });

      } else {

        // 24 小時後重試

        await this.queue.add(

          'subscription-charge',

          { subscriptionId: sub.id },

          { delay: 24 \* 3600 \* 1000 },

        );

      }

    }

  }

}

### 12.7 退費

@Injectable()

export class RefundsService {

  async request(paymentId: string, dto: RefundRequestDto, userId: string) {

    const payment \= await this.prisma.payment.findUniqueOrThrow({

      where: { id: paymentId }, include: { invoice: true, refunds: true },

    });

    const refundedSoFar \= payment.refunds

      .filter(r \=\> r.status \=== 'COMPLETED')

      .reduce((sum, r) \=\> sum \+ Number(r.amount), 0);

    if (refundedSoFar \+ dto.amount \> Number(payment.amount)) {

      throw new BadRequestException('Refund amount exceeds paid amount');

    }

    return this.prisma.refund.create({

      data: { paymentId, amount: dto.amount, reason: dto.reason, reasonDetail: dto.reasonDetail },

    });

  }

  async approve(refundId: string, userId: string) {

    return this.prisma.$transaction(async (tx) \=\> {

      const refund \= await tx.refund.findUniqueOrThrow({

        where: { id: refundId }, include: { payment: { include: { invoice: true } } },

      });

      if (refund.status \!== 'PENDING') throw new BadRequestException();

      // 1\. 呼叫 ECPay 信用卡退款

      await this.ecpay.refund(refund.payment.externalTxnId\!, Number(refund.amount));

      // 2\. 若已開立發票，開折讓發票

      if (refund.payment.invoice?.status \=== 'ISSUED') {

        const allowance \= await this.ecpay.issueAllowance({

          invoiceNumber: refund.payment.invoice.invoiceNumber\!,

          amount: Number(refund.amount),

        });

        await tx.invoice.create({

          data: {

            paymentId: refund.paymentId,

            status: 'ALLOWANCE',

            carrierType: refund.payment.invoice.carrierType,

            salesAmount: refund.amount,

            taxAmount: 0, // 簡化

            totalAmount: refund.amount,

          },

        });

      }

      // 3\. 更新退費狀態

      await tx.refund.update({

        where: { id: refundId },

        data: { status: 'COMPLETED', refundedAt: new Date(), approvedById: userId },

      });

      // 4\. 若為全額退款，更新原支付狀態

      const newStatus \= Number(refund.amount) \=== Number(refund.payment.amount)

        ? 'REFUNDED' : 'PARTIAL\_REFUND';

      await tx.payment.update({

        where: { id: refund.paymentId }, data: { status: newStatus },

      });

    });

  }

}

### 12.8 教練抽成

@Injectable()

export class CommissionsService {

  /\*\* 事件觸發：每堂課結束後產生抽成記錄 \*/

  @OnEvent('class.completed')

  async onClassCompleted(event: { classInstanceId: string }) {

    const ci \= await this.prisma.classInstance.findUniqueOrThrow({

      where: { id: event.classInstanceId },

      include: { bookings: { where: { status: 'ATTENDED' } } },

    });

    const rule \= await this.getActiveRule(ci.coachId, ci.classType, ci.startTime);

    if (\!rule) return;

    const attendees \= ci.bookings.length;

    let amount \= 0;

    const detail: any \= { rule: rule.ruleType, attendees };

    switch (rule.ruleType) {

      case 'FIXED':

        amount \= Number(rule.value);

        break;

      case 'PERCENTAGE':

        // 需要查價格 — 略

        amount \= 0;

        break;

      case 'TIERED':

        // 依出席數階梯 — 略

        amount \= Number(rule.value) \* attendees;

        break;

    }

    await this.prisma.commissionRecord.create({

      data: {

        coachId: ci.coachId,

        classInstanceId: ci.id,

        amount,

        calculationDetail: detail,

        period: format(ci.startTime, 'yyyy-MM'),

      },

    });

  }

  /\*\* 月結：將上月的 PENDING 批次改為 APPROVED \*/

  @Cron('0 10 1 \* \*', { timeZone: 'Asia/Taipei' }) // 每月 1 號 10:00

  async monthlySettlement() {

    const lastMonth \= format(subMonths(new Date(), 1), 'yyyy-MM');

    await this.prisma.commissionRecord.updateMany({

      where: { period: lastMonth, status: 'PENDING' },

      data: { status: 'APPROVED' },

    });

    // 通知管理員核發

  }

}

### 12.9 API

| Method | Path | 說明 |
| :---- | :---- | :---- |
| POST | `/payments/checkout` | 建立訂單，回傳 ECPay form |
| POST | `/payments/webhooks/ecpay` | (Public) ECPay 回呼 |
| GET | `/payments/:id` | 查詢支付 |
| POST | `/refunds` | 申請退費 |
| POST | `/refunds/:id/approve` | (ADMIN) 核可退費 |
| POST | `/refunds/:id/reject` | (ADMIN) 拒絕 |
| GET | `/invoices/:id` | 查發票 |
| POST | `/invoices/:id/resend` | 補寄 |
| GET | `/commissions?period=2026-04&coachId=` | 抽成查詢 |
| POST | `/commissions/:id/pay` | (ADMIN) 標記已發放 |

---

## 13\. 模組 6：Attendance

### 13.1 職責

- 產生動態 QR Token (15s TTL)  
- 場端掃描驗證  
- 手動簽到 / NFC 卡  
- 關聯當日預約

### 13.2 `QrTokenService`

@Injectable()

export class QrTokenService {

  private redis: Redis;

  constructor(@Inject('REDIS\_CLIENT') redis: Redis) { this.redis \= redis; }

  async generate(memberId: string): Promise\<{ token: string; expiresIn: number }\> {

    const token \= nanoid(16);

    await this.redis.setex(\`qr:${token}\`, 15, memberId);

    return { token, expiresIn: 15 };

  }

  async consume(token: string): Promise\<string | null\> {

    // GETDEL \= get and atomically delete

    const memberId \= await this.redis.getdel(\`qr:${token}\`);

    return memberId;

  }

}

### 13.3 `CheckInsService`

@Injectable()

export class CheckInsService {

  constructor(

    private prisma: PrismaService,

    private qrToken: QrTokenService,

    private events: EventEmitter2,

  ) {}

  async scanQr(token: string, deviceId: string, location?: string) {

    const memberId \= await this.qrToken.consume(token);

    if (\!memberId) throw new BadRequestException('QR expired or already used');

    return this.performCheckIn(memberId, 'QR', deviceId, location);

  }

  async manualCheckIn(memberId: string, staffId: string, location?: string) {

    return this.performCheckIn(memberId, 'MANUAL', staffId, location);

  }

  private async performCheckIn(

    memberId: string, method: CheckInMethod, deviceId: string, location?: string,

  ) {

    // 驗證會員 \+ 有效會籍

    const member \= await this.prisma.member.findUniqueOrThrow({

      where: { id: memberId },

      include: {

        memberships: {

          where: { status: 'ACTIVE', endDate: { gte: new Date() } },

          include: { plan: true },

        },

      },

    });

    if (member.status \!== 'ACTIVE') {

      throw new BadRequestException(\`Member ${member.status.toLowerCase()}\`);

    }

    if (\!member.memberships.length) {

      throw new BadRequestException('No active membership');

    }

    // 找當日預約（±30 分鐘）

    const now \= new Date();

    const windowStart \= addMinutes(now, \-30);

    const windowEnd \= addMinutes(now, 30);

    const booking \= await this.prisma.booking.findFirst({

      where: {

        memberId,

        status: 'CONFIRMED',

        classInstance: { startTime: { gte: windowStart, lte: windowEnd } },

      },

      include: { classInstance: true },

    });

    const checkIn \= await this.prisma.checkIn.create({

      data: { memberId, bookingId: booking?.id, method, deviceId, location },

    });

    if (booking) {

      await this.prisma.booking.update({

        where: { id: booking.id },

        data: { status: 'ATTENDED' },

      });

      this.events.emit(AppEvent.AttendanceRecorded, {

        memberId, bookingId: booking.id,

        classInstanceId: booking.classInstanceId,

        coachId: booking.classInstance.coachId,

      });

    }

    return checkIn;

  }

}

### 13.4 No-show 掃描

// 每 30 分鐘掃一次已結束但沒簽到的預約

@Cron('\*/30 \* \* \* \*')

async markNoShows() {

  const cutoff \= addMinutes(new Date(), \-30);

  const noShows \= await this.prisma.booking.findMany({

    where: {

      status: 'CONFIRMED',

      classInstance: { endTime: { lt: cutoff } },

      checkIn: null,

    },

    include: { membership: { include: { plan: true } } },

  });

  for (const b of noShows) {

    await this.prisma.$transaction(async (tx) \=\> {

      await tx.booking.update({ where: { id: b.id }, data: { status: 'NO\_SHOW' } });

      // 扣次（依方案政策）

      if (b.membership && \!b.sessionDeducted && b.membership.plan.type \!== 'TIME\_BASED') {

        await tx.membership.update({

          where: { id: b.membership.id },

          data: { remainingSessions: { decrement: 1 } },

        });

      }

      this.events.emit(AppEvent.BookingNoShow, { bookingId: b.id });

    });

  }

}

### 13.5 API

| Method | Path | 說明 |
| :---- | :---- | :---- |
| POST | `/check-ins/qr-token` | (MEMBER) 產生 QR token |
| POST | `/check-ins/scan` | (STAFF, device-key) 場端掃描 |
| POST | `/check-ins/manual` | (STAFF) 手動簽到 |
| POST | `/check-ins/:id/check-out` | 簽退 |
| GET | `/attendance/reports` | 到場率報表 |

---

## 14\. 模組 7：Integrations

### 14.1 Google Calendar

@Injectable()

export class GoogleCalendarService {

  async createEvent(refreshToken: string, event: {

    summary: string; start: Date; end: Date; attendees?: string\[\];

  }): Promise\<string\> {

    const oauth2 \= this.getOAuthClient();

    oauth2.setCredentials({ refresh\_token: refreshToken });

    const calendar \= google.calendar({ version: 'v3', auth: oauth2 });

    const res \= await calendar.events.insert({

      calendarId: 'primary',

      requestBody: {

        summary: event.summary,

        start: { dateTime: event.start.toISOString(), timeZone: 'Asia/Taipei' },

        end: { dateTime: event.end.toISOString(), timeZone: 'Asia/Taipei' },

        attendees: event.attendees?.map(email \=\> ({ email })),

      },

    });

    return res.data.id\!;

  }

  async deleteEvent(refreshToken: string, eventId: string) {

    const oauth2 \= this.getOAuthClient();

    oauth2.setCredentials({ refresh\_token: refreshToken });

    const calendar \= google.calendar({ version: 'v3', auth: oauth2 });

    await calendar.events.delete({ calendarId: 'primary', eventId });

  }

  private getOAuthClient() {

    return new google.auth.OAuth2(

      process.env.GOOGLE\_CLIENT\_ID,

      process.env.GOOGLE\_CLIENT\_SECRET,

      process.env.GOOGLE\_REDIRECT\_URI,

    );

  }

}

// Listener

@Injectable()

export class CalendarSyncHandler {

  @OnEvent(AppEvent.BookingCreated)

  async onBookingCreated(event: BookingCreatedEvent) {

    const booking \= await this.prisma.booking.findUnique({

      where: { id: event.bookingId },

      include: {

        classInstance: { include: { coach: { include: { user: true } } } },

        member: { include: { user: true } },

      },

    });

    if (\!booking) return;

    // 教練端

    if (booking.classInstance.coach.googleRefreshToken) {

      const id \= await this.google.createEvent(booking.classInstance.coach.googleRefreshToken, {

        summary: \`${booking.classInstance.name} \- ${booking.member.name}\`,

        start: booking.classInstance.startTime,

        end: booking.classInstance.endTime,

      });

      await this.prisma.classInstance.update({

        where: { id: booking.classInstanceId }, data: { googleEventId: id },

      });

    }

    // 會員端（如果會員有連接）— 類似邏輯

  }

}

### 14.2 LINE 通知

@Injectable()

export class LineService {

  private client: Client;

  constructor(cfg: ConfigService) {

    this.client \= new Client({

      channelAccessToken: cfg.get('LINE\_CHANNEL\_ACCESS\_TOKEN')\!,

      channelSecret: cfg.get('LINE\_CHANNEL\_SECRET')\!,

    });

  }

  async pushText(lineUserId: string, text: string) {

    await this.client.pushMessage(lineUserId, { type: 'text', text });

  }

  async pushFlex(lineUserId: string, altText: string, contents: any) {

    await this.client.pushMessage(lineUserId, { type: 'flex', altText, contents });

  }

}

---

## 15\. 模組 8：Notifications

### 15.1 `NotificationsService`

@Injectable()

export class NotificationsService {

  constructor(

    @InjectQueue('notifications') private queue: Queue,

  ) {}

  async send(dto: {

    to: string;                     // memberId

    channels: ('LINE' | 'EMAIL' | 'SMS')\[\];

    template: string;               // 'membership.expiring\_soon'

    variables: Record\<string, any\>;

  }) {

    await this.queue.add('send-notification', dto);

  }

}

// 訂閱事件自動轉通知

@Injectable()

export class NotificationHandler {

  @OnEvent(AppEvent.MembershipExpiringSoon)

  async onExpiring(event: { memberId: string; daysLeft: number }) {

    await this.notifications.send({

      to: event.memberId,

      channels: \['LINE', 'EMAIL'\],

      template: 'membership.expiring\_soon',

      variables: { daysLeft: event.daysLeft },

    });

  }

  @OnEvent(AppEvent.BookingCreated)

  async onBooked(event: BookingCreatedEvent) {

    await this.notifications.send({

      to: event.memberId,

      channels: \['LINE'\],

      template: 'booking.confirmed',

      variables: { bookingId: event.bookingId },

    });

  }

}

### 15.2 Template 管理

使用 Handlebars 樣板，存放在 `src/modules/notifications/templates/`。

---

## 16\. 背景任務

### 16.1 Queue 清單

| Queue | Processor | 觸發 |
| :---- | :---- | :---- |
| `notifications` | `NotificationsProcessor` | 事件 |
| `billing` | `SubscriptionChargeProcessor`, `InvoiceIssuanceProcessor` | Cron \+ 事件 |
| `scheduling` | `WaitlistPromotionProcessor`, `CalendarSyncProcessor` | 事件 |
| `membership` | `AutoResumeProcessor` | Delayed job |

### 16.2 Cron 清單

| Cron | 時間 | 任務 |
| :---- | :---- | :---- |
| `ExpiryScheduler.sendExpiryReminders` | 09:00 | 到期前 7/3/1 天提醒 |
| `ExpiryScheduler.markExpired` | 00:05 | 標記已過期 |
| `SubscriptionsService.processDailyCharges` | 04:00 | 定期扣款 |
| `AttendanceService.markNoShows` | 每 30 分鐘 | 未到場標記 |
| `CommissionsService.monthlySettlement` | 每月 1 號 10:00 | 月結抽成 |

---

## 17\. 實作路線圖

建議依此順序實作，每個階段結束都應能獨立運行並通過測試。

### Phase 0: 基礎建設（1-2 天）

- [ ] 初始化 NestJS 專案 (`nest new`)  
- [ ] 加入 pnpm、tsconfig、eslint、prettier  
- [ ] 建立 `docker-compose.yml`，啟動 Postgres \+ Redis  
- [ ] 整合 Prisma，建立 schema.prisma、跑第一次 migration  
- [ ] 建立 `PrismaModule`、`AllExceptionsFilter`、`ZodValidationPipe`  
- [ ] 設定 `ConfigModule`, `LoggerModule`, `EventEmitterModule`, `BullModule`, `ScheduleModule`  
- [ ] Swagger \+ 健康檢查 endpoint (`/health`)

**驗收**：`pnpm start:dev` 能啟動，`curl /health` 回 200。

### Phase 1: Auth \+ Members（2 天）

- [ ] 實作 `AuthModule`（login、refresh、JWT guard、Roles guard）  
- [ ] 實作 `MembersModule`（CRUD、分頁搜尋、健康問卷）  
- [ ] 單元測試：`AuthService`, `MembersService`  
- [ ] E2E 測試：登入 → 建立會員 → 查詢

**驗收**：可以用 admin 登入，建立第一位會員。

### Phase 2: Memberships（3 天）

- [ ] `PlansController` \+ service  
- [ ] `MembershipsController` \+ service（開卡、續約、auto-renew）  
- [ ] `SuspensionsService`（暫停、恢復、配額檢查）  
- [ ] `ExpiryScheduler`（cron）  
- [ ] 測試覆蓋：暫停會自動延後到期日、年度配額驗證  
- [ ] Seed 範例方案

**驗收**：能開卡、暫停、恢復，且 `end_date` 會正確延展。

### Phase 3: Scheduling（3-4 天）

- [ ] `ClassTemplatesController`, `ClassInstancesController`  
- [ ] Booking strategies（one-on-one, small-group）  
- [ ] `BookingsController` \+ service（建立、取消、改期）  
- [ ] `WaitlistPromotionProcessor`  
- [ ] 測試：超賣、候補遞補、取消扣次邏輯  
- [ ] 跑 raw SQL migration 加 EXCLUDE 約束

**驗收**：模擬 10 人搶 6 人小班，結果 6 位 CONFIRMED \+ 4 位 WAITLIST，取消後自動遞補第一位。

### Phase 4: Billing \- 本地部分（3 天）

- [ ] `PaymentsController`（checkout 建單）  
- [ ] `SubscriptionsService`（訂閱 CRUD \+ cron）  
- [ ] `RefundsService`（申請、核可）  
- [ ] `CommissionsService`（產生、月結）  
- [ ] 所有狀態變更的審計紀錄

**驗收**：能建立 PENDING payment，退費流程能跑完。

### Phase 5: ECPay 整合（3 天）

- [ ] `EcpayService.buildCheckoutParams` \+ CheckMacValue  
- [ ] Webhook controller \+ MAC 驗證  
- [ ] 定期定額扣款 API  
- [ ] 電子發票開立（四種載具）  
- [ ] 沙箱環境整合測試

**驗收**：ECPay 沙箱完成一次信用卡交易，並成功開出發票。

### Phase 6: Attendance（1-2 天）

- [ ] `QrTokenService`（Redis SETEX / GETDEL）  
- [ ] `CheckInsController` \+ service  
- [ ] No-show cron  
- [ ] 事件 `attendance.recorded` 發出

**驗收**：產生 QR → 15 秒內掃 → 若有當日預約自動標記 ATTENDED。

### Phase 7: Integrations \- Google Calendar（2 天）

- [ ] Google OAuth flow  
- [ ] `GoogleCalendarService`  
- [ ] `CalendarSyncHandler` 訂閱 booking 事件  
- [ ] 失敗重試機制（queue）

### Phase 8: Notifications \+ LINE（2 天）

- [ ] `NotificationsService`（queue-based）  
- [ ] LINE Messaging API 整合  
- [ ] Template engine  
- [ ] Email 備援（SMTP）

### Phase 9: 打磨與部署（2-3 天）

- [ ] 前端 Admin 最小介面（Next.js \+ shadcn/ui）  
- [ ] Dockerfile \+ CI（GitHub Actions）  
- [ ] 部署到 Cloud Run \+ Cloud SQL  
- [ ] 生產環境 ECPay 切換

---

## 18\. 測試策略

### 18.1 分層

| 層 | 工具 | 覆蓋 |
| :---- | :---- | :---- |
| Unit | Jest | Service 業務邏輯 |
| Integration | Jest \+ testcontainers | Service \+ DB \+ Redis |
| E2E | Supertest | HTTP → Service → DB |

### 18.2 關鍵測試案例

**Memberships**

- 暫停 30 天會把 `endDate` 延展 30 天  
- 年度配額用盡後不能再暫停  
- 暫停期間自動取消預約  
- 恢復後訂閱自動重啟

**Scheduling**

- 小班滿額後新預約進入 waitlist  
- CONFIRMED 取消後 WAITLIST 第一位自動遞補  
- 晚取消扣次、早取消不扣  
- 教練同時段不能有兩堂課（EXCLUDE 約束）

**Billing**

- ECPay MAC 驗證正確  
- Webhook 重送時冪等（不會重複延展會籍）  
- 退費超過原金額會被拒  
- 折讓發票正確關聯原發票

**Attendance**

- QR 過期後無法使用  
- QR 使用過一次後無法再用（getdel 原子性）  
- No-show cron 正確扣次

### 18.3 範例 E2E

describe('Booking flow (e2e)', () \=\> {

  let app: INestApplication;

  let prisma: PrismaService;

  beforeAll(async () \=\> {

    // setup app

  });

  it('should promote from waitlist when someone cancels', async () \=\> {

    // 1\. 建立 6 人小班

    const ci \= await prisma.classInstance.create({ ... });

    // 2\. 6 人 booked \+ 2 人 waitlist

    const bookings \= await Promise.all(\[...7\].map((\_, i) \=\>

      request(app.getHttpServer()).post('/api/v1/bookings').send(...)

    ));

    expect(bookings.slice(0, 6).map(b \=\> b.body.status)).toEqual(Array(6).fill('CONFIRMED'));

    expect(bookings.slice(6).map(b \=\> b.body.status)).toEqual(\['WAITLIST'\]);

    // 3\. 第一位取消

    await request(app.getHttpServer())

      .delete(\`/api/v1/bookings/${bookings\[0\].body.id}\`);

    // 4\. 等待 promotion job

    await new Promise(r \=\> setTimeout(r, 1000));

    // 5\. Waitlist 那位應變為 CONFIRMED

    const promoted \= await prisma.booking.findUnique({ where: { id: bookings\[6\].body.id } });

    expect(promoted.status).toBe('CONFIRMED');

  });

});

---

## 19\. 部署

### 19.1 Dockerfile

FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json pnpm-lock.yaml ./

RUN corepack enable && pnpm install \--frozen-lockfile

COPY . .

RUN pnpm prisma generate && pnpm build

FROM node:20-alpine

WORKDIR /app

RUN corepack enable

COPY \--from=builder /app/dist ./dist

COPY \--from=builder /app/node\_modules ./node\_modules

COPY \--from=builder /app/prisma ./prisma

COPY package.json ./

EXPOSE 3000

CMD \["node", "dist/main"\]

### 19.2 GCP Cloud Run 部署

\# 1\. 建 image

gcloud builds submit \--tag gcr.io/PROJECT/gym-api

\# 2\. Migration

gcloud run jobs create gym-migrate \\

  \--image gcr.io/PROJECT/gym-api \\

  \--command pnpm \--args prisma:deploy \\

  \--set-env-vars DATABASE\_URL=...

\# 3\. 部署 API

gcloud run deploy gym-api \\

  \--image gcr.io/PROJECT/gym-api \\

  \--region asia-east1 \\

  \--set-env-vars-from-file env.yaml \\

  \--min-instances 1

### 19.3 監控

- **Sentry**：錯誤追蹤  
- **Uptime Robot**：`/health` 監測  
- **Cloud Logging**：Pino 輸出 JSON，自動被 GCP 收集  
- **Cloud SQL Insights**：慢查詢

---

## 20\. 附錄

### 20.1 台灣電子發票載具規則

| 載具 | 格式 | 欄位 |
| :---- | :---- | :---- |
| 會員載具 | 自訂 | `carrierType=MEMBER`, `carrierId=會員編號` |
| 手機條碼 | `/` \+ 7 碼大寫英數 | `carrierType=MOBILE`, `carrierId=/ABC1234` |
| 自然人憑證 | 2 碼英文 \+ 14 碼數字 | `carrierType=CITIZEN`, `carrierId=AB12345678901234` |
| 捐贈 | 3-7 碼數字 | `carrierType=DONATE`, `donateNpoBan=捐贈碼` |
| 統編開立 | 8 碼數字 | `buyerIdentifier=12345678`, `buyerName=公司名` |

### 20.2 ECPay 常用參數

// 定期定額必要參數

{

  PeriodAmount: 1500,           // 每期金額

  PeriodType: 'M',              // D=日, M=月, Y=年

  Frequency: 1,                 // 頻率

  ExecTimes: 99,                // 執行幾期（最大 99）

  PeriodReturnURL: '...',       // 每期結果通知 URL

}

### 20.3 錯誤碼建議

API 統一用 HTTP status \+ `code` 字串：

{

  "statusCode": 400,

  "code": "MEMBERSHIP\_SUSPENDED",

  "message": "Cannot book while membership is suspended",

  "details": { ... }

}

常見 code：

- `INVALID_CREDENTIALS`  
- `MEMBERSHIP_NOT_ACTIVE`  
- `MEMBERSHIP_SUSPENDED`  
- `NO_REMAINING_SESSIONS`  
- `CLASS_FULL_ADDED_WAITLIST`  
- `CANCEL_DEADLINE_PASSED`  
- `PAYMENT_FAILED`  
- `INVOICE_ISSUANCE_FAILED`  
- `ECPAY_MAC_INVALID`  
- `QR_EXPIRED`

### 20.4 資料備份策略

- 每日自動快照（Cloud SQL automated backups）  
- 每週全量 dump 到 GCS  
- 發票與金流相關資料保留 7 年（法規）

---

## 結語

這份規格涵蓋四大模組的完整實作藍圖。實作順序請遵循 Phase 0→9，每個 Phase 結束都有明確的驗收標準。

**最容易踩坑的地方（按優先順序）**：

1. ECPay 發票的折讓規則（跨期必須開折讓單，不能作廢）  
2. 定期定額 token 換卡失效的處理  
3. 暫停會籍的日期計算（特別是時區與跨日邊界）  
4. 候補遞補的競爭條件（務必用 SELECT FOR UPDATE）  
5. QR token 必須用 GETDEL 原子操作，不可先 GET 後 DEL

**建議的開發節奏**：兩週做完 Phase 0–4（本地能跑通所有核心流程），再花一週接 ECPay 沙箱，最後一週整合 LINE \+ 部署。總計四週可以上線 MVP。

**祝開發順利**  

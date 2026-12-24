# NERVE — Concept Store

<p align="center">
  <a href="https://www.nerveey.shop/">
    <img src="https://www.nerveey.shop/assets/images/nerve-logo.webp" alt="NERVE Concept Store" width="280" />
  </a>
</p>

<p align="center">
  <strong>Modern Streetwear. Distinct Identity. Seamless Shopping.</strong>
</p>

<p align="center">
  An Egyptian streetwear e-commerce platform built to deliver a seamless online shopping experience through modern web technologies, secure backend infrastructure, and intelligent store management.
</p>

<p align="center">
  <a href="https://www.nerveey.shop/"><strong>Visit NERVE Store</strong></a>
  ·
  <a href="https://github.com/youssefmoharm/Nervee.shop"><strong>GitHub Repository</strong></a>
</p>

<p align="center">
  <a href="https://github.com/youssefmoharm/Nervee.shop/actions/workflows/ci.yml"><img src="https://github.com/youssefmoharm/Nervee.shop/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status" /></a>
  <a href="https://github.com/youssefmoharm/Nervee.shop/blob/main/LICENSE"><img src="https://img.shields.io/github/license/youssefmoharm/Nervee.shop" alt="License" /></a>
  <a href="https://img.shields.io/badge/Node.js-%3E%3D22.12-339933?logo=nodedotjs&logoColor=white"><img src="https://img.shields.io/badge/Node.js-%3E%3D22.12-339933?logo=nodedotjs&logoColor=white" alt="Node.js 22.12+" /></a>
  <a href="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black"><img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black" alt="React 18" /></a>
  <a href="https://github.com/youssefmoharm/Nervee.shop/stargazers"><img src="https://img.shields.io/github/stars/youssefmoharm/Nervee.shop" alt="GitHub stars" /></a>
  <a href="https://github.com/youssefmoharm/Nervee.shop/network/members"><img src="https://img.shields.io/github/forks/youssefmoharm/Nervee.shop" alt="GitHub forks" /></a>
</p>

---

## About NERVE

**NERVE Concept Store** is a contemporary Egyptian streetwear brand founded in Alexandria in 2026.

The platform was developed to provide customers with a modern, intuitive, and reliable online shopping experience while giving administrators complete control over store operations.

From product discovery and size-specific product variations to checkout, inventory management, and order tracking, NERVE combines modern frontend engineering with a secure and scalable backend architecture.

**Official Website:** https://www.nerveey.shop/

## Key Features

### Customer Experience

- Modern and responsive storefront.
- Dynamic product catalogue.
- Product details and image galleries.
- Size and product variant selection.
- Size-specific product images.
- Shopping cart and quantity management.
- Wishlist functionality.
- Product comparison.
- Advanced product search and filtering.
- Customer authentication and account management.
- Order history and order tracking.
- Guest checkout.
- Cash on Delivery (COD).
- Discount codes and promotional offers.
- Return request functionality.
- Newsletter subscriptions.
- Customer support and contact forms.

### Admin Dashboard

A dedicated administration interface designed to manage the entire e-commerce operation.

- Product creation, editing, and deletion.
- Inventory and stock management.
- Product size and variant management.
- Order management and status updates.
- Customer management.
- Return request management.
- Discount and coupon management.
- Newsletter management.
- Contact message management.
- Store analytics and performance monitoring.
- Administrative activity tracking.

### Backend & Infrastructure

- Supabase PostgreSQL database.
- Supabase Authentication.
- Supabase Storage.
- Row Level Security (RLS).
- Supabase Edge Functions.
- Server-side order validation.
- Inventory consistency and stock protection.
- Idempotent checkout processing.
- Rate limiting for public endpoints.
- Automated email notifications.
- Database migrations and automated SQL tests.

### Performance, SEO & Security

- Responsive design across devices.
- SEO metadata and sitemap generation.
- Optimized image delivery.
- Accessibility considerations.
- Sentry error monitoring.
- Google Analytics integration.
- Meta Pixel integration with cookie consent.
- Automated testing and CI workflows.
- Security auditing and dependency checks.

---

## Technology Stack

NERVE is built using modern technologies selected for maintainability, performance, and scalability.

| Category             | Technologies                   |
| -------------------- | ------------------------------ |
| Frontend             | React 18, TypeScript           |
| Build Tool           | Vite 8                         |
| Styling              | Tailwind CSS 3                 |
| Routing              | React Router 7                 |
| Backend              | Supabase                       |
| Database             | PostgreSQL                     |
| Authentication       | Supabase Auth                  |
| Storage              | Supabase Storage               |
| Serverless Functions | Supabase Edge Functions (Deno) |
| Email                | Resend                         |
| Charts & Analytics   | Chart.js, Recharts             |
| Error Monitoring     | Sentry                         |
| Testing              | Vitest, Playwright             |
| Mocking              | MSW                            |
| Deployment           | Vercel                         |
| Version Control      | Git & GitHub                   |

---

## System Architecture

The diagram below shows how customers and administrators interact with the React application, how browser requests reach Supabase, and where core data and external integrations are handled.

<p align="center">
  <img src="./docs/architecture.svg" alt="NERVE system architecture diagram" width="100%" />
</p>

Checkout and other sensitive operations are validated server-side. The Edge Function verifies the request and delegates order placement to database-side logic, which rechecks prices and stock, applies the applicable discount and shipping rules, and uses idempotency protection to make retries safer.

---

## Project Structure

```text
Nervee.shop/
│
├── public/
│
├── src/
│   ├── admin/            # admin control center (/admin): pages, components, data layer
│   ├── components/       # storefront components, grouped by purpose:
│   │   ├── layout/       #   header, footer, announcement bar, search, cookie banner
│   │   ├── home/         #   hero carousel, home tiles, collections, newsletter
│   │   ├── product/      #   product card, quick view, size guide, comparison
│   │   ├── cart/         #   cart drawer, free-shipping progress
│   │   ├── auth/         #   route guards, password strength
│   │   ├── account/      #   profile form
│   │   ├── support/      #   chatbot, live chat
│   │   └── ui/           #   shared building blocks: buttons, images, loaders, toasts
│   ├── pages/            # storefront routes
│   ├── context/          # React context providers (cart, auth, wishlist, ...)
│   ├── services/         # Supabase data access for the storefront
│   ├── hooks/
│   ├── lib/
│   ├── data/
│   ├── types/
│   └── test/             # unit tests (Vitest)
│
├── supabase/
│   ├── migrations/
│   ├── functions/
│   │   └── _shared/
│   ├── tests/
│   │   ├── database/
│   │   └── harness/
│   ├── config.toml
│   └── seed.sql
│
├── tests/
│   ├── e2e/
│   └── deno/
│
├── scripts/
│
├── docs/
│
├── .env.example
├── package.json
├── vite.config.ts
├── tsconfig.json
└── README.md
```

---

## Getting Started

Follow these instructions to run the project locally.

### Prerequisites

Make sure you have installed:

- Node.js 22.12 or later.
- npm 10 or later.
- Git.
- A Supabase project for backend connectivity.

### 1. Clone the Repository

```bash
git clone https://github.com/youssefmoharm/Nervee.shop.git

cd Nervee.shop
```

### 2. Install Dependencies

```bash
npm ci
```

### 3. Configure Environment Variables

Create your local environment file:

```bash
cp .env.example .env.local
```

Configure the required variables:

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-publishable-anon-key
```

**Important:** Never expose service-role keys, database passwords, API secrets, or other private credentials through frontend environment variables.

Server-side secrets must be configured in Supabase.

### 4. Start the Development Server

```bash
npm run dev
```

Open:

```text
http://localhost:5173
```

---

## Available Scripts

| Command                 | Description                         |
| ----------------------- | ----------------------------------- |
| `npm run dev`           | Start development server            |
| `npm run build`         | Generate production build           |
| `npm run preview`       | Preview production build            |
| `npm run typecheck`     | Run TypeScript checks               |
| `npm run lint`          | Run ESLint                          |
| `npm run test -- --run` | Execute unit tests                  |
| `npm run test:watch`    | Run tests in watch mode             |
| `npm run test:coverage` | Generate test coverage              |
| `npm run test:e2e`      | Execute Playwright tests            |
| `npm run test:deno`     | Execute Edge Function tests         |
| `npm run test:sql`      | Run SQL tests                       |
| `npm run format`        | Format project files                |
| `npm run format:check`  | Verify formatting                   |
| `npm run verify:seo`    | Verify SEO configuration            |
| `npm run ci`            | Run the main CI validation pipeline |

---

## Database & Security

The backend uses Supabase PostgreSQL with Row Level Security.

Security principles include:

- Database access controlled through RLS policies.
- Customers can access their own protected information.
- Administrative operations require appropriate authorization.
- Sensitive checkout operations execute server-side.
- Product prices and inventory are validated independently of browser input.
- Order creation uses idempotency protection.
- Public Edge Functions implement rate limiting.
- Database migrations provide a version-controlled schema.
- Automated database tests validate critical operations.

The platform currently supports **Cash on Delivery**. It does not collect or store credit card information.

---

## Deployment

The production architecture uses:

| Service  | Responsibility                                           |
| -------- | -------------------------------------------------------- |
| Vercel   | Frontend hosting and deployment                          |
| Supabase | Database, authentication, storage, and backend functions |
| Resend   | Transactional email delivery                             |
| Sentry   | Error monitoring                                         |

Production deployments are integrated with GitHub.

Changes merged into the main branch trigger the configured deployment workflows.

For deployment instructions, environment configuration, scheduled jobs, and rollback procedures, refer to:

`docs/DEPLOYMENT_GUIDE.md`

---

## Testing & Quality Assurance

Testing is an important part of maintaining platform reliability.

The project includes:

- Unit and component testing.
- End-to-end testing with Playwright.
- Database and SQL testing.
- Supabase Edge Function testing.
- TypeScript validation.
- ESLint checks.
- Production build validation.
- Automated placeholder image verification.
- Security and dependency scanning.

The objective is to maintain reliable functionality across the customer storefront, administrative dashboard, and backend infrastructure.

---

## Documentation

Additional technical documentation is available in the `docs/` directory.

| Document                         | Description                     |
| -------------------------------- | ------------------------------- |
| `PRODUCTION_READINESS_REPORT.md` | Production readiness assessment |
| `DEPLOYMENT_GUIDE.md`            | Deployment and infrastructure   |
| `SECURITY_AUDIT.md`              | Security review and findings    |
| `TESTING_REPORT.md`              | Testing coverage and results    |
| `FEATURE_AUDIT.md`               | Feature assessment              |
| `DOCUMENTATION_INDEX.md`         | Documentation index             |

---

## Project Information

| Attribute      | Details                           |
| -------------- | --------------------------------- |
| Project        | NERVE Concept Store               |
| Industry       | E-commerce / Fashion / Streetwear |
| Origin         | Alexandria, Egypt                 |
| Founded        | 2026                              |
| Website        | https://www.nerveey.shop/         |
| Repository     | youssefmoharm/Nervee.shop         |
| Business Model | Online Retail                     |
| Payment Method | Cash on Delivery                  |

---

## Author

**Youssef Moharm**

Developer and creator of the NERVE e-commerce platform.

I built the storefront, admin dashboard and Supabase backend on my own, working with AI coding assistants (mainly Claude, also Kiro). The co-author tags in the commit history show where.

Interested in Artificial Intelligence, Software Engineering, Full-Stack Development, and building scalable digital products.

GitHub: https://github.com/youssefmoharm

---

<p align="center">
  <strong>NERVE — Built for a Different Perspective.</strong>
  <br>
  © 2026 NERVE Concept Store. All Rights Reserved.
</p>

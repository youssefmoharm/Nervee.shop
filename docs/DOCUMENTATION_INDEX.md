# Documentation Index

## Start here

| Document                                                               | Purpose                                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------------- |
| **[README.md](../README.md)**                                          | Overview, quick start, scripts, how releases reach production |
| **[PRODUCTION_READINESS_REPORT.md](./PRODUCTION_READINESS_REPORT.md)** | Go-live verdict, what was fixed, owner actions (2026-12-03)   |
| **[DEPLOYMENT_GUIDE.md](./DEPLOYMENT_GUIDE.md)**                       | Releases, secrets, scheduled jobs, verification, rollback     |
| **[SECURITY_AUDIT.md](./SECURITY_AUDIT.md)**                           | Security findings, fixes and accepted risks                   |
| **[TESTING_REPORT.md](./TESTING_REPORT.md)**                           | Test suites, latest results, gaps                             |
| **[FEATURE_AUDIT.md](./FEATURE_AUDIT.md)**                             | Every feature, how it was checked, known gaps                 |

## Guides

| Document                                                       | Purpose                             |
| -------------------------------------------------------------- | ----------------------------------- |
| **[ARCHITECTURE.md](../ARCHITECTURE.md)**                      | Design decisions and architecture   |
| **[SETUP.md](./SETUP.md)**                                     | Local environment and Supabase      |
| **[ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md)**     | Full environment variable reference |
| **[SUPABASE_SETUP.md](./SUPABASE_SETUP.md)**                   | Database schema and migrations      |
| **[VERCEL_DEPLOYMENT_GUIDE.md](./VERCEL_DEPLOYMENT_GUIDE.md)** | Vercel hosting                      |
| **[IMAGE_SETUP_GUIDE.md](./IMAGE_SETUP_GUIDE.md)**             | Product image pipeline              |
| **[EMAIL_AUTOMATION_README.md](./EMAIL_AUTOMATION_README.md)** | Email automation overview           |
| **[EMAIL_AUTOMATION_SETUP.md](./EMAIL_AUTOMATION_SETUP.md)**   | Email configuration                 |
| **[ADMIN_DASHBOARD.md](./ADMIN_DASHBOARD.md)**                 | Admin dashboard guide               |
| **[BrandBook.md](./BrandBook.md)**                             | Brand voice and visual identity     |
| **[SECURITY_IMPLEMENTATION.md](./SECURITY_IMPLEMENTATION.md)** | Security controls in detail         |
| **[TESTING.md](./TESTING.md)**                                 | Manual pre-launch testing checklist |

## Community

| Document                                        | Purpose                 |
| ----------------------------------------------- | ----------------------- |
| **[CONTRIBUTING.md](../CONTRIBUTING.md)**       | Contribution guidelines |
| **[CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md)** | Community standards     |

## Older reports

`REPORT.md`, `COMPLETION_REPORT.md` and `GO_LIVE_CHECKLIST.md` at the repository root, and `PRODUCTION_READINESS.md`, `GO_LIVE_CHECKLIST.md` and `AUDIT_REPORT.md` in this folder, predate the 2026-12-03 audit. Where they disagree with the documents under **Start here**, those win.

## Conventions

- The admin UI (`src/pages/Admin/*`) is English-only (operator console). The storefront goes through `src/lib/i18n.tsx`, which currently serves English only.

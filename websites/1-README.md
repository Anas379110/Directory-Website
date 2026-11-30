# Directory

A bilingual (Arabic-first, right-to-left) directory of companies and services, with search, categories, city and country filters, customer reviews and an admin moderation queue.

Public demonstration: https://directory-website-1ixh.onrender.com/

The demo runs on a free Render instance that sleeps when idle. The first load after a quiet period can take up to 1 minute. Later loads are fast. All companies shown are fictional and clearly labelled as such. Do not enter real personal or business data in the demo.

## What it does

- Browse and search listed companies by name or description, category, city and country.
- Company page with details and approved customer reviews.
- Registration of a new company. Every submission starts as pending and is hidden until an admin approves it.
- Email and password sign in through Supabase Auth, with Cloudflare Turnstile on the sign in and sign up forms.
- Admin area to approve or reject company submissions and to moderate reviews. Moderation actions are written to an audit log.
- About, Contact, Privacy and Terms pages.

## Stack

Next.js 16 (App Router), React 19, TypeScript in strict mode, Tailwind CSS, Zod validation, Supabase (PostgreSQL with row level security and Auth), Vitest, ESLint. Hosted on Render's free plan.

## Security notes

- Company registration and review submission rate limit and authenticate the caller first, then validate input with Zod. Company registration also verifies the Turnstile token before any database write.
- Row level security stays on. The browser only ever receives the public anon key. Server writes use a restricted database role, never a service role key.
- Write paths are rate limited and create pending records by default.
- A maintenance switch (DIRECTORY_WRITE_PAUSED) can pause new submissions; while paused the site answers 503 and saves nothing. The public demo currently accepts registrations.
- Database changes are versioned migrations in `websites/supabase/migrations`.

## Run locally

```bash
cd websites
npm ci
cp .env.example .env.local   # fill the public values for your own Supabase project
npm run dev
```

Checks:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

A local run on 30 November 2026 gave 449 passing tests and 30 skipped opt-in tests, with lint and typecheck clean. That is local evidence, not a CI result. The skipped tests need separate explicit database environments. The GitHub Actions workflow runs the same checks on pull requests, without a deployment job, and its result is on the repository Actions page.

## Project notes

- Demo accounts and credentials are not published in this repository.
- `directory/` holds an earlier scaffold and its requirements document (`SRS.md`). The running site is the code under `websites/app`.
- Details of the stack and decisions: `TECHSTACK.md`.

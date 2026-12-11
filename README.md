# John Sloan Pottery

Online shop and portfolio for a Scottish potter, with a custom mug builder, Stripe checkout and stock kept in step with the artist's Etsy shop.

**Live:** https://john-sloan-pottery.vercel.app

> Freelance client project, built from first conversation to launch.

## What it does
- Shop with categories, filters, product detail modal (swipe, thumbnails, lazy loading, blur placeholders)
- Custom mug builder (shapes and glazes served from API routes)
- Slide-out cart (localStorage) with stock-level capping
- Embedded Stripe Elements checkout; stock is reserved server-side before payment and restored if the payment is cancelled
- Shipping recalculated when the destination country changes
- Stripe webhook (signature verified) sends the order email via Resend and syncs Etsy stock
- Etsy integration: listings import/cache, sold-item polling and stock sync, scheduled by a GitHub Actions workflow (every 4 hours) via a Make.com webhook
- Admin dashboard (Supabase Auth, email allowlist, httpOnly session cookie) to add/edit/delete products and images
- SEO: sitemap, robots, Open Graph metadata, on-demand revalidation

## Tech stack
Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Framer Motion, Supabase (PostgreSQL + Storage + Auth), Stripe (Elements, Connect webhook support), Resend, Etsy API, Vitest, deployed on Vercel.

## What I built
Everything in the repo: the storefront, custom mug builder, checkout and stock-reservation flow, admin area and Etsy sync. I asked the artist what mattered most (custom ordering and keeping Etsy stock accurate) and designed those two features from that. I used Claude Code and GitHub Copilot for some component work and refactoring, and reviewed and tested the output.

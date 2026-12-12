# John Sloan Pottery

Online shop and portfolio for a Scottish potter, with a custom mug builder, Stripe checkout and stock kept in step with the artist's Etsy shop.

**Live:** [john-sloan-pottery.vercel.app](https://john-sloan-pottery.vercel.app) · **Built:** June 2026 · Freelance client project

**Case study:** [lewisscrimgeour.com/projects/john-sloan-pottery](https://lewisscrimgeour.com/projects/john-sloan-pottery)

## Features
- Shop with categories, filters and a product modal (swipe, thumbnails, lazy loading, blur placeholders)
- Custom mug builder, with shapes and glazes served from API routes
- Slide-out cart (localStorage) that caps quantities at available stock
- Embedded Stripe Elements checkout: stock is reserved on the server before payment and released if the payment is cancelled
- Shipping recalculated when the destination country changes
- Signature-verified Stripe webhook that sends the order email (Resend) and updates Etsy stock
- Etsy integration: listing import, sold-item polling and stock sync, run every 4 hours by a GitHub Actions workflow
- Admin dashboard (Supabase Auth, email allowlist, httpOnly session cookie) to add, edit and remove products and images
- SEO: sitemap, robots, Open Graph metadata and on-demand revalidation
- Vitest tests for shipping rules and payment-intent shipping logic

## Tech stack
Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Framer Motion, Supabase (PostgreSQL, Storage, Auth), Stripe (Elements, Connect), Resend, Etsy API, Vitest, Vercel.

## My role
I designed and built the whole site: storefront, mug builder, checkout and stock reservation, admin area and Etsy sync. Before designing, I asked the artist what mattered most (custom orders and accurate Etsy stock) and built those two features around the answers.

## Running locally
```bash
npm install
npm run dev     # http://localhost:3000
npm run test    # Vitest
```
Needs your own Supabase, Stripe, Resend and Etsy keys in `.env.local` (not included in the repo).

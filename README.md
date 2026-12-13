[![ShipCheck Readiness](https://shipcheck-api.onrender.com/api/public/badge/3f0f286de1a04555ba67bdc4694da552.svg)](https://shipcheck-sigma.vercel.app/report/3f0f286de1a04555ba67bdc4694da552)

# Local Dukaan Finder

**A neighborhood shopping companion for Vadodara:** find everyday essentials at nearby kirana stores, check availability, and send an order directly to the shop.

**Live demo:** [local-dukaan-finder.vercel.app](https://local-dukaan-finder.vercel.app)

## The problem and solution

Independent kirana stores are essential to their neighborhoods, but customers often have to visit several shops to find an item or confirm whether it is in stock. Shopkeepers also need simple tools to keep inventory current and manage customer credit.

Local Dukaan Finder brings local catalogs and buyers together. Customers can search across nearby stores, compare availability, build a WhatsApp order, and request items that are missing. Shopkeepers can maintain inventory, respond to demand, and manage a private digital Khata from one dashboard.

## Product and engineering highlights

- **Neighborhood discovery:** search multiple items with typo-tolerant matching, phonetic normalization, and English, Hindi, Gujarati, and Hinglish aliases. Filter by area and sort stores by distance.
- **Voice and photo search:** use Web Speech API voice input in English (`en-IN`), Hindi (`hi-IN`), or Gujarati (`gu-IN`), or scan a handwritten shopping list.
- **Live inventory:** Supabase Realtime keeps store inventory and customer orders updated across connected sessions.
- **Reliable stock updates:** PostgreSQL RPC functions validate the shopkeeper and deduct all order quantities atomically when an order is confirmed. A failed or under-stocked item prevents a partial deduction.
- **WhatsApp ordering:** customers send an itemized basket to a shopkeeper and can request unavailable or bulk items.
- **Private digital Khata:** shopkeepers track balances and transactions. WhatsApp counter-OTP phone verification expires after five minutes, and its pending challenge is stored in `sessionStorage` so it survives an app reload in the same browser session.
- **Payments and receipts:** include the store’s UPI ID in WhatsApp payment reminders and Khata receipts; print receipts or save them as PDF.
- **Installable experience:** responsive React UI with a Vite PWA manifest and platform-aware mobile layout.

## Security safeguards

- Zod schemas validate form data before database calls, including Indian mobile numbers, numeric limits, and required text lengths.
- Shopkeeper sign-in and password-reset failures use configurable exponential backoff; public demand requests and Khata OTP requests have cooldowns.
- Product photos are limited to JPEG, PNG, or WebP, capped at 2 MB, checked against their file signatures, and stored under random filenames.
- Backend errors are reduced to safe messages in the interface. Detailed console logs are enabled only in development.

These are client-side safeguards, not a replacement for server-side rate limiting or authorization. Keep Supabase Row Level Security enabled and never put a service-role key in the browser app.

## Tech stack

[![React](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-646cff?logo=vite&logoColor=white)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06b6d4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Supabase](https://img.shields.io/badge/Supabase-Realtime-3ecf8e?logo=supabase&logoColor=white)](https://supabase.com/)
[![Vercel](https://img.shields.io/badge/Deployed_on-Vercel-000?logo=vercel&logoColor=white)](https://vercel.com/)

- **Frontend:** React 19, Vite 8, Tailwind CSS 4, Lucide React
- **Data and services:** Supabase Auth, PostgreSQL, Realtime, and RPC
- **Browser capabilities:** Web Speech API, Geolocation API, browser printing / Save as PDF
- **Image scanning:** Tesseract.js
- **Hosting:** Vercel

## Run locally

### Requirements

- Node.js and npm
- A Supabase project for shared inventory, accounts, and Khata data

### Setup

1. Clone the repository and install dependencies:

   ```bash
   git clone https://github.com/prs3112008-spec/local-dukaan-finder.git
   cd local-dukaan-finder
   npm install
   ```

2. Create `.env.local` in the project root and add your Supabase project values:

   ```dotenv
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
   ```

   The app can start without these values using its local sample data, but shared inventory and shopkeeper accounts require a configured Supabase project.

3. Apply the SQL migrations to the project’s existing base schema, in timestamp order, using the Supabase SQL Editor or your migration workflow:

   - [`20260616000000_stock_quantities_and_customer_orders.sql`](./supabase/migrations/20260616000000_stock_quantities_and_customer_orders.sql) adds exact inventory quantities, customer orders, and the stock adjustment / order completion RPC functions. Existing item quantities are initialized from their current status: out of stock to `0`, low stock to `3`, and other items to `10`.
   - [`20261205000000_khata_phone_verification_and_transactions.sql`](./supabase/migrations/20261205000000_khata_phone_verification_and_transactions.sql) adds Khata phone verification and transaction history fields.

   These migrations extend the existing `stores`, `store_items`, and `khata_customers` tables; they are not a replacement for the base schema.

4. Start the development server:

   ```bash
   npm run dev
   ```

   Open the local URL printed by Vite.

### Quality checks

```bash
npm run lint
npm run build
```

## Deployment

The project is configured for Vercel. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the Vercel project environment, apply the database migrations, then deploy the `main` branch.

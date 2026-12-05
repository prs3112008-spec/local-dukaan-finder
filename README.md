# 🏪 Local Dukaan Finder

A full-stack, hyper-local inventory discovery and digital khata web application connecting neighborhood kirana stores in Vadodara with local buyers.

🔗 **Live Demo:** [local-dukaan-finder.vercel.app](https://local-dukaan-finder.vercel.app/)

## ✨ Key Features
* **Smart Fuzzy Inventory Search:** Typo-tolerant multi-item search powered by Levenshtein distance matching with `AND` / `OR` query modes and Vadodara area filters.
* **Handwritten Grocery Slip OCR:** Browser-based optical character recognition (`Tesseract.js`) that scans uploaded photos of paper shopping lists and auto-corrects spelling against store catalogs.
* **Voice Search & Dictation:** Hands-free Indian English (`en-IN`) speech recognition for both buyers and shopkeepers.
* **WhatsApp Basket Ordering:** Buyers build a quantity-aware basket and send it to the shopkeeper's WhatsApp. The shopkeeper can confirm completed orders in the dashboard to atomically deduct stock.
* **GPS Proximity Sorting:** Real-time distance calculation using the Browser Geolocation API and Haversine formula, plus one-tap Google Maps directions.
* **Shopkeeper Live Inventory & Digital Khata:** Exact stock quantities with automatic `In Stock`, `Low Stock`, and `Out of Stock` status, price management, and customer Udhaar tracking with automated WhatsApp payment reminders.

## 🛠️ Tech Stack
* **Frontend:** React 19, Vite, Tailwind CSS v4
* **AI / Browser APIs:** Tesseract.js (OCR), Web Speech API, Geolocation API
* **Database & Backend:** Supabase (PostgreSQL with Row Level Security)
* **Deployment:** Vercel

## ⚙️ Local Setup
1. Clone the repository:
   ```bash
   git clone [https://github.com/prs3112008-spec/local-dukaan-finder.git](https://github.com/prs3112008-spec/local-dukaan-finder.git)
   cd local-dukaan-finder
   ```
2. Before enabling quantity tracking and customer order confirmation, apply
   [`supabase/migrations/20260616000000_stock_quantities_and_customer_orders.sql`](./supabase/migrations/20260616000000_stock_quantities_and_customer_orders.sql)
   to the Supabase project (for example, in the SQL Editor). Existing stock quantities
   are initialized from their current status: out of stock to `0`, low stock to `3`,
   and other items to `10`.
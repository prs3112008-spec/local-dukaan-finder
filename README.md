# 🏪 Local Dukaan Finder

A full-stack, hyper-local inventory discovery and digital khata web application connecting neighborhood kirana stores in Vadodara with local buyers.

🔗 **Live Demo:** [local-dukaan-finder.vercel.app](https://local-dukaan-finder.vercel.app/)

## ✨ Key Features
* **Smart Fuzzy Inventory Search:** Typo-tolerant multi-item search powered by Levenshtein distance matching with `AND` / `OR` query modes and Vadodara area filters.
* **Handwritten Grocery Slip OCR:** Browser-based optical character recognition (`Tesseract.js`) that scans uploaded photos of paper shopping lists and auto-corrects spelling against store catalogs.
* **Voice Search & Dictation:** Hands-free Indian English (`en-IN`) speech recognition for both buyers and shopkeepers.
* **1-Click WhatsApp Basket Ordering:** Buyers tap in-stock items on any store card to build an itemized basket with total cost and send a pre-filled order directly to the shopkeeper's WhatsApp.
* **GPS Proximity Sorting:** Real-time distance calculation using the Browser Geolocation API and Haversine formula, plus one-tap Google Maps directions.
* **Shopkeeper Live Inventory & Digital Khata:** Real-time stock status toggles (`In Stock`, `Low Stock`, `Out of Stock`), price management, and customer Udhaar tracking with automated WhatsApp payment reminders.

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
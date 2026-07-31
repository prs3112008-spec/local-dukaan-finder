import React, { useEffect, useState } from 'react'
import Tesseract from 'tesseract.js'

const initialStores = [
  { id: 1, name: 'Krishna Kirana Store', items: ['milk', 'bread', 'sugar', 'rice', 'tea', 'oil'], address: 'GIDC Road, Vadodara', lat: 22.3072, lng: 73.1812 },
  { id: 2, name: 'Sai Provision General Mart', items: ['biscuit', 'milk', 'tea powder', 'oil', 'soap'], address: 'Main Market, Vadodara', lat: 22.3106, lng: 73.1924 },
  { id: 3, name: 'Rudra Daily Essentials', items: ['milk', 'rice', 'tea', 'oil', 'soap'], address: 'Station Road, Vadodara', lat: 22.3023, lng: 73.1731 },
  { id: 4, name: 'Maa Durga Kirana', items: ['flour', 'sugar', 'salt', 'tea', 'oil', 'rice'], address: 'Shivaji Chowk, Vadodara', lat: 22.3088, lng: 73.1784 },
  { id: 5, name: 'Shree Ganesh Provision', items: ['bread', 'butter', 'cheese', 'jam', 'milk', 'curd'], address: 'Subhanpura Road, Vadodara', lat: 22.2961, lng: 73.1990 }
]

const defaultKeywords = ['milk', 'bread', 'sugar', 'rice', 'tea', 'oil', 'biscuit', 'soap', 'shampoo', 'maggi']

export default function App() {
  const [view, setView] = useState('home')
  const [darkMode, setDarkMode] = useState(() => {
    if (typeof window === 'undefined') return false
    return window.localStorage.getItem('theme') === 'dark'
  })
  const [searchQuery, setSearchQuery] = useState('')
  const [shopkeeperItems, setShopkeeperItems] = useState(['Milk', 'Bread', 'Sugar', 'Eggs', 'Rice'])
  const [newItemInput, setNewItemInput] = useState('')
  const [ocrLoading, setOcrLoading] = useState(false)
  const [isListening, setIsListening] = useState(false)
  const [showOcrSuggestions, setShowOcrSuggestions] = useState(false)
  const [rawOcrText, setRawOcrText] = useState('')
  const [userCoords, setUserCoords] = useState(null)
  const [gpsError, setGpsError] = useState(null)
  const [khataCustomers, setKhataCustomers] = useState([
    { id: '1', name: 'Ramesh Bhai', phone: '9876543210', balance: 1500 },
    { id: '2', name: 'Suresh Patel', phone: '9876543211', balance: 450 },
    { id: '3', name: 'Amit Shah', phone: '9876543212', balance: 2300 }
  ])
  const [newCustomerName, setNewCustomerName] = useState('')
  const [newCustomerPhone, setNewCustomerPhone] = useState('')
  const [transactionAmount, setTransactionAmount] = useState('')
  const [selectedCustomerId, setSelectedCustomerId] = useState('')

  useEffect(() => {
    if (typeof window === 'undefined') return
    const root = window.document.documentElement
    if (darkMode) {
      root.classList.add('dark')
      window.localStorage.setItem('theme', 'dark')
    } else {
      root.classList.remove('dark')
      window.localStorage.setItem('theme', 'light')
    }
  }, [darkMode])

  useEffect(() => {
    if (view !== 'customer') return
    if (!navigator.geolocation) {
      setGpsError('Geolocation not available')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude })
        setGpsError(null)
      },
      () => {
        setUserCoords({ lat: 22.3072, lng: 73.1812 })
        setGpsError('Using fallback Vadodara coordinates.')
      },
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }, [view])

  const calcDist = (lat1, lon1, lat2, lon2) => {
    const R = 6371
    const dLat = ((lat2 - lat1) * Math.PI) / 180
    const dLon = ((lon2 - lon1) * Math.PI) / 180
    const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2
    return (R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2)
  }

  const totalKhataBalance = khataCustomers.reduce((acc, customer) => acc + customer.balance, 0)
  const searchWords = searchQuery.toLowerCase().split(/\s+/).filter((word) => word.trim() !== '')

  const filteredStores = initialStores
    .map((store) => {
      const dist = userCoords ? calcDist(userCoords.lat, userCoords.lng, store.lat, store.lng) : '0.40'
      return { ...store, liveDistance: `${dist} km away`, sortDist: parseFloat(dist) }
    })
    .filter((store) => searchWords.length > 0 && store.items.some((item) => searchWords.some((word) => item.includes(word))))
    .sort((a, b) => a.sortDist - b.sortDist)

  const handleImageUpload = (event) => {
    const file = event.target.files?.[0]
    if (!file) return

    setOcrLoading(true)
    setShowOcrSuggestions(false)

    Tesseract.recognize(file, 'eng')
      .then(({ data: { text } }) => {
        const normalized = text.toLowerCase()
        setRawOcrText(text.trim())
        const matched = defaultKeywords.filter((keyword) => normalized.includes(keyword))
        if (matched.length > 0) {
          setSearchQuery(matched.join(' '))
        } else {
          setSearchQuery(text.trim())
          setShowOcrSuggestions(true)
        }
      })
      .catch(() => {
        alert('OCR failed. Please try again.')
      })
      .finally(() => {
        setOcrLoading(false)
      })
  }

  const startVoice = () => {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Speech) return alert('Voice search requires Chrome or a compatible browser.')

    const recognition = new Speech()
    recognition.lang = 'en-IN'
    recognition.onstart = () => setIsListening(true)
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || ''
      setSearchQuery(transcript.replace(/[.]/g, ''))
      setIsListening(false)
    }
    recognition.onerror = () => setIsListening(false)
    recognition.start()
  }

  const handleAddItem = (event) => {
    event.preventDefault()
    if (!newItemInput.trim()) return
    setShopkeeperItems([...shopkeeperItems, newItemInput.trim()])
    setNewItemInput('')
  }

  const handleAddCustomer = (event) => {
    event.preventDefault()
    if (!newCustomerName.trim()) return
    setKhataCustomers([
      ...khataCustomers,
      { id: Date.now().toString(), name: newCustomerName.trim(), phone: newCustomerPhone.trim() || 'N/A', balance: 0 }
    ])
    setNewCustomerName('')
    setNewCustomerPhone('')
  }

  const handleUpdateBalance = (type) => {
    const amount = parseFloat(transactionAmount)
    if (Number.isNaN(amount) || amount <= 0 || !selectedCustomerId) return
    setKhataCustomers(
      khataCustomers.map((customer) =>
        customer.id === selectedCustomerId
          ? { ...customer, balance: Math.max(0, type === 'add' ? customer.balance + amount : customer.balance - amount) }
          : customer
      )
    )
    setTransactionAmount('')
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-sans transition-colors duration-200">
      <header className="bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 text-white py-8 px-4 text-center shadow-lg relative">
        <button
          type="button"
          onClick={() => setDarkMode(!darkMode)}
          className="absolute top-4 right-4 rounded-xl bg-white/20 px-3 py-2 text-xs font-semibold transition hover:bg-white/30"
        >
          {darkMode ? 'Light Mode' : 'Dark Mode'}
        </button>

        <h1 className="text-3xl font-extrabold tracking-tight">Local Dukaan Finder</h1>
        <p className="text-indigo-100 mt-1 text-sm">Local search, OCR, voice, and ledger features for your store.</p>

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => {
              setView('customer')
              setSearchQuery('')
              setShowOcrSuggestions(false)
            }}
            className={`px-5 py-2.5 rounded-xl text-sm font-bold transition ${view === 'customer' ? 'bg-white text-indigo-700' : 'bg-indigo-500 text-white hover:bg-indigo-400'}`}
          >
            Customer View
          </button>
          <button
            type="button"
            onClick={() => setView('shopkeeper')}
            className={`px-5 py-2.5 rounded-xl text-sm font-bold transition ${view === 'shopkeeper' ? 'bg-white text-emerald-700' : 'bg-emerald-600 text-white hover:bg-emerald-500'}`}
          >
            Shopkeeper View
          </button>
          {view !== 'home' && (
            <button type="button" onClick={() => setView('home')} className="px-4 py-2.5 rounded-xl bg-slate-800 text-white hover:bg-slate-700">
              Go Home
            </button>
          )}
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-4 mt-4">
        {view === 'home' && (
          <div className="rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-8 shadow-md text-center max-w-xl mx-auto mt-6">
            <div className="text-5xl mb-3">Store Finder</div>
            <h2 className="text-2xl font-bold">Welcome, Rudra</h2>
            <p className="text-slate-500 dark:text-slate-400 mt-2">Use the controls above to explore Customer search or Shopkeeper management.</p>
          </div>
        )}

        {view === 'customer' && (
          <div className="space-y-4">
            <div className={`rounded-2xl border p-3 text-center text-sm font-semibold ${userCoords ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-700 dark:text-emerald-300' : 'bg-amber-50 border-amber-200 text-amber-700 dark:bg-amber-950/40 dark:border-amber-700 dark:text-amber-300'}`}>
              {userCoords ? `GPS Active — Lat ${userCoords.lat.toFixed(4)}, Lng ${userCoords.lng.toFixed(4)}` : gpsError || 'Waiting for location...'}
            </div>

            <section className="rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-5 shadow-sm">
              <div className="sm:flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-700 pb-3">
                <div>
                  <h3 className="text-lg font-bold text-indigo-700 dark:text-indigo-300">Search Local Stores</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Search by name, scan a receipt or speak your item list.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <label className="cursor-pointer rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-500">
                    Scan Chit
                    <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                  </label>
                  <button
                    type="button"
                    onClick={startVoice}
                    className={`rounded-xl px-3 py-2 text-xs font-bold text-white transition ${isListening ? 'bg-red-500 animate-pulse' : 'bg-slate-800 hover:bg-slate-700'}`}
                  >
                    {isListening ? 'Listening...' : 'Voice Search'}
                  </button>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                <input
                  value={searchQuery}
                  onChange={(event) => {
                    setSearchQuery(event.target.value)
                    setShowOcrSuggestions(false)
                  }}
                  placeholder="Type items like milk rice sugar"
                  className="w-full rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 text-sm outline-none"
                />
                {ocrLoading && <div className="text-xs font-semibold text-indigo-600">Scanning image... please wait.</div>}
                {showOcrSuggestions && rawOcrText && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:border-amber-700 dark:text-amber-300">
                    OCR found: <span className="font-semibold">{rawOcrText}</span>
                  </div>
                )}
              </div>
            </section>

            {searchQuery && (
              <section className="grid gap-4 md:grid-cols-2">
                {filteredStores.length > 0 ? (
                  filteredStores.map((store) => (
                    <div key={store.id} className="rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-5 shadow-sm">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h4 className="text-lg font-bold text-slate-900 dark:text-slate-100">{store.name}</h4>
                          <p className="text-xs text-slate-500 dark:text-slate-400">{store.address}</p>
                        </div>
                        <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-300">{store.liveDistance}</span>
                      </div>
                      <div className="mt-4 space-y-3">
                        <div className="text-xs uppercase tracking-wide text-slate-400 dark:text-slate-500">Catalog</div>
                        <div className="flex flex-wrap gap-2">
                          {store.items.map((item, index) => {
                            const matched = searchWords.some((word) => item.includes(word))
                            return (
                              <span
                                key={index}
                                className={`rounded-full px-2 py-1 text-xs font-semibold border ${
                                  matched
                                    ? 'bg-indigo-600 text-white border-indigo-600'
                                    : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-700 dark:text-slate-200 dark:border-slate-600'
                                }`}
                              >
                                {item}
                              </span>
                            )
                          })}
                        </div>
                      </div>
                      <div className="mt-4 grid gap-2 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(searchQuery)}`, '_blank')}
                          className="rounded-xl bg-emerald-500 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-600"
                        >
                          WhatsApp
                        </button>
                        <button
                          type="button"
                          onClick={() => window.open(`https://www.google.com/maps/search/?api=1&query=${store.lat},${store.lng}`, '_blank')}
                          className="rounded-xl bg-sky-600 px-3 py-2 text-xs font-bold text-white hover:bg-sky-500"
                        >
                          Maps
                        </button>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-6 text-center text-slate-500 dark:text-slate-400">
                    No local stores match your search.
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {view === 'shopkeeper' && (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 text-center shadow-sm">
                <div className="text-3xl font-extrabold text-indigo-600 dark:text-indigo-300">{shopkeeperItems.length}</div>
                <div className="text-xs uppercase text-slate-500 dark:text-slate-400">Products</div>
              </div>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 text-center shadow-sm">
                <div className="text-3xl font-extrabold text-emerald-600 dark:text-emerald-300">{khataCustomers.length}</div>
                <div className="text-xs uppercase text-slate-500 dark:text-slate-400">Customers</div>
              </div>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 text-center shadow-sm">
                <div className="text-3xl font-extrabold text-purple-600 dark:text-purple-300">4.8</div>
                <div className="text-xs uppercase text-slate-500 dark:text-slate-400">Rating</div>
              </div>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 text-center shadow-sm">
                <div className="text-3xl font-extrabold text-rose-600 dark:text-rose-300">₹{totalKhataBalance}</div>
                <div className="text-xs uppercase text-slate-500 dark:text-slate-400">Total Credit</div>
              </div>
            </div>

            <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-6 shadow-sm">
              <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">Inventory Control</h3>
              <form onSubmit={handleAddItem} className="mt-4 flex flex-col gap-3 sm:flex-row">
                <input
                  value={newItemInput}
                  onChange={(event) => setNewItemInput(event.target.value)}
                  placeholder="Add a new product"
                  className="flex-1 rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 text-sm outline-none"
                />
                <button type="submit" className="rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-bold text-white hover:bg-emerald-500">
                  Add Item
                </button>
              </form>
              <div className="mt-4 flex flex-wrap gap-2">
                {shopkeeperItems.map((item, index) => (
                  <span key={index} className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                    {item}
                  </span>
                ))}
              </div>
            </section>

            <section className="grid gap-6 lg:grid-cols-3">
              <div className="lg:col-span-2 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-6 shadow-sm">
                <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">Customer Ledger</h3>
                <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700">
                  <table className="w-full text-left text-sm border-collapse">
                    <thead className="bg-slate-100 dark:bg-slate-900 text-slate-500 dark:text-slate-300 text-xs uppercase tracking-wide">
                      <tr>
                        <th className="p-3">Customer</th>
                        <th className="p-3">Phone</th>
                        <th className="p-3 text-right">Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                      {khataCustomers.map((customer) => (
                        <tr
                          key={customer.id}
                          onClick={() => setSelectedCustomerId(customer.id)}
                          className={`cursor-pointer ${selectedCustomerId === customer.id ? 'bg-indigo-50 dark:bg-indigo-950' : ''}`}
                        >
                          <td className="p-3 font-semibold text-slate-900 dark:text-slate-100">{customer.name}</td>
                          <td className="p-3 text-slate-500 dark:text-slate-400 text-xs">{customer.phone}</td>
                          <td className={`p-3 text-right font-bold ${customer.balance > 0 ? 'text-rose-600 dark:text-rose-300' : 'text-slate-500 dark:text-slate-400'}`}>
                            ₹{customer.balance}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <form onSubmit={handleAddCustomer} className="mt-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-4">
                  <div className="grid gap-3 md:grid-cols-2">
                    <input
                      value={newCustomerName}
                      onChange={(event) => setNewCustomerName(event.target.value)}
                      placeholder="Customer name"
                      className="rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm outline-none"
                    />
                    <input
                      value={newCustomerPhone}
                      onChange={(event) => setNewCustomerPhone(event.target.value)}
                      placeholder="Phone number"
                      className="rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm outline-none"
                    />
                  </div>
                  <button type="submit" className="mt-4 rounded-2xl bg-slate-800 px-5 py-3 text-sm font-bold text-white hover:bg-slate-700">
                    Register Customer
                  </button>
                </form>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-6 shadow-sm">
                <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100">Post Transaction</h3>
                <div className="mt-4 space-y-4">
                  <select
                    value={selectedCustomerId}
                    onChange={(event) => setSelectedCustomerId(event.target.value)}
                    className="w-full rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm outline-none"
                  >
                    <option value="">Select customer</option>
                    {khataCustomers.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name} — ₹{customer.balance}
                      </option>
                    ))}
                  </select>

                  <input
                    type="number"
                    value={transactionAmount}
                    onChange={(event) => setTransactionAmount(event.target.value)}
                    placeholder="Amount (₹)"
                    className="w-full rounded-2xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-4 py-3 text-sm outline-none"
                  />

                  <div className="grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => handleUpdateBalance('add')}
                      className="rounded-2xl bg-rose-500 px-4 py-3 text-sm font-bold text-white hover:bg-rose-600"
                    >
                      Give Credit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUpdateBalance('receive')}
                      className="rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-500"
                    >
                      Receive Payment
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  )
}

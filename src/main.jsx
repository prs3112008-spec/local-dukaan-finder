import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App.jsx'
import { logDevWarning } from './utils/errors'

const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(swUrl, registration) {
    if (!registration) return

    const checkForUpdates = async () => {
      if (registration.installing || !navigator.onLine) return
      try {
        const resp = await fetch(swUrl, {
          cache: 'no-store',
          headers: {
            cache: 'no-store',
            'cache-control': 'no-cache'
          }
        })
        if (resp?.status === 200) {
          await registration.update()
        }
      } catch (error) {
        if (navigator.onLine) {
          logDevWarning('PWA update check failed:', error)
        }
      }
    }

    void checkForUpdates()
    setInterval(checkForUpdates, 60 * 1000)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates()
      }
    })
  },
  onNeedRefresh() {
    updateSW(true)
  }
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

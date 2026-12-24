import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App.tsx'
import { captureInstallPrompt } from './lib/installPrompt'
import './index.css'

// Register the generated service worker explicitly so the scope stays tied to
// the deployed subpath. autoUpdate makes a new deploy take over on next load.
registerSW({ immediate: true })

// FAT-215: Chromium fires beforeinstallprompt once per load, possibly before
// React mounts, so start listening now.
captureInstallPrompt()

const rootElement = document.getElementById('root')

if (!rootElement) {
  throw new Error('Missing #root element in index.html')
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

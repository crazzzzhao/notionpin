import './globals.css'
import './assets/main.css'
import './browserPreloadShim'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { SymbolStyles } from './components/ui/sf-symbol'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SymbolStyles />
    <App />
  </StrictMode>
)

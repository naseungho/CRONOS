import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './mock.js' // PREVIEW ONLY: fake desktop bridge
import App from './App.jsx'
import './index.css'

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)

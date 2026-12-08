import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Workspace } from './session'
import { applyAppearance } from './appearance'
import './style.css'
import './contrast.css'

applyAppearance()

createRoot(document.getElementById('root')!).render(<StrictMode><Workspace /></StrictMode>)

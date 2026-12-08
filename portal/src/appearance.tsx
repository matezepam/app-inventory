import { useState } from 'react'

const choices = {
  default: 'Original colors',
  paper: 'Black on white',
  ink: 'White on black'
}
type Theme = keyof typeof choices

function preference(): Theme {
  const stored = localStorage.getItem('appearance')
  return stored === 'paper' || stored === 'ink' ? stored : 'default'
}

export function applyAppearance(theme = preference()) {
  if (theme === 'default') delete document.documentElement.dataset.contrast
  else document.documentElement.dataset.contrast = theme
}

export function Appearance() {
  const [theme, setTheme] = useState(preference)
  return <section className="panel settings">
    <h2>Accessibility</h2>
    <label>Appearance<select value={theme} onChange={event => {
      const next = event.target.value as Theme
      localStorage.setItem('appearance', next)
      applyAppearance(next)
      setTheme(next)
    }}>
      {Object.entries(choices).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
    </select></label>
  </section>
}

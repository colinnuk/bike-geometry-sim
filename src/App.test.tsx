import { render, screen } from '@testing-library/react'
import App from './App'

describe('App shell', () => {
  it('renders a controls sidebar and a canvas region', () => {
    render(<App />)

    expect(screen.getByRole('complementary', { name: /bike controls/i })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: /bike drawing/i })).toBeInTheDocument()
  })

  it('shows the app title', () => {
    render(<App />)

    expect(
      screen.getByRole('heading', { level: 1, name: /bike geometry sim/i }),
    ).toBeInTheDocument()
  })
})

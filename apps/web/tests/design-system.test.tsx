import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { DesignSystemPage } from '../src/pages/design-system'

afterEach(cleanup)

describe('RetailIQ component library', () => {
  it('renders the showcase and disables unavailable actions', () => {
    render(<DesignSystemPage />)
    expect(screen.getByRole('heading', { name: 'Component library' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Unavailable' })).toBeDisabled()
  })
  it('associates validation errors with the labeled input', () => {
    render(<DesignSystemPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Save demo' }))
    const input = screen.getByRole('textbox', { name: /Display name/ })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription(/Enter a display name/)
  })
  it('updates the local result from native form controls', () => {
    render(<DesignSystemPage />)
    fireEvent.change(screen.getByRole('textbox', { name: /Display name/ }), {
      target: { value: 'Spring campaign' },
    })
    fireEvent.change(screen.getByRole('combobox', { name: 'Customer segment' }), {
      target: { value: 'loyal' },
    })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include returns' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save demo' }))
    expect(
      screen.getByText('Demo saved: Spring campaign · loyal · returns included'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }))
    expect(screen.queryByText(/Demo saved:/)).not.toBeInTheDocument()
  })
  it('opens a named modal and cancels without confirmation', () => {
    render(<DesignSystemPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Open dialog' }))
    const dialog = screen.getByRole('dialog', { name: 'Preview confirmation' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Demo confirmation completed.')).not.toBeInTheDocument()
  })
  it('confirms a modal action and announces the result', () => {
    render(<DesignSystemPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Open dialog' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm demo' }))
    expect(screen.getByText('Demo confirmation completed.')).toBeInTheDocument()
  })
  it('displays an explicit empty state with a working action', () => {
    render(<DesignSystemPage />)
    expect(screen.getByRole('heading', { name: 'No results yet' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Explore example' }))
    expect(screen.getByText('Demo empty-state action selected.')).toBeInTheDocument()
  })
})

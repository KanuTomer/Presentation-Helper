// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { modelLabel } from '../src/shared/models'
import { SessionSettings } from '../src/renderer/setup'

afterEach(() => cleanup())

describe('Setup model picker', () => {
  it('lists new models as unpriced and checks for more on request', async () => {
    const catalog = (ids: string[]) => ({ models: [{ id: 'gpt-6-luna', label: 'GPT-6 Luna', reviewed: true }, ...ids.map((id) => ({ id, label: modelLabel(id), reviewed: false }))], checkedAt: '2026-12-03T09:00:00.000Z' })
    const presenter = { getModels: vi.fn(async () => catalog(['gpt-7-sol'])), refreshModels: vi.fn(async () => catalog(['gpt-7-sol', 'gpt-7-nova'])), updateSettings: vi.fn(async () => undefined) }
    Object.defineProperty(window, 'presenter', { configurable: true, value: presenter })
    const settings = { modelMode: 'normal', normalModel: 'gpt-6-luna', strongModel: 'gpt-6-luna' } as never
    render(<SessionSettings settings={settings} apiKeyStatus={{ configured: true, masked: true, protection: 'windows-dpapi' } as never} onChange={async () => undefined} />)
    expect(await screen.findAllByText('GPT-7 Sol · New, unpriced')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Check for new models', hidden: true }))
    await waitFor(() => expect(screen.getByRole('status', { hidden: true }).textContent).toContain('2 new models'))
    expect(screen.getAllByText('GPT-7 Nova · New, unpriced')).toHaveLength(2)
  })
})

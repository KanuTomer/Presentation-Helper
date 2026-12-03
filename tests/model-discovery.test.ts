import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { discoverableModels, modelLabel, resolveModel } from '../src/shared/models'
import { AiService, type OpenAIClientLike } from '../src/main/ai/service'
import { SNAPSHOT_QUESTION } from '../src/main/ai/snapshotPrompt'

let userData = ''
vi.mock('electron', () => ({ app: { getPath: () => userData } }))
afterEach(async () => { if (userData) await rm(userData, { recursive: true, force: true }); userData = '' })

const listed = ['gpt-7-sol', 'gpt-6-luna', 'gpt-6.2-nova', 'gpt-7-sol-2027-01-15', 'gpt-7-audio', 'gpt-7-realtime', 'gpt-image-2',
  'gpt-4.1', 'gpt-4o', 'gpt-4o-mini-transcribe', 'text-embedding-3-large', 'gpt-7-search', 'o9', 'gpt-7']

describe('model discovery', () => {
  it('keeps only new GPT chat models, newest first', () => {
    expect(discoverableModels(listed)).toEqual(['gpt-7', 'gpt-7-sol', 'gpt-6.2-nova'])
    expect(modelLabel('gpt-7-sol')).toBe('GPT-7 Sol')
    expect(modelLabel('gpt-6.2-nova')).toBe('GPT-6.2 Nova')
  })
  it('resolves reviewed models, and discovered ones only once listed, without prices', () => {
    expect(resolveModel('gpt-6-luna')?.inputUsdPerMillion).toBe(0.1)
    expect(resolveModel('gpt-7-sol')).toBeUndefined()
    expect(resolveModel('gpt-7-sol', ['gpt-7-sol'])).toMatchObject({ label: 'GPT-7 Sol', imageInput: true, structuredOutputs: true, reasoning: ['low', 'medium', 'high'] })
    expect(resolveModel('gpt-4.1', ['gpt-4.1'])).toBeUndefined()
  })
  it('lists account models, stores them across restarts, and records discovered-model usage as Unpriced', async () => {
    userData = await mkdtemp(join(tmpdir(), 'presenter-models-'))
    const { SettingsStore } = await import('../src/main/settings/store')
    const store = new SettingsStore(); await store.initialize()
    const solution = { task: 'math', interpretedProblem: 'Solve x² = 4.', explanation: 'Roots.', equations: ['x^2=4'], steps: ['Take roots.'], finalResult: 'x = ±2', codeBlocks: [], clarification: '', support: 'general-technical', evidenceIssue: 'none', warning: null, evidence: [] }
    const create = vi.fn(async () => ({ output_text: JSON.stringify(solution), model: 'gpt-7-sol', usage: { input_tokens: 50, output_tokens: 100 } }))
    const client: OpenAIClientLike = { models: { list: vi.fn(async () => ({ data: listed.map((id) => ({ id })) })) }, responses: { create }, audio: { transcriptions: { create: vi.fn() } } }
    const ai = new AiService({ getKey: vi.fn() }, store, { search: () => [] }, { clientFactory: async () => client })

    await store.setDiscoveredModels(await ai.discoverModels())
    const restarted = new SettingsStore(); await restarted.initialize()
    expect(restarted.discoveredModels).toMatchObject({ ids: ['gpt-7', 'gpt-7-sol', 'gpt-6.2-nova'], checkedAt: expect.any(String) })

    await store.updateSettings({ normalModel: 'gpt-7-sol' })
    await expect(ai.generate(SNAPSHOT_QUESTION, [], { snapshotDataUrl: 'data:image/png;base64,eA==' })).resolves.toMatchObject({ responseStyle: 'solution' })
    expect(create.mock.calls[0]?.[0]).toMatchObject({ model: 'gpt-7-sol' })
    expect(store.usageRecords.at(-1)).toMatchObject({ requestedModel: 'gpt-7-sol', priced: false, estimatedUsd: 0 })
  })
})

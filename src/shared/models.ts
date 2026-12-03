export type ReasoningEffort = 'low' | 'medium' | 'high'
export interface ModelDefinition {
  id: string
  label: string
  imageInput: boolean
  structuredOutputs: boolean
  reasoning: readonly ReasoningEffort[]
  inputUsdPerMillion: number
  outputUsdPerMillion: number
}
const efforts = ['low', 'medium', 'high'] as const
export const MODEL_REGISTRY: readonly ModelDefinition[] = Object.freeze([
  { id: 'gpt-6-luna', label: 'GPT-6 Luna', imageInput: true, structuredOutputs: true, reasoning: efforts, inputUsdPerMillion: 0.1, outputUsdPerMillion: 0.5 },
  { id: 'gpt-6-sol', label: 'GPT-6 Sol', imageInput: true, structuredOutputs: true, reasoning: efforts, inputUsdPerMillion: 2, outputUsdPerMillion: 10 },
  { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', imageInput: true, structuredOutputs: true, reasoning: efforts, inputUsdPerMillion: 2, outputUsdPerMillion: 10 },
  { id: 'gpt-6-astra', label: 'GPT-6 Astra', imageInput: true, structuredOutputs: true, reasoning: efforts, inputUsdPerMillion: 10, outputUsdPerMillion: 50 },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna', imageInput: true, structuredOutputs: true, reasoning: efforts, inputUsdPerMillion: 0.2, outputUsdPerMillion: 1.2 },
  { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra', imageInput: true, structuredOutputs: true, reasoning: efforts, inputUsdPerMillion: 2, outputUsdPerMillion: 12 }
])
export function findModel(id: string): ModelDefinition | undefined { return MODEL_REGISTRY.find((model) => model.id === id) }
/** Discovered model ids follow current OpenAI chat-model naming, such as gpt-7-sol. */
const DISCOVERABLE_ID = /^gpt-(\d+)(?:\.(\d+))?(?:-([a-z]+))?$/
const NON_CHAT_WORDS = /audio|realtime|tts|transcribe|image|search|embedding|vision|codex/
export const MAX_DISCOVERED_MODELS = 20
const MIN_VERSION = Math.min(...MODEL_REGISTRY.map((model) => modelVersion(model.id) ?? Infinity))
function modelVersion(id: string): number | undefined {
  const match = DISCOVERABLE_ID.exec(id)
  return match ? Number(match[1]) + Number(match[2] ?? 0) / 100 : undefined
}
/** Picks unreviewed GPT chat models from a model list: no snapshots, audio, image or older families. */
export function discoverableModels(ids: readonly string[]): string[] {
  const known = new Set(MODEL_REGISTRY.map((model) => model.id))
  const found = ids.filter((id) => {
    const version = modelVersion(id)
    return version !== undefined && version >= MIN_VERSION && !known.has(id) && !NON_CHAT_WORDS.test(id)
  })
  return [...new Set(found)].sort((a, b) => (modelVersion(b)! - modelVersion(a)!) || a.localeCompare(b)).slice(0, MAX_DISCOVERED_MODELS)
}
/** gpt-7-sol becomes GPT-7 Sol. */
export function modelLabel(id: string): string {
  return id.replace(/^gpt-/, 'GPT-').replace(/-([a-z])([a-z]*)$/, (_match, first: string, rest: string) => ` ${first.toUpperCase()}${rest}`)
}
/**
 * A reviewed model, or a discovered one assumed to work like the current GPT-6
 * family. Discovered models have no known prices, so their usage is Unpriced.
 */
export function resolveModel(id: string, discovered: readonly string[] = []): ModelDefinition | undefined {
  const reviewed = findModel(id)
  if (reviewed) return reviewed
  if (!discovered.includes(id) || discoverableModels([id]).length === 0) return undefined
  return { id, label: modelLabel(id), imageInput: true, structuredOutputs: true, reasoning: efforts, inputUsdPerMillion: Number.NaN, outputUsdPerMillion: Number.NaN }
}

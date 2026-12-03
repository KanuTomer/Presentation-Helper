import { app, clipboard, dialog, ipcMain, screen } from 'electron'
import { randomUUID } from 'node:crypto'
import { channels } from '../../shared/channels.js'
import {
  documentImportResultSchema, documentInspectionPageSchema, documentSearchHitsSchema, transcriptionDraftSchema,
  type AppSettings, type AppStatus, type CaptureTestInput,
  type DeleteAllLocalDataResult, type DocumentInspectionPage, type DocumentSearchHit,
  type ModelCatalog, type OutboundTransmissionPreview
} from '../../shared/contracts.js'
import { MODEL_REGISTRY, modelLabel } from '../../shared/models.js'
import type { SettingsStore } from '../settings/store.js'
import type { SecretStore } from '../settings/secrets.js'
import type { RetrievalIndex } from '../retrieval/index.js'
import type { AiService } from '../ai/service.js'
import { TypedAnswerController } from '../ai/typedAnswerController.js'
import type { AudioController } from '../audio/controller.js'
import { operationError } from '../operations/coordinator.js'
import type { WindowManager } from '../windows/windowManager.js'
import type { CaptureProtection } from '../windows/captureProtection.js'
import { parseDocumentId, parseDocumentInspectionRequest, parseDocumentSearchQuery } from './documentValidation.js'
import { parseSettingsPatch, validateSettingsMutation } from '../settings/validation.js'
import type { TransmissionPreviewGate } from '../privacy/transmissionPreview.js'
import { LocalDataDeletionService } from '../settings/dataDeletion.js'
import { ShortcutSettingsTransaction } from '../settings/shortcutTransaction.js'
import { scheduleRelaunchAfterDeletion } from './relaunchAfterDeletion.js'
import { parseAnswerFormat, parseClipboardCode } from './interactionValidation.js'
import { applyClickThroughTransaction } from '../windows/clickThroughTransaction.js'
import { SnapshotStore } from '../snapshots/store.js'
import { SnapshotController } from '../snapshots/controller.js'
import { electronSnapshotCapture } from '../snapshots/electronCapture.js'
import { SNAPSHOT_TYPED_MAX } from '../ai/snapshotPrompt.js'

interface Services {
  store: SettingsStore
  secrets: SecretStore
  retrieval: RetrievalIndex
  ai: AiService
  audio: AudioController
  windows: WindowManager
  capture: CaptureProtection
  transmissionPreview: TransmissionPreviewGate
}
export interface RegisteredIpcServices { deletion: LocalDataDeletionService; refreshModels(): Promise<ModelCatalog> }

export function modelCatalog(store: Pick<SettingsStore, 'discoveredModels'>): ModelCatalog {
  const { ids, checkedAt } = store.discoveredModels
  return {
    models: [
      ...MODEL_REGISTRY.map(({ id, label }) => ({ id, label, reviewed: true })),
      ...ids.map((id) => ({ id, label: modelLabel(id), reviewed: false }))
    ],
    ...(checkedAt ? { checkedAt } : {})
  }
}

function validate(event: Electron.IpcMainInvokeEvent): void {
  const url = event.senderFrame?.url ?? ''
  if (!(url.startsWith('file:') || url.startsWith('http://localhost:') || url.startsWith('http://127.0.0.1:'))) throw new Error('Blocked IPC request from an untrusted frame.')
}

export function registerIpc(services: Services): RegisteredIpcServices {
  const { store, secrets, retrieval, ai, audio, windows, capture, transmissionPreview } = services
  const refreshModels = async (): Promise<ModelCatalog> => {
    await store.setDiscoveredModels(await ai.discoverModels())
    return modelCatalog(store)
  }
  const snapshots = new SnapshotController(new SnapshotStore(electronSnapshotCapture(windows)), ai, audio.operations, transmissionPreview)
  app.once('before-quit', () => snapshots.frames.clear())
  const handle = <T extends unknown[]>(channel: string, fn: (event: Electron.IpcMainInvokeEvent, ...args: T) => unknown) => ipcMain.handle(channel, (event, ...args) => { validate(event); return fn(event, ...(args as T)) })
  const status = (): AppStatus => {
    const { escapeWarning, ...operationStatus } = audio.operations.snapshot()
    return {
      ...operationStatus, workspace: windows.workspaceStatus, clickThrough: windows.clickThroughStatus,
      appearance: { glassHaze: store.settings.glassHaze, liveGlass: store.settings.liveGlass },
      capture: capture.status(windows.window), listening: audio.listening,
      audioSource: audio.activeEndpoint?.name ?? audio.devices.find((device) => device.id === store.settings.selectedAudioEndpointId)?.name ?? 'Windows default output (WASAPI loopback)',
      temporaryAudioExists: Boolean(audio.temporaryAudio), helperAvailable: audio.helper.available, helperState: audio.helper.state,
      helperError: audio.helper.lastError ?? audio.warning, audioDevices: audio.devices, selectedAudioEndpointId: store.settings.selectedAudioEndpointId,
      lastCapture: audio.lastCapture, activeAudioEndpoint: audio.activeEndpoint,
      shortcutWarnings: [...windows.shortcutWarnings, ...(escapeWarning ? [escapeWarning] : [])],
      shortcutRegistrations: windows.shortcutRegistrations,
      privacyConsent: store.privacyConsent,
      sessionUsage: store.sessionUsageStatus,
      selectedModel: store.settings.modelMode === 'strong' ? store.settings.strongModel : store.settings.normalModel,
      selectedReasoning: (store.settings.modelMode === 'strong' ? store.settings.strongReasoning : store.settings.normalReasoning) ?? 'medium',
      ...(transmissionPreview.current ? { outboundPreview: transmissionPreview.current } : {}),
      ...(store.recoveryWarning ? { settingsRecoveryWarning: store.recoveryWarning } : {})
    }
  }
  const send = (channel: string, value: unknown): void => { for (const window of windows.windows) window.webContents.send(channel, value) }
  const broadcast = (): void => send(channels.status, status())
  windows.onClickThroughStatusChange = broadcast
  windows.onWorkspaceStatusChange = broadcast
  windows.onEnableClickThrough = () => { void applyClickThrough(true).catch(() => windows.emergencyUnlock()) }
  audio.onState = broadcast
  audio.onTranscriptDraft = (draft) => windows.presenterWindow?.webContents.send(channels.transcriptDraft, transcriptionDraftSchema.parse(draft))
  audio.onError = (error) => send(channels.appError, error)
  const deletion = new LocalDataDeletionService(() => audio.operations.acquireMaintenance(), {
    session: async () => { snapshots.frames.clear(); ai.clearSession(); await store.startNewSession() },
    documents: () => retrieval.clearAll(),
    usage: () => store.clearUsage(),
    compatibility: () => store.clearCaptureResults(),
    consent: () => store.clearListeningConsent(),
    apiKey: () => secrets.deleteKey(),
    temporaryAudio: () => audio.clearOwnedTemporaryAudioForMaintenance(),
    settings: async () => {
      const defaults = await store.resetSettings()
      await store.clearWindowBounds()
      await store.dismissRecoveryWarning()
      if (!windows.applyShortcutSet(defaults.askShortcut, defaults.hideShortcut, defaults)) {
        throw new Error('Default application shortcuts could not be registered. Restart PresenterAI and retry deletion.')
      }
      if (audio.helper.available) {
        await audio.configureShortcut(defaults.listenShortcut)
      }
      windows.setClickThrough(defaults.clickThrough)
    }
  })
  const shortcutTransaction = new ShortcutSettingsTransaction(
    windows,
    (accelerator) => audio.configureShortcut(accelerator)
  )
  const typedAnswers = new TypedAnswerController(ai, audio.operations, transmissionPreview)
  handle(channels.attachScreenshot, () => { requirePresenter(); return snapshots.attach() })
  handle(channels.discardScreenshot, () => snapshots.frames.clear())
  handle<[unknown, unknown]>(channels.askAboutScreen, (_event, question, attachmentId) => {
    requirePresenter()
    if (typeof question !== 'string' || question.trim().length > SNAPSHOT_TYPED_MAX) throw new Error(`Questions with a screenshot are limited to ${SNAPSHOT_TYPED_MAX.toLocaleString('en-US')} characters.`)
    if (typeof attachmentId !== 'string' || !/^[a-f0-9-]{36}$/i.test(attachmentId)) throw new Error('Invalid screenshot.')
    return snapshots.ask(question, attachmentId)
  })

  handle(channels.getStatus, () => status())
  handle(channels.getSettings, () => store.settings)
  handle<[unknown]>(channels.updateSettings, async (_event, value) => {
    const patch = parseSettingsPatch(value)
    const previous = store.settings
    validateSettingsMutation(previous, patch, audio.operations.isBusy)
    if (Object.prototype.hasOwnProperty.call(patch, 'clickThrough')) {
      if (Object.keys(patch).length !== 1) throw new Error('Change click-through separately from other settings.')
      await applyClickThrough(Boolean(patch.clickThrough))
      return store.settings
    }
    const next = { ...previous, ...patch }
    const shortcutsChanged = ['askShortcut', 'hideShortcut', 'listenShortcut']
      .some((key) => Object.prototype.hasOwnProperty.call(patch, key))
    const settings = shortcutsChanged
      ? await shortcutTransaction.apply({
          previous,
          next,
          commit: () => store.updateSettings(patch),
          rollbackPersistence: () => store.updateSettings(previous)
        })
      : await store.updateSettings(patch)
    if (patch.fontScale !== undefined) windows.applyFontScale(settings.fontScale)
    if (Object.prototype.hasOwnProperty.call(patch, 'selectedAudioEndpointId')) {
      try { await audio.refreshDevices() }
      catch (error) {
        audio.warning = `The setting was saved, but audio devices could not be refreshed: ${(error as Error).message}`
      }
    }
    broadcast()
    return settings
  })
  const applyClickThrough = async (enabled: boolean) => {
    const result = await applyClickThroughTransaction(windows, store, enabled)
    broadcast()
    return result
  }
  handle(channels.getApiKeyStatus, () => secrets.status())
  handle<[string]>(channels.saveApiKey, (_event, key) => secrets.saveKey(key))
  handle(channels.deleteApiKey, () => secrets.deleteKey())
  handle(channels.testApiKey, () => ai.testKey())
  handle(channels.getModels, () => modelCatalog(store))
  handle(channels.refreshModels, () => refreshModels())
  handle<[unknown, unknown]>(channels.ask, (_event, question, requestedFormat) => {
    requirePresenter()
    if (typeof question !== 'string') throw new Error('Invalid question.')
    return typedAnswers.ask(question, parseAnswerFormat(requestedFormat))
  })
  // A snapshot request clears its own frame when it ends; cancelling anything
  // else must keep an attached screenshot the presenter is still showing.
  handle(channels.cancel, () => audio.cancel())
  handle(channels.clearSession, () => { snapshots.frames.clear(); ai.clearSession() })
  handle(channels.startNewSession, async () => {
    snapshots.frames.clear()
    ensureIdle(audio)
    ai.clearSession()
    const budget = await store.startNewSession()
    broadcast()
    return budget
  })
  handle(channels.getUsage, () => store.usageLedger)
  handle(channels.clearUsage, async () => { ensureIdle(audio); await store.clearUsage(); broadcast() })
  handle(channels.clearCaptureResults, async () => { ensureIdle(audio); await store.clearCaptureResults(); broadcast() })
  handle<[unknown]>(channels.acceptListeningConsent, async (_event, version) => {
    if (!Number.isInteger(version) || version !== store.privacyConsent.requiredVersion) {
      throw new Error('The listening disclosure version is not current.')
    }
    const result = await store.acceptListeningConsent(version as number)
    broadcast()
    return result
  })
  handle<[unknown, unknown]>(channels.acknowledgeTransmissionPreview, (_event, operationId, stage) => {
    if (!validOperationId(operationId) || (stage !== 'transcription' && stage !== 'response')) {
      throw new Error('Invalid transmission-preview acknowledgement.')
    }
    transmissionPreview.acknowledge(operationId, stage as OutboundTransmissionPreview['stage'])
  })
  handle(channels.dismissSettingsRecoveryWarning, async () => { await store.dismissRecoveryWarning(); broadcast() })
  handle(channels.listDocuments, () => retrieval.listDocuments())
  handle(channels.selectDocuments, async () => {
    const result = await dialog.showOpenDialog(windows.setupWindow!, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Presentation documents', extensions: ['pptx', 'pdf', 'md', 'markdown', 'txt'] }] })
    if (result.canceled) return { documents: retrieval.listDocuments(), outcomes: [] }
    return documentImportResultSchema.parse(await retrieval.addFiles(result.filePaths))
  })
  handle<[unknown]>(channels.removeDocument, (_event, id) => retrieval.remove(parseDocumentId(id)))
  handle(channels.clearAllDocuments, async () => { ensureIdle(audio); await retrieval.clearAll(); broadcast() })
  handle<[unknown]>(channels.searchDocuments, async (_event, query): Promise<DocumentSearchHit[]> => {
    const normalized = parseDocumentSearchQuery(query)
    return documentSearchHitsSchema.parse(await retrieval.searchDocuments(normalized))
  })
  handle<[unknown]>(channels.inspectDocument, async (_event, request): Promise<DocumentInspectionPage> => {
    const parsed = parseDocumentInspectionRequest(request)
    const page = await retrieval.inspectDocument(parsed.documentId, parsed.offset, parsed.limit)
    return documentInspectionPageSchema.parse(page)
  })
  handle<[unknown]>(channels.clickThrough, (_event, enabled) => {
    if (typeof enabled !== 'boolean') throw new Error('Invalid click-through state.')
    return applyClickThrough(enabled)
  })
  const requirePresenter = (): void => {
    if (!windows.isPresenter || windows.workspaceStatus.setupRequest) throw new Error('Enter presenter mode and dismiss the Setup confirmation before starting a request.')
  }
  handle(channels.enterPresenter, () => { ensureIdle(audio); windows.enterPresenter() })
  handle<[unknown]>(channels.requestSetup, (_event, section) => {
    if (!['settings', 'privacy', 'documents', 'capture'].includes(String(section))) throw new Error('Invalid Setup section.')
    windows.requestSetup(section as 'settings' | 'privacy' | 'documents' | 'capture')
  })
  handle<[unknown]>(channels.confirmSetup, async (_event, cancelActive) => {
    if (typeof cancelActive !== 'boolean') throw new Error('Invalid cancellation confirmation.')
    if (windows.workspaceStatus.mode !== 'presenter' || !windows.workspaceStatus.setupRequest) throw new Error('No pending Setup confirmation.')
    if (audio.operations.isBusy) {
      if (!cancelActive) throw new Error('Cancel the active operation before leaving presenter mode.')
      const result = await audio.cancel()
      if (!result.ok) throw new Error(result.error.message)
    }
    ensureIdle(audio)
    snapshots.frames.clear()
    windows.confirmSetup()
  })
  handle(channels.dismissSetup, () => windows.dismissSetupRequest())
  handle(channels.getGlassDisplay, () => windows.glassDisplay)
  handle<[unknown]>(channels.resizePresenter, (_event, height) => {
    if (typeof height !== 'number') throw new Error('Invalid content height.')
    windows.resizePresenter(height)
  })
  handle(channels.showSettings, () => windows.openSettings())
  handle(channels.toggleListening, () => { requirePresenter(); return audio.toggleListening() })
  handle<[unknown]>(channels.copyCode, (_event, value) => {
    clipboard.writeText(parseClipboardCode(value))
  })
  handle(channels.refreshAudioDevices, () => audio.refreshDevices(true))
  handle(channels.retryShortcuts, async () => {
    ensureIdle(audio)
    const current = store.settings
    try {
      await shortcutTransaction.apply({
        previous: current, next: current,
        commit: async () => windows.shortcutRegistrations,
        rollbackPersistence: async () => undefined
      })
    } finally { broadcast() }
    return windows.shortcutRegistrations
  })
  handle<[string]>(channels.ackListeningIndicator, (_event, operationId) => {
    if (typeof operationId !== 'string' || operationId.length < 1 || operationId.length > 128) throw new Error('Invalid operation identifier.')
    audio.acknowledgeListeningIndicator(operationId)
  })
  handle<[string]>(channels.ackAnswerVisible, (_event, operationId) => {
    if (typeof operationId !== 'string' || operationId.length < 1 || operationId.length > 128) throw new Error('Invalid operation identifier.')
    audio.acknowledgeAnswerVisible(operationId)
  })
  handle<[string]>(channels.ackTranscriptVisible, (_event, operationId) => {
    if (!validOperationId(operationId)) throw new Error('Invalid operation identifier.')
    audio.acknowledgeTranscriptVisible(operationId)
  })
  handle<[boolean]>(channels.setCaptureProtection, (_event, enabled) => {
    // Compatibility tests toggle protection on the Setup window only; the
    // presenter is always protected.
    if (typeof enabled !== 'boolean' || windows.isPresenter) throw new Error('Presenter protection cannot be disabled. Return to Setup first.')
    if (!windows.setupWindow) throw new Error('The Setup window is unavailable.')
    capture.setEnabled(windows.setupWindow, enabled); broadcast()
  })
  handle<[CaptureTestInput]>(channels.saveCaptureResult, async (_event, input) => {
    const gpu = await app.getGPUInfo('basic') as { gpuDevice?: Array<{ deviceString?: string }> }
    const result = {
      ...input, id: randomUUID(), testedAt: new Date().toISOString(),
      environment: {
        windowsBuild: process.getSystemVersion(), presenterVersion: app.getVersion(), electronVersion: process.versions.electron,
        gpu: gpu.gpuDevice?.[0]?.deviceString ?? 'Unknown', monitorCount: screen.getAllDisplays().length
      }
    }
    await store.addCaptureResult(result); broadcast(); return result
  })
  handle<[string]>(channels.removeCaptureResult, async (_event, id) => { await store.removeCaptureResult(id); broadcast() })
  handle<[unknown]>(channels.deleteAllLocalData, async (_event, confirmation): Promise<DeleteAllLocalDataResult> => {
    const outcome = await deletion.deleteAll(confirmation)
    broadcast()
    scheduleRelaunchAfterDeletion(outcome, app)
    return outcome
  })
  return { deletion, refreshModels }
}

function ensureIdle(audio: AudioController): void {
  if (audio.operations.isBusy) {
    throw operationError('busy', 'Finish or cancel the active PresenterAI operation before clearing local data.', false)
  }
}

function validOperationId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 128
}

# PresenterAI

PresenterAI is a private, local-first Windows copilot for presentations, technical reviews, and coding discussions. It stays above the application you are presenting, retrieves supporting details from your local documents, and produces concise answers or copyable code without sending an entire document to the model.

> PresenterAI is an unsigned development beta for Windows 11 x64. Capture exclusion and system-audio reliability still require validation on each target setup.

## What it does

- Uses **Code** as the default answer style with copyable source-code cards; the **Presenter** answer style produces short, natural answers designed to be spoken aloud.
- Indexes PPTX, PDF, Markdown, and UTF-8 text locally with SQLite FTS5 and sends only selected evidence chunks to OpenAI.
- Captures bounded **Windows system output**, not microphone audio, through a restricted .NET helper. The transcript is shown as an editable draft before it can be submitted.
- Keeps the OpenAI key in Electron `safeStorage` (Windows DPAPI), keeps conversation state local, and sends Responses requests with `store:false`.
- Solves visible math problems, coding exercises, and errors through **Snapshot → Preview → Send → Solution**. No cropping or extra prompt is required.
- Offers GPT-6 Luna/Sol/Astra, GPT-6.1 Sol, and GPT-5.6 Luna/Terra with independently selected Normal/Strong reasoning levels.
- Prepares in an ordinary **Setup** window, then presents in a separate always-on-top window that is hidden from screen capture. The presenter uses adjustable "liquid glass": it blurs a live view of the screen behind it, and the view never leaves the PC. Windows acrylic blur is the fallback for low-power PCs. Appearance has Haze and Text size controls.
- Every presenter control has a keyboard shortcut while presenting, so you never move the cursor across a shared screen: Ctrl+Alt+Enter send, Ctrl+Alt+S snapshot, Ctrl+Alt+F Code/Presenter, Ctrl+Alt+A fold, Ctrl+Alt+C copy code, Ctrl+Alt+R retry, Ctrl+Alt+X cancel, Ctrl+Alt+1/2/3 transcript choices, Ctrl+Shift+I click-through on/off. Esc also cancels inside PresenterAI.
- Provides tray controls, configurable shortcuts, fail-closed click-through recovery, and USD usage estimates without application spending caps.
- Makes no telemetry, analytics, account, cloud-database, or hosted-backend connection.

## How it works

1. **Set up** — the normal Setup window opens first. Choose models, add a key, import documents, and review privacy settings.
2. **Enter presenter mode** — open the compact protected workspace, then type a question or review a system-audio transcript.
3. **Generate** — choose Code or Presenter and submit with `Ctrl+Enter`; PresenterAI retrieves up to five relevant local chunks.
4. **Review** — the window grows with its answer. Use **Fold answer / Show answer** to keep the composer compact without losing the response.

For a screen problem, press **Snapshot**, review the complete monitor image, then **Send**. Use **Retake** or **Discard** if it contains unwanted information. On multiple displays, select the monitor first. Math screenshots produce a mathematical solution even in Code mode; unclear screens produce a focused clarification.

## Run locally

### Requirements

- Windows 11 x64
- [Node.js 22 or newer](https://nodejs.org/)
- [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0) for the system-audio helper
- An OpenAI API key for transcription or generated answers

### Install and start

```powershell
git clone https://github.com/KanuTomer/Presentation-Helper.git
cd Presentation-Helper
npm ci
npm run helper:build
npm run dev
```

On first run:

1. In **Session & models**, save the API key and choose models and reasoning.
2. Open **Documents & context** to import non-sensitive PPTX, PDF, Markdown, or text fixtures.
3. Review and accept the listening disclosure before the first system-audio capture.
4. Confirm that listening is off and test `Ctrl+Shift+I` before enabling click-through.
5. Click **Enter presenter mode**, type a question, and press `Ctrl+Enter`.

Setup is a normal desktop window and may appear in recordings. Presenter mode requests Windows capture exclusion where supported; it is not a universal guarantee. Returning through **Setup** or tray Settings requires a warning inside the protected workspace before Setup is exposed. Active work must finish or be explicitly cancelled first. Ask/listen shortcuts do not enter presenter mode from Setup.

The typed/document workflow still runs if the helper is unavailable; only system-audio controls are disabled.

## Shortcuts

| Action | Default |
|---|---|
| Focus the composer | `Ctrl+Space` |
| Hide or show PresenterAI | `Ctrl+Shift+H` |
| Start or stop system-audio capture | `Ctrl+Shift+Space` |
| Restore interaction after click-through | `Ctrl+Shift+I` |
| Submit the reviewed question | `Ctrl+Enter` |
| Cancel the active operation (in a PresenterAI window) | `Esc` |

Ask, hide/show, and listening shortcuts can be changed in Settings. `Ctrl+Shift+I` is fixed so click-through always has a known recovery path; **Tray → Show PresenterAI** is the second recovery method.

## Build the Windows installer

```powershell
npm run package:win
```

The command builds the helper and Electron application, creates the unsigned NSIS installer under `release/`, and writes `SHA256SUMS.txt`. Windows SmartScreen, Smart App Control, or an organization’s App Control policy may block unsigned binaries. Do not disable Windows security to run PresenterAI; use a trusted development environment or a future signed build.

## Development checks

The standard offline gate does not call OpenAI:

```powershell
npm audit --audit-level=high
npm run verify
npm run eval:m4
npm run eval:m6:preflight
npm run eval:m7
npm run test:e2e
```

Native and packaged checks:

```powershell
npm run test:helper-smoke
npm run package:win
npm run test:packaged-fts
npm run test:packaged-helper
npm run test:code-integrity-environment
```

Live evaluation scripts are opt-in, billable, and excluded from ordinary development and CI.

## Privacy and limitations

- Source documents and the FTS index stay on the computer. Only the current question, bounded local context, and selected evidence chunks are sent for an answer.
- System audio is captured in bounded helper memory. A final temporary WAV is deleted after transcription, and the transcript remains an editable in-memory draft until submission.
- There is no PresenterAI spending cap or small production output-token ceiling. Reasoning tokens are billable and included in output-token usage. USD figures are estimates; unknown returned model pricing is shown as Unpriced. Use OpenAI account/project billing controls if you need a spending limit.
- Screenshots stay in memory, are sent only after **Send**, and are cleared after completion, cancellation, ten minutes, or New Session. The entire selected monitor may contain sensitive information; inspect it before sending.
- To list newly released models, PresenterAI asks OpenAI for your account's model list with your key, at startup and when you press **Check for new models**. No other server is contacted. New models are marked Unpriced until a release adds their prices.
- DPAPI primarily protects the stored key from other Windows users; it cannot isolate it from every process already running as the same user.
- The transcription endpoint and Responses API have different retention rules. Review the current [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data) before using sensitive material.
- Document OCR, Chrome-process audio isolation, microphone capture, continuous listening, and automatic screenshots are not supported. Explicit snapshots use model vision; screen text can be misread, so review the interpreted problem and result.
- `setContentProtection(true)` is requested on Windows, but that is not a universal security guarantee. Record every capture application/version in the [compatibility matrix](docs/capture-compatibility/matrix.md).

## Validation status

| Area | Current standing |
|---|---|
| [M0–M2: Windows shell and capture protection](docs/validation/milestones-0-2.md) | Implemented; fullscreen, multi-monitor, Meet, OBS, and capture-path matrices remain unsigned. |
| [M3: typed presenter answers](docs/validation/milestone-3.md) | The accepted Luna/Terra report remains historical evidence. The natural spoken-delivery prompt is offline-green and awaits a separately authorized live revalidation. |
| [M4: document retrieval](docs/validation/milestone-4.md) | Accepted offline at 50/50 top-five recall with packaged Electron FTS5. |
| [M5–M6: capture and transcription](docs/validation/milestone-5.md) | Source and automated checks are green; physical device/Meet and billable live acceptance remain pending. |
| [M7: context and grounding](docs/validation/milestone-7.md) | Source complete and offline green at 50/50; formal live acceptance remains pending. |
| [M8: privacy, settings, and packaging](docs/validation/milestone-8.md) | Source complete/offline green; formal acceptance depends on M2–M7. |
| M9: continuous listening | Not implemented and remains experimental. |

See the [plan alignment record](docs/validation/plan-alignment.md), [beta.4 clear-glass record](docs/validation/clear-glass-compact-copilot.md), and [closed technical-preview guide](docs/manual/manual-mode-technical-preview.md) for the exact acceptance boundaries.

## Safety boundary

PresenterAI is intended for presentations and reviews where its use is permitted and disclosed. It does not include stealth activation, proctoring or examination evasion, hidden collaboration, process-tree browser capture, or claims of being “undetectable.”

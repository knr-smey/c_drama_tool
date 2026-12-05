# SOMRAIY LG - AI Video Dubbing Studio

**SOMRAIY LG** is an AI video dubbing application. A **Python** engine transcribes, translates, synthesizes, and remuxes videos into Khmer neural voiceovers (`km-KH`); the UI is **Next.js + Tailwind CSS**, shown in an **Electron** desktop window.

Two runtimes, each with one job:

- **Python** — the dubbing engine and HTTP API (`app.py`, `server.py`)
- **Node.js** — the UI (`app/`, `components/`) and the Electron desktop shell (`electron/`)

It runs two ways:

- **Desktop** — Electron window; it starts the Python server for you
- **Docker / browser** — one container serves the UI and API on port 8080

---

## 🚀 Key Highlights & Architecture

```
[ Video URL / File ]
        │
        ▼ (Stage 1: yt-dlp)
[ Downloaded MP4 Stream ]
        │
        ▼ (Stage 2: ffmpeg)
[ 16kHz Mono PCM Audio (WAV) ]
        │
        ▼ (Stage 3: faster-whisper int8)
[ Timestamped Dialogue Segments ]
        │
        ▼ (Stage 4: deep-translator)
[ Translated Khmer Dialogue (km) ]
        │
        ▼ (Stage 5: edge-tts + numpy)
[ Time-Aligned Khmer Voiceover Track ]
        │
        ▼ (Stage 6: ffmpeg remux)
[ Final Exported Khmer Dubbed Video ]
```

### 1. Pipeline Stages
1. **Media Ingestion**: Uses `yt-dlp` to fetch high-resolution MP4 video and audio streams (or consumes local video files directly).
2. **Audio Extraction**: Converts audio to 16kHz mono uncompressed PCM WAV via `ffmpeg` for optimal speech recognition.
3. **Speech-to-Text**: Runs `faster-whisper` (`base` / `small` / `medium` with `int8` quantization) to extract timestamped dialogue segments.
4. **Translation**: Translates dialogue segments into Khmer (`km`) via `deep-translator`, with automatic provider failover (Google → MyMemory → Google direct endpoint). If Google rate-limits the machine (HTTP 429), MyMemory is used instead, and the log shows which provider translated each line.
5. **Voiceover Synthesis**: Synthesizes neural Khmer speech using `edge-tts`:
   - `km-KH-PisethNeural` (Male — crisp, authoritative narration)
   - `km-KH-SreymomNeural` (Female — warm, melodious storytelling)
   Segments are time-aligned and mixed into a master PCM audio track matching the original video's duration.
6. **Audio-Video Remux**: Remuxes the voiceover with original video using `ffmpeg` (`-c:v copy -c:a aac -shortest`). Also supports **Studio Ducking** (15% original background score + 100% voiceover).

---

## 🛠️ Tech Stack & Requirements

- **Runtimes**: Python 3.10+ (engine) and Node.js 18+ with npm (UI)
- **Desktop shell**: Electron
- **API**: `Flask` + Server-Sent Events
- **Speech Recognition**: `faster-whisper` (`ctranslate2`, `int8` CPU inference)
- **Translation**: `deep-translator`
- **Neural TTS**: `edge-tts` (Microsoft Edge Neural Voices)
- **Media Engine**: `ffmpeg` (system executable or automatic `imageio-ffmpeg` provider) & `yt-dlp`
- **Frontend**: Next.js 14 (static export), React, Tailwind CSS, Lucide Icons

---

## 📦 Installation & Running

### Option A: Desktop (macOS / Windows / Linux)

1. Install Python 3.10+, Node.js 18+, and ffmpeg (macOS: `brew install ffmpeg`).
2. One-time setup (creates `.venv`, installs Python and npm packages):
   ```bash
   npm run setup
   ```
   On Windows, run the equivalent by hand: `python -m venv .venv`, `.venv\Scripts\pip install -r requirements.txt`, `npm install`.
3. Launch:
   ```bash
   npm run dev        # development: hot reload, UI on :3000
   npm run desktop    # production: builds the UI to out/, then opens Electron
   ```
   `./run-desktop.sh` or double-clicking `SOMRAIY LG.app` runs `npm run dev`.

Electron starts `server.py` (port 8080) with the `.venv` Python automatically.

> If macOS blocks the app, allow `Terminal`/`Electron` under **System Settings → Privacy & Security**.

### Option B: Browser only, no Docker

```bash
npm run build      # writes the static UI to out/
npm run server     # python3 server.py — UI + API on http://localhost:8080
```

### Option C: Docker (macOS, Linux, Windows with Docker Desktop)

```bash
docker compose up --build
```

Then open **http://localhost:8080** in your browser. The image builds the Next.js UI in a Node stage and serves it from the Python container.

- Finished videos appear in `./output/` on your host (mounted into the container).
- Use **“Select local video file”** to upload a local video from your computer into the container.
- **Play Video / Show in Folder** download the finished file through the browser.
- `docker compose down` stops the container; `docker compose logs -f` shows server logs.

Without Compose:
```bash
docker build -t somraiylg .
docker run --rm -p 8080:8080 -v "$(pwd)/output:/app/output" somraiylg
```

### ffmpeg resolution

SOMRAIY LG automatically detects `ffmpeg`/`ffprobe` from:
1. System `PATH`
2. `imageio-ffmpeg` bundled binary (included in requirements)
3. `./bin/ffmpeg` (or `ffmpeg.exe` on Windows)
4. Standard platform locations:
   - macOS: `/opt/homebrew/bin`, `/usr/local/bin`, `/opt/local/bin`
   - Linux: `/usr/bin`, `/usr/local/bin`, `/snap/bin`
   - Windows: `C:\ffmpeg\bin`, Chocolatey, WinGet

---

## 🖥️ User Interface & Controls

- **Split Dashboard Layout**:
  - **Left Panel (Control Center)**:
    - Target Video URL input with validation and clipboard paste button.
    - Local video picker (native dialog on desktop, upload in Docker/browser mode).
    - Khmer Voice cards: `Piseth Neural` (Male) vs `Sreymom Neural` (Female).
    - Faster-Whisper model selector (`base` for speed, `small` for balance, `medium` for precision).
    - Narration speed adjustments (`0.9x`, `1.0x`, `1.1x`, `1.2x`).
    - Remux Strategy: Full Voiceover Replacement vs Studio Background Ducking.
    - Episode Splitting: for 30 min+ videos, auto-split into balanced 5–12 min episodes and dub each one.
    - Primary action button ("Start Dubbing Pipeline") with dynamic loading spinner.
    - Clean "Cancel Operation" button to abort running tasks.
  - **Right Panel (Live Monitor & Diagnostic Terminal)**:
    - **Step Tracker**: 6 visual cards indicating `Pending`, `In Progress`, `Completed`, or `Error`.
    - **Dynamic Progress Bar**: Live gradient progress bar (0% to 100%).
    - **Diagnostic Console**: Color-coded live logs (`[INFO]`, `[WHISPER]`, `[TRANSLATE]`, `[SUCCESS]`, `[ERROR]`), Khmer text preview, auto-scroll lock, copy logs.
    - **Completion Banner**: Displays output path, duration, file size, with one-click Play / Show in Folder (or download in browser mode).

---

## 📁 File Structure

```
somraiylg/
├── app.py                   # Dubbing engine (DubbingAPI, 6-stage pipeline)
├── server.py                # Flask server: /api endpoints, SSE, serves out/
├── requirements.txt         # Python dependencies
├── app/ components/ lib/    # Next.js UI
├── next.config.js           # dev: proxies /api to :8080; build: static export to out/
├── electron/                # Desktop shell (starts server.py, native file dialog)
├── package.json             # npm scripts: setup, dev, desktop, build, server
├── run-desktop.sh           # Shortcut for `npm run dev`
├── SOMRAIY LG.app           # Double-click macOS launcher (`npm run dev`)
├── Dockerfile               # Two-stage image: build UI (Node), run server (Python)
├── docker-compose.yml       # Ports + output/model volume mounts
├── out/                     # Built UI (generated by `npm run build`)
└── output/                  # Created automatically (mounted in Docker)
    ├── uploads/             # Videos uploaded through the browser
    ├── stems/               # Temporary audio stems and TTS chunks (per job)
    └── *_SomraiyLG_*.mp4    # Finished exported dubbed videos
```

---

## 🛡️ Concurrency & Error Handling
- **Thread Isolation**: All heavy downloads, AI inference, translation queries, and ffmpeg muxing jobs run inside a non-blocking `threading.Thread(daemon=True)`. The UI never freezes.
- **Event Stream**: Python pushes structured events (`onEngineUpdate`, `onJobComplete`, `onJobError`) to the UI through `/api/events` (Server-Sent Events), in both desktop and Docker modes.
- **Graceful Diagnostics**: Subprocess failures (e.g. invalid URL, corrupt audio) emit exact stderr to the console and re-enable controls.

---

## 🩺 Troubleshooting

- **Logs show Chinese/original text as "Khmer"**: Google Translate was rate-limited (HTTP 429). The app now automatically falls back to MyMemory, and labels each line with the provider (`[Google]`, `[MyMemory]`, `[Google GTX]`). If all providers fail, those segments are marked `UNTRANSLATED` and skipped in the voiceover instead of producing silent TTS failures.
- **`TTS failed ... NoAudioReceived`**: the Khmer neural voice cannot speak non-Khmer text. This now only happens if the text is genuinely not Khmer; re-run once translation succeeds.
- **Chinese transcription is inaccurate**: use the `small` model instead of `base` (better accuracy, slower).
- **Output video is silent**: it was produced by an older run where translation/TTS failed. Regenerate it after updating.
- **Google keeps returning 429**: wait a while (the limit is temporary) or use a different network; MyMemory is used in the meantime.

---

## ⚠️ Notes
- Dubbing requires outbound internet access (yt-dlp, Google Translate, Edge TTS, and Whisper model download on first run).
- In Docker, the first run downloads the Whisper model into the `somraiylg_models` volume, so later runs start faster.
- On Apple Silicon, `faster-whisper` runs on CPU with `int8`; expect slower transcription for `medium` models.

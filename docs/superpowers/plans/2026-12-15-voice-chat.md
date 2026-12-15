# Voice Chat Implementation Plan

**Goal:** Build a minimal Persian, voice-only chat page backed by GapGPT speech recognition, text, and speech models.

**Architecture:** A local Node server serves one RTL page, keeps the API key server-side, transcribes each completed recording, streams a text completion, and sends generated speech sentence by sentence over SSE. The browser records with MediaRecorder and plays each audio segment as it arrives.

**Tech Stack:** Node.js, Express, Multer, OpenAI JavaScript SDK, browser MediaRecorder and Web Audio APIs.

## Global Constraints

- Use `https://api.gapgpt.ir/v1` as the API base URL.
- Use `gapgpt/whisper-1` for speech-to-text, `gpt-5-nano` for text, and `gpt-4o-mini-tts` for text-to-speech.
- Keep the API key in an ignored local `.env` file; never expose it to browser code.
- Keep the product to one page with voice input and voice output.
- Do not add or run tests unless the user asks.

---

### Task 1: Create the server and safe API configuration

**Files:** `server.js`, `package.json`, `.gitignore`, `.env.example`, `.env`

- [x] Create a Node server that serves `public/` and accepts recorded audio.
- [x] Transcribe audio, stream the text model, synthesize sentence chunks, and return SSE audio events.
- [x] Ignore `.env` and configure the supplied API key and base URL locally.

### Task 2: Build the single-page voice interface

**Files:** `public/index.html`, `public/styles.css`, `public/app.js`

- [x] Create a responsive Persian RTL voice screen with idle, recording, thinking, speaking, and error feedback.
- [x] Record and upload audio, parse SSE events, and schedule decoded audio chunks for continuous playback.
- [x] Allow the user to stop a recording or interrupt an answer.

### Task 3: Document local setup

**Files:** `README.md`

- [x] Document Node requirements, local setup, start command, microphone permissions, and model configuration.

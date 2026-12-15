const voiceObject = document.querySelector("#voice-object");
const voiceButton = document.querySelector("#voice-button");
const buttonCaption = document.querySelector("#button-caption");
const stageTitle = document.querySelector("#stage-title");
const stageHint = document.querySelector("#stage-hint");
const notice = document.querySelector("#notice");

const copy = {
  idle: {
    title: "دوست داری درباره‌ی چی حرف بزنیم؟",
    hint: "برای شروع، دکمه را بزن و صحبت کن",
    button: "شروع صحبت",
    label: "شروع ضبط صدا",
  },
  recording: {
    title: "دارم گوش می‌دم",
    hint: "وقتی حرفت تموم شد، دوباره دکمه را بزن",
    button: "پایان صحبت",
    label: "پایان ضبط صدا",
  },
  transcribing: {
    title: "دارم حرفت را می‌فهمم",
    hint: "یک لحظه، دارم گوش می‌دم",
    button: "لغو پاسخ",
    label: "لغو پردازش صدا",
  },
  thinking: {
    title: "دارم بهش فکر می‌کنم",
    hint: "پاسخ به‌زودی با صدا پخش می‌شه",
    button: "لغو پاسخ",
    label: "لغو پاسخ صوتی",
  },
  speaking: {
    title: "اینم از جواب من",
    hint: "برای قطع پاسخ، دکمه را بزن",
    button: "قطع پاسخ",
    label: "قطع پاسخ صوتی",
  },
};

let state = "idle";
let recorder = null;
let mediaStream = null;
let chunks = [];
let requestController = null;
let audioContext = null;
let audioNodes = new Set();
let playbackQueue = Promise.resolve();
let nextPlaybackTime = 0;
let noticeTimer = null;
let receivedAudioChunks = 0;
let playbackError = null;

function setState(nextState) {
  state = nextState;
  const words = copy[nextState] || copy.idle;
  voiceObject.dataset.state = nextState === "transcribing" ? "thinking" : nextState;
  stageTitle.textContent = words.title;
  stageHint.textContent = words.hint;
  buttonCaption.textContent = words.button;
  voiceButton.setAttribute("aria-label", words.label);
  voiceButton.setAttribute("aria-pressed", String(nextState === "recording"));
}

function showNotice(message) {
  window.clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.hidden = false;
  noticeTimer = window.setTimeout(() => { notice.hidden = true; }, 5000);
}

function stopMeter() {
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
}

async function startRecording() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    showNotice("ضبط صدا در این مرورگر در دسترس نیست. از نسخه‌ی جدید Chrome استفاده کن.");
    return;
  }

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (!audioContext) audioContext = new AudioContext();
    if (audioContext.state === "suspended") await audioContext.resume();

    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
      .find((type) => MediaRecorder.isTypeSupported(type));
    recorder = new MediaRecorder(mediaStream, mimeType ? { mimeType } : undefined);
    chunks = [];
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) chunks.push(event.data);
    });
    recorder.addEventListener("stop", () => {
      const audio = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      stopMeter();
      recorder = null;
      if (audio.size < 1000) {
        setState("idle");
        showNotice("صدای کافی ضبط نشد؛ یک بار دیگر امتحان کن.");
        return;
      }
      sendAudio(audio);
    }, { once: true });

    recorder.start();
    setState("recording");
    notice.hidden = true;
  } catch (error) {
    stopMeter();
    setState("idle");
    showNotice(error.name === "NotAllowedError"
      ? "برای گفتگو، دسترسی میکروفون را در مرورگرت فعال کن."
      : "میکروفون در دسترس نیست. اتصالش را بررسی کن و دوباره بزن.");
  }
}

function stopRecording() {
  if (recorder && recorder.state !== "inactive") {
    setState("transcribing");
    recorder.stop();
  }
}

function base64ToArrayBuffer(base64) {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

async function convertToWhisperWav(recordedAudio) {
  if (!audioContext) throw new Error("پردازشگر صدا آماده نیست.");

  const sourceBuffer = await audioContext.decodeAudioData(await recordedAudio.arrayBuffer());
  const sampleRate = 16000;
  const frameCount = Math.ceil(sourceBuffer.duration * sampleRate);
  const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineContext) throw new Error("تبدیل فایل صوتی در این مرورگر پشتیبانی نمی‌شود.");

  const offlineContext = new OfflineContext(1, frameCount, sampleRate);
  const source = offlineContext.createBufferSource();
  source.buffer = sourceBuffer;
  source.connect(offlineContext.destination);
  source.start(0);
  const monoBuffer = await offlineContext.startRendering();
  const samples = monoBuffer.getChannelData(0);
  const wav = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(wav);

  const writeString = (offset, value) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, samples.length * 2, true);

  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }

  return new Blob([wav], { type: "audio/wav" });
}

async function playAudioChunk(base64) {
  if (!audioContext || requestController?.signal.aborted) return;
  const decoded = await audioContext.decodeAudioData(base64ToArrayBuffer(base64));
  if (requestController?.signal.aborted) return;

  setState("speaking");
  const source = audioContext.createBufferSource();
  source.buffer = decoded;
  source.connect(audioContext.destination);
  source.addEventListener("ended", () => audioNodes.delete(source), { once: true });
  audioNodes.add(source);
  const startAt = Math.max(nextPlaybackTime, audioContext.currentTime + 0.035);
  source.start(startAt);
  nextPlaybackTime = startAt + decoded.duration;
}

function handleEvent(name, data) {
  if (name === "status") {
    if (data.stage === "transcribing") setState("transcribing");
    if (data.stage === "thinking") setState("thinking");
    if (data.stage === "speaking") setState("speaking");
  } else if (name === "audio") {
    receivedAudioChunks += 1;
    playbackQueue = playbackQueue.then(() => playAudioChunk(data.data)).catch(() => {
      playbackError = new Error("پخش پاسخ صوتی انجام نشد. تنظیمات صدای دستگاه را بررسی کن.");
    });
  } else if (name === "error") {
    throw new Error(data.message || "در پردازش صدا مشکلی پیش آمد.");
  }
}

function parseEventFrame(frame) {
  const lines = frame.replaceAll("\r", "").split("\n");
  const eventLine = lines.find((line) => line.startsWith("event:"));
  const data = lines.filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart()).join("\n");
  if (!eventLine || !data) return;
  handleEvent(eventLine.slice(6).trim(), JSON.parse(data));
}

async function readEventStream(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      parseEventFrame(frame);
      boundary = buffer.indexOf("\n\n");
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) parseEventFrame(buffer);
}

async function finishPlayback() {
  await playbackQueue;
  if (requestController?.signal.aborted || !audioContext) return;
  if (playbackError) throw playbackError;
  if (!receivedAudioChunks) throw new Error("پاسخ صوتی از سرویس نرسید. دوباره امتحان کن.");
  const delay = Math.max(0, nextPlaybackTime - audioContext.currentTime);
  if (delay > 0) await new Promise((resolve) => window.setTimeout(resolve, delay * 1000 + 80));
  if (requestController && !requestController.signal.aborted) setState("idle");
  requestController = null;
  nextPlaybackTime = 0;
}

async function sendAudio(audio) {
  requestController = new AbortController();
  playbackQueue = Promise.resolve();
  nextPlaybackTime = 0;
  receivedAudioChunks = 0;
  playbackError = null;
  const form = new FormData();
  setState("transcribing");

  try {
    const wavAudio = await convertToWhisperWav(audio);
    form.append("audio", wavAudio, "voice.wav");
    const response = await fetch("/api/voice", {
      method: "POST",
      body: form,
      signal: requestController.signal,
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "ارسال صدا انجام نشد.");
    }

    await readEventStream(response);
    await finishPlayback();
  } catch (error) {
    if (error.name !== "AbortError") showNotice(error.message || "ارتباط با سرویس برقرار نشد.");
    if (audioContext && audioContext.state === "running") {
      audioNodes.forEach((node) => { try { node.stop(); } catch {} });
      audioNodes.clear();
    }
    setState("idle");
    requestController = null;
    nextPlaybackTime = 0;
  }
}

function cancelResponse() {
  requestController?.abort();
  audioNodes.forEach((node) => { try { node.stop(); } catch {} });
  audioNodes.clear();
  requestController = null;
  nextPlaybackTime = 0;
  setState("idle");
}

voiceButton.addEventListener("click", () => {
  if (state === "recording") {
    stopRecording();
  } else if (["transcribing", "thinking", "speaking"].includes(state)) {
    cancelResponse();
  } else {
    startRecording();
  }
});

setState("idle");

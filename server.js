import "dotenv/config";
import express from "express";
import multer from "multer";
import OpenAI, { toFile } from "openai";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = Number(process.env.PORT || 3000);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 1 },
});

if (!process.env.GAPGPT_API_KEY) {
  console.error("GAPGPT_API_KEY is missing. Add it to .env before starting the server.");
  process.exit(1);
}

const ai = new OpenAI({
  apiKey: process.env.GAPGPT_API_KEY,
  baseURL: process.env.GAPGPT_BASE_URL || "https://api.gapgpt.ir/v1",
  maxRetries: 1,
});

app.use(express.static(path.join(__dirname, "public")));

function sendEvent(response, event, data) {
  if (!response.writableEnded) {
    response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}

function takeSpeechSegments(text, flush = false) {
  const segments = [];
  let remaining = text;

  while (remaining.trim()) {
    const sentence = remaining.match(/^([\s\S]*?[.!?؟۔…])(?:\s+|$)/u);
    if (sentence) {
      segments.push(sentence[1].trim());
      remaining = remaining.slice(sentence[0].length);
      continue;
    }

    if (remaining.length > 180) {
      const splitAt = remaining.lastIndexOf(" ", 180);
      if (splitAt > 60) {
        segments.push(remaining.slice(0, splitAt).trim());
        remaining = remaining.slice(splitAt + 1);
        continue;
      }
    }

    if (flush) {
      segments.push(remaining.trim());
      remaining = "";
    }
    break;
  }

  return { segments: segments.filter(Boolean), remainder: remaining };
}

app.post("/api/voice", upload.single("audio"), async (request, response) => {
  if (!request.file) {
    response.status(400).json({ error: "یک فایل صوتی برای پردازش دریافت نشد." });
    return;
  }

  response.status(200).set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  response.flushHeaders();

  let stage = "transcribing";
  try {
    sendEvent(response, "status", { stage: "transcribing" });
    const audioFile = await toFile(
      request.file.buffer,
      request.file.originalname || "voice.webm",
      { type: request.file.mimetype || "audio/webm" },
    );
    const transcription = await ai.audio.transcriptions.create({
      file: audioFile,
      model: "gapgpt/whisper-1",
    });
    const userText = transcription.text?.trim();

    if (!userText) {
      sendEvent(response, "error", { message: "صدایی برای تبدیل به متن پیدا نکردم. دوباره امتحان کن." });
      response.end();
      return;
    }

    stage = "thinking";
    sendEvent(response, "status", { stage });
    const completion = await ai.chat.completions.create({
      model: "gpt-5-nano",
      stream: true,
      reasoning_effort: "minimal",
      max_completion_tokens: 512,
      messages: [
        {
          role: "system",
          content: "تو دستیار صوتی فارسی‌زبان و خوش‌صحبتی هستی. کوتاه، روشن و طبیعی جواب بده. به همان زبانی پاسخ بده که کاربر صحبت کرده است. پاسخ را برای شنیدن بنویس؛ از فهرست، نشانه‌گذاری پیچیده و توضیح اضافه پرهیز کن. معمولاً پاسخ را در حداکثر سه جمله نگه دار.",
        },
        { role: "user", content: userText },
      ],
    });

    let answer = "";
    let pendingText = "";
    let finishReason = null;
    let speechQueue = Promise.resolve();

    const queueSpeech = (text) => {
      speechQueue = speechQueue.then(async () => {
        if (response.writableEnded) return;
        stage = "speaking";
        sendEvent(response, "status", { stage });
        const speech = await ai.audio.speech.create({
          model: "gpt-4o-mini-tts",
          voice: "alloy",
          input: text,
          instructions: "با صدایی گرم، طبیعی و شمرده، به زبان متن صحبت کن.",
          response_format: "mp3",
        });
        const bytes = Buffer.from(await speech.arrayBuffer());
        sendEvent(response, "audio", {
          mimeType: "audio/mpeg",
          data: bytes.toString("base64"),
        });
      });
    };

    for await (const part of completion) {
      const choice = part.choices?.[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const token = choice?.delta?.content;
      if (typeof token !== "string" || !token) continue;

      answer += token;
      pendingText += token;
      const extracted = takeSpeechSegments(pendingText);
      pendingText = extracted.remainder;
      for (const segment of extracted.segments) queueSpeech(segment);
    }

    if (!answer.trim()) {
      console.error("Voice completion returned no text", { finishReason });
      sendEvent(response, "error", {
        message: "پاسخی از مدل دریافت نشد. یک بار دیگر کوتاه‌تر بگو.",
      });
      response.end();
      return;
    }

    const finalSegments = takeSpeechSegments(pendingText, true);
    for (const segment of finalSegments.segments) queueSpeech(segment);
    await speechQueue;
    sendEvent(response, "done", { answer: answer.trim() });
    response.end();
  } catch (error) {
    console.error("Voice request failed:", error?.status || "", error?.message || "Unknown error");
    sendEvent(response, "error", {
      message: stage === "transcribing"
        ? "تبدیل صدا انجام نشد. دوباره ضبط کن و یک بار دیگر بفرست."
        : stage === "thinking"
          ? "دریافت پاسخ انجام نشد. چند لحظه‌ی دیگر دوباره امتحان کن."
          : "ساخت پاسخ صوتی انجام نشد. چند لحظه‌ی دیگر دوباره امتحان کن.",
    });
    response.end();
  }
});

app.use((error, request, response, next) => {
  if (error instanceof multer.MulterError) {
    const message = error.code === "LIMIT_FILE_SIZE"
      ? "صدای ضبط‌شده خیلی طولانی است. کوتاه‌تر صحبت کن."
      : "فایل صوتی قابل دریافت نبود.";
    response.status(413).json({ error: message });
    return;
  }
  next(error);
});

app.listen(port, "127.0.0.1", () => {
  console.log(`آوا آماده است: http://localhost:${port}`);
});

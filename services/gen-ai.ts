import { ApiError, GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { Content, GenerateContentConfig } from "@google/genai";
import type { ChatMessage } from "@/lib/types";

const ai = new GoogleGenAI({
  apiKey: process.env.GOOGLE_AI_API_KEY || "",
});

const flashLite = "gemini-3.5-flash-lite";
const modelSettings = {
  primary: ["GEMINI_PRIMARY_MODEL", flashLite],
  refine: ["GEMINI_REFINE_MODEL", flashLite],
  image: ["GEMINI_IMAGE_MODEL", flashLite],
  fallback: ["GEMINI_FALLBACK_MODEL", "gemini-3.6-flash"],
} as const;

type ModelRole = keyof typeof modelSettings;

function modelFor(role: ModelRole) {
  const [variable, defaultModel] = modelSettings[role];
  return (process.env[variable]?.trim() || defaultModel).replace(/^models\//, "");
}

async function generateWithModels<T>(
  role: Exclude<ModelRole, "fallback">,
  maxAttempts: number,
  generate: (model: string, config: GenerateContentConfig, fallback: boolean) => Promise<T>,
  canRetry = () => true,
): Promise<T> {
  const primary = modelFor(role);
  const fallback = modelFor("fallback");
  const models = primary === fallback ? [primary] : [primary, fallback];
  let lastError: Error | undefined;

  for (const model of models) {
    const isFallback = model !== primary;
    const attempts = isFallback ? 1 : maxAttempts;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const signal = AbortSignal.timeout(30_000);
      const config: GenerateContentConfig = {
        maxOutputTokens: role === "image" ? 4096 : 8192,
        responseMimeType: role === "image" ? "text/plain" : "application/json",
        thinkingConfig: { thinkingLevel: isFallback ? ThinkingLevel.MEDIUM : ThinkingLevel.MINIMAL },
        abortSignal: signal,
      };
      try {
        return await generate(model, config, isFallback);
      } catch (error) {
        const status = error instanceof ApiError ? error.status : undefined;
        lastError = Object.assign(new Error(
          status ? `Gemini request failed (HTTP ${status}).`
            : signal.aborted ? "Gemini request timed out." : "Gemini request failed.",
        ), { status });
        if (!canRetry()) throw lastError;
        if (status === 404) break;
        if (!signal.aborted && ![408, 429, 500, 502, 503, 504].includes(status ?? 0)) throw lastError;
        if (attempt < attempts) {
          const delay = status === 429 ? Math.min(1000 * 2 ** (attempt - 1), 8000) : 500;
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }
  }
  throw lastError ?? new Error("Gemini request failed.");
}

function mapToGoogleHistory(history: ChatMessage[]): Content[] {
  const previous = history.slice(0, -1);
  const firstUserIndex = previous.findIndex(({ role }) => role === "user");
  if (firstUserIndex === -1) return [];

  return previous.slice(firstUserIndex).map(({ role, parts }) => ({
    role: role === "assistant" ? "model" : role,
    parts: parts.map(({ text }) => ({ text })),
  }));
}

export async function generateTextFromImage(
  prompt: string,
  image: { mimeType: string; data: string },
): Promise<string> {
  return generateWithModels("image", 1, async (model, config) => {
    const result = await ai.models.generateContent({
      model,
      contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: image }] }],
      config,
    });
    return result.text || "";
  });
}

export async function generateContentWithRetry(
  prompt: string,
  history: ChatMessage[] = [],
  maxAttempts = 2,
  refine = false,
): Promise<string> {
  const googleHistory = mapToGoogleHistory(history);
  return generateWithModels(refine ? "refine" : "primary", maxAttempts, async (model, config) => {
    const result = googleHistory.length
      ? await ai.chats.create({ model, config, history: googleHistory }).sendMessage({ message: prompt })
      : await ai.models.generateContent({ model, contents: prompt, config });
    return result.text || "";
  });
}

export async function generateContentStreaming(
  prompt: string,
  onChunk: (chunk: string, accumulated: string) => void,
  onComplete?: (fullText: string) => void | Promise<void>,
  maxAttempts = 3,
): Promise<string> {
  let emitted = false;
  const text = await generateWithModels("primary", maxAttempts, async (model, config, fallback) => {
    if (fallback) {
      const result = await ai.models.generateContent({ model, contents: prompt, config });
      return result.text || "";
    }

    const stream = await ai.models.generateContentStream({
      model, contents: prompt, config: { ...config, responseMimeType: "text/plain" },
    });
    let accumulated = "";
    for await (const { text } of stream) {
      if (!text) continue;
      accumulated += text;
      emitted = true;
      onChunk(text, accumulated);
    }
    return accumulated;
  }, () => !emitted);

  await onComplete?.(text);
  return text;
}

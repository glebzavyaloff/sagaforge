const OLLAMA_URL = "http://127.0.0.1:11434/api/chat";
const OLLAMA_MODEL = "qwen3.5:9b";

const REQUEST_TIMEOUT_MS = 90_000;
const MAX_OUTPUT_TOKENS = 700;

export interface OllamaMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface OllamaResponse {
  message?: {
    role?: string;
    content?: string;
  };
  error?: string;
}

export async function generateNarration(
  messages: OllamaMessage[],
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const response = await fetch(OLLAMA_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages,
        stream: false,
        think: false,
        options: {
          temperature: 0.7,
          num_predict: MAX_OUTPUT_TOKENS,
        },
      }),
      signal: controller.signal,
      cache: "no-store",
    });

    const data = (await response.json()) as OllamaResponse;

    if (!response.ok) {
      throw new Error(
        data.error || `Ollama вернула HTTP ${response.status}`,
      );
    }

    const content = data.message?.content?.trim();

    if (!content) {
      throw new Error("Ollama вернула пустой ответ");
    }

    return content;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("Превышено время ожидания ответа Ollama");
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

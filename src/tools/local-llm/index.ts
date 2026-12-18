// 本機的語言模型（實驗）：讀者在自己的電腦上用 LM Studio、Ollama 或 llama.cpp 的 llama-server
// 執行語言模型，這三套都提供跟 OpenAI 相同格式的 API。裝置量測頁（src/ui/LocalLlmBench.tsx）
// 從 Worker（src/ui/local-llm.worker.ts）連過去改寫範例文字，量測速度，比對改寫有沒有動到事實。
//
// 只連這台電腦（127.0.0.1、localhost），連接埠只收 LOCAL_PORTS。文字不經過網路，也不能拿來
// 把文字送到別台伺服器。vite.config.ts 用同一份清單寫進伺服器送的 CSP（只有 Worker 連得到），
// 改這裡時 CSP 跟著改，隱私說明（privacy.local.5）也要一起看。

// LM Studio 的預設連接埠。Ollama（11434）與 llama-server（8080）要不要一起開放還沒決定
export const LOCAL_PORTS = [1234] as const;
export const LOCAL_HOSTS = ["127.0.0.1", "localhost"] as const;
export const DEFAULT_ENDPOINT = `http://127.0.0.1:${LOCAL_PORTS[0]}`;

// CSP 的來源清單，vite.config.ts 用
export const LOCAL_SOURCES = LOCAL_HOSTS.flatMap((host) => LOCAL_PORTS.map((port) => `http://${host}:${port}`));

export type EndpointError = "invalid" | "remote" | "port";

// 讀者輸入的端點：可以省略 http://，結尾的 /v1 與斜線拿掉。回傳 http://主機:連接埠
export function parseEndpoint(input: string): { base: string } | { error: EndpointError } {
  let text = input.trim();
  if (!text) return { error: "invalid" };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `http://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { error: "invalid" };
  }
  if (url.username || url.password || url.search || url.hash) return { error: "invalid" };
  if (!/^\/?(v1\/?)?$/.test(url.pathname)) return { error: "invalid" };
  if (url.protocol !== "http:" || !(LOCAL_HOSTS as readonly string[]).includes(url.hostname)) return { error: "remote" };
  if (!(LOCAL_PORTS as readonly number[]).includes(Number(url.port))) return { error: "port" };
  return { base: `http://${url.hostname}:${url.port}` };
}

// /v1/models 的回應：LM Studio 也會列出嵌入模型（text-embedding-*），不能拿來改寫，拿掉
export function chatModels(json: unknown): string[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  return data
    .map((m) => (m as { id?: unknown })?.id)
    .filter((id): id is string => typeof id === "string" && !!id && !/embed/i.test(id));
}

// 串流回應（server-sent events）逐段切開，回傳每個事件的 data。一個事件可能被切在兩次讀取之間
export class SseParser {
  private buffer = "";
  push(text: string): string[] {
    this.buffer += text.replace(/\r\n?/g, "\n");
    const events: string[] = [];
    let end: number;
    while ((end = this.buffer.indexOf("\n\n")) >= 0) {
      const block = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      const data = block
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""));
      if (data.length) events.push(data.join("\n"));
    }
    return events;
  }
}

export interface Delta {
  content: string;
  reasoning: string; // 會思考的模型另外送的思考過程（LM Studio 的 reasoning_content、Ollama 的 reasoning）
  completionTokens: number | null; // 最後一則帶著 usage 時才有
  done: boolean;
}

// chat/completions 串流的一個事件
export function parseDelta(data: string): Delta {
  if (data.trim() === "[DONE]") return { content: "", reasoning: "", completionTokens: null, done: true };
  const json = JSON.parse(data) as {
    choices?: { delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown } }[];
    usage?: { completion_tokens?: unknown } | null;
    error?: { message?: unknown } | string;
  };
  if (json.error) throw new Error(typeof json.error === "string" ? json.error : String(json.error.message ?? "error"));
  const delta = json.choices?.[0]?.delta ?? {};
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const tokens = json.usage?.completion_tokens;
  return {
    content: text(delta.content),
    reasoning: text(delta.reasoning_content) || text(delta.reasoning),
    completionTokens: typeof tokens === "number" ? tokens : null,
    done: false,
  };
}

// 每秒的詞元數：從第一個字出現算到最後。伺服器一次送完整段時（沒有真的串流），產生的時間量不到，
// 回傳 0，畫面上寫成「—」。時間的單位是秒
export function tokensPerSecond(tokens: number, firstToken: number, end: number): number {
  const generating = end - firstToken;
  return generating >= 0.05 && tokens > 1 ? tokens / generating : 0;
}

// 裝置量測的本機語言模型（src/ui/LocalLlmBench.tsx）的 Worker：連到這台電腦上的 LM Studio 這類
// 提供 OpenAI 相容 API 的程式，列出模型、改寫範例文字，回報第一個字出現的時間與每秒的詞元數。
//
// 連線放在 Worker：本機的端點只開在伺服器送的 CSP 標頭（vite.config.ts 的 LOCAL_SOURCES），
// 頁面的 meta 標籤沒有，頁面本身仍然只能連自己的網域。端點只收這台電腦（src/tools/local-llm/）。
// 提示跟瀏覽器裡的語言模型相同（src/tools/llm-bench/prompt.ts），結果可以互相對照。
import { cleanOutput, messages } from "../tools/llm-bench/prompt.ts";
import { SseParser, chatModels, parseDelta, parseEndpoint, tokensPerSecond } from "../tools/local-llm/index.ts";

export type LocalRequest = { type: "models"; endpoint: string } | { type: "run"; endpoint: string; model: string; texts: string[] };

export type LocalError = "invalid" | "remote" | "port" | "unreachable" | "http" | "empty" | "other";

export type LocalReply =
  | { type: "models"; base: string; ids: string[] }
  | { type: "progress"; index: number; chars: number }
  | {
      type: "text";
      index: number;
      firstToken: number;
      tokensPerSecond: number;
      total: number;
      tokens: number;
      usage: boolean; // 詞元數取自伺服器回報的 usage，否則是串流的則數
      reasoning: number; // 思考過程的字數
      output: string;
    }
  | { type: "done" }
  | { type: "error"; reason: LocalError; message: string };

const post = (reply: LocalReply) => self.postMessage(reply);

// 跟送出表單一樣不帶 cookie 與 Referer（src/feedback.ts）
const INIT: RequestInit = { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" };

class LocalFailure extends Error {
  constructor(
    readonly reason: LocalError,
    message: string,
  ) {
    super(message);
  }
}

async function request(url: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...INIT, ...init });
  } catch (e) {
    // 伺服器沒開、沒有打開 CORS、瀏覽器擋下本機網路的存取，都只會得到 TypeError，分不出來
    throw new LocalFailure("unreachable", e instanceof Error ? e.message : String(e));
  }
  if (!response.ok) {
    const body = (await response.text().catch(() => "")).slice(0, 300);
    let message = body;
    try {
      const json = JSON.parse(body) as { error?: { message?: string } | string };
      message = typeof json.error === "string" ? json.error : (json.error?.message ?? body);
    } catch {
      /* 不是 JSON 就照原文 */
    }
    throw new LocalFailure("http", `${response.status} ${message}`.trim());
  }
  return response;
}

function base(endpoint: string): string {
  const parsed = parseEndpoint(endpoint);
  if ("error" in parsed) throw new LocalFailure(parsed.error, endpoint);
  return parsed.base;
}

async function listModels(endpoint: string) {
  const root = base(endpoint);
  const json = (await (await request(`${root}/v1/models`)).json()) as unknown;
  post({ type: "models", base: root, ids: chatModels(json) });
}

// 支援的伺服器用不到的參數可能回 400，第一次失敗之後拿掉這幾個再送（這個 Worker 之後都不帶）
let extras = true;

async function rewrite(root: string, model: string, text: string, index: number) {
  const body = (withExtras: boolean) => ({
    model,
    messages: messages(text, model),
    stream: true,
    // 跟瀏覽器裡的量測一樣不抽樣（llm-bench.worker.ts 的 do_sample: false）。思考過程也算在
    // max_tokens 裡，給寬一點
    temperature: 0,
    max_tokens: 4096,
    ...(withExtras
      ? {
          // 最後一則回報詞元數
          stream_options: { include_usage: true },
          // 關掉思考：Qwen3.5 不理會提示裡的 /no_think，LM Studio 認得這個參數（2026-12-18 實測，
          // 思考的詞元從 300 個以上降到 0）。chat_template_kwargs 的 enable_thinking 沒有作用
          reasoning_effort: "none",
        }
      : {}),
  });
  const send = (withExtras: boolean) =>
    request(`${root}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body(withExtras)),
    });
  const start = performance.now();
  let response: Response;
  try {
    response = await send(extras);
  } catch (e) {
    if (!(extras && e instanceof LocalFailure && e.reason === "http" && e.message.startsWith("400"))) throw e;
    extras = false;
    response = await send(false);
  }
  if (!response.body) throw new LocalFailure("empty", "");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const parser = new SseParser();
  let first = 0;
  let output = "";
  let reasoning = "";
  let chunks = 0;
  let usage: number | null = null;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    for (const data of parser.push(value)) {
      let delta;
      try {
        delta = parseDelta(data);
      } catch (e) {
        throw new LocalFailure("http", e instanceof Error ? e.message : String(e));
      }
      if (delta.completionTokens !== null) usage = delta.completionTokens;
      if (!delta.content && !delta.reasoning) continue;
      if (!first) first = performance.now();
      chunks++;
      output += delta.content;
      reasoning += delta.reasoning;
      post({ type: "progress", index, chars: output.length + reasoning.length });
    }
  }
  const end = performance.now();
  if (!first) throw new LocalFailure("empty", "");
  const tokens = usage ?? chunks;
  post({
    type: "text",
    index,
    firstToken: (first - start) / 1000,
    tokensPerSecond: tokensPerSecond(tokens, (first - start) / 1000, (end - start) / 1000),
    total: (end - start) / 1000,
    tokens,
    usage: usage !== null,
    // 沒有分開送思考過程的模型，思考過程包在 <think> 裡，cleanOutput 拿掉
    reasoning: reasoning.length + (output.match(/<think>[\s\S]*?<\/think>/)?.[0].length ?? 0),
    output: cleanOutput(output),
  });
}

self.onmessage = async ({ data }: MessageEvent<LocalRequest>) => {
  try {
    if (data.type === "models") await listModels(data.endpoint);
    else {
      const root = base(data.endpoint);
      for (const [index, text] of data.texts.entries()) await rewrite(root, data.model, text, index);
      post({ type: "done" });
    }
  } catch (e) {
    if (e instanceof LocalFailure) post({ type: "error", reason: e.reason, message: e.message });
    else post({ type: "error", reason: "other", message: e instanceof Error ? e.message : String(e) });
  }
};

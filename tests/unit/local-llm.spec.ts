import { expect, test } from "@playwright/test";
import { browserHint, localBrowser } from "../../src/tools/local-llm/browser.ts";
import { DEFAULT_ENDPOINT, LOCAL_SOURCES, SseParser, chatModels, parseDelta, parseEndpoint, tokensPerSecond } from "../../src/tools/local-llm/index.ts";

test("本機端點：只收這台電腦與允許的連接埠", () => {
  expect(parseEndpoint(DEFAULT_ENDPOINT)).toEqual({ base: "http://127.0.0.1:1234" });
  expect(parseEndpoint("127.0.0.1:1234")).toEqual({ base: "http://127.0.0.1:1234" });
  expect(parseEndpoint(" http://localhost:1234/v1/ ")).toEqual({ base: "http://localhost:1234" });
  expect(parseEndpoint("http://LOCALHOST:1234")).toEqual({ base: "http://localhost:1234" });
  expect(parseEndpoint("")).toEqual({ error: "invalid" });
  expect(parseEndpoint("http://127.0.0.1:1234/v1/chat/completions")).toEqual({ error: "invalid" });
  expect(parseEndpoint("http://user:pw@127.0.0.1:1234")).toEqual({ error: "invalid" });
  expect(parseEndpoint("http://127.0.0.1:1234/?x=1")).toEqual({ error: "invalid" });
  // 別台電腦、區網、看起來像本機的網域與 https 一律不收
  expect(parseEndpoint("http://192.168.1.10:1234")).toEqual({ error: "remote" });
  expect(parseEndpoint("http://example.com:1234")).toEqual({ error: "remote" });
  expect(parseEndpoint("http://localhost.example.com:1234")).toEqual({ error: "remote" });
  expect(parseEndpoint("http://127.0.0.2:1234")).toEqual({ error: "remote" });
  expect(parseEndpoint("https://127.0.0.1:1234")).toEqual({ error: "remote" });
  expect(parseEndpoint("http://[::1]:1234")).toEqual({ error: "remote" });
  // CSP 只開了 LOCAL_PORTS
  expect(parseEndpoint("http://127.0.0.1:11434")).toEqual({ error: "port" });
  expect(parseEndpoint("http://127.0.0.1")).toEqual({ error: "port" });
  expect(LOCAL_SOURCES).toEqual(["http://127.0.0.1:1234", "http://localhost:1234"]);
});

test("本機端點：模型清單拿掉嵌入模型", () => {
  const json = { object: "list", data: [{ id: "qwen/qwen3.5-9b" }, { id: "text-embedding-nomic-embed-text-v1.5" }, { id: "" }, { foo: 1 }] };
  expect(chatModels(json)).toEqual(["qwen/qwen3.5-9b"]);
  expect(chatModels(null)).toEqual([]);
  expect(chatModels({ data: "x" })).toEqual([]);
});

test("本機端點：串流的事件被切在兩次讀取之間也接得起來", () => {
  const parser = new SseParser();
  expect(parser.push('data: {"choices":[{"delta":{"content":"你"}}]}\n\nda')).toEqual(['{"choices":[{"delta":{"content":"你"}}]}']);
  expect(parser.push('ta: {"choices":[{"delta":{"content":"好"}}]}\r\n\r\n: ping\n\ndata: [DONE]\n\n')).toEqual([
    '{"choices":[{"delta":{"content":"好"}}]}',
    "[DONE]",
  ]);
  expect(parser.push("data: x")).toEqual([]);
});

test("本機端點：讀出內容、思考過程與詞元數", () => {
  expect(parseDelta('{"choices":[{"delta":{"content":"改寫"}}]}')).toEqual({ content: "改寫", reasoning: "", completionTokens: null, done: false });
  expect(parseDelta('{"choices":[{"delta":{"reasoning_content":"想一下"}}]}').reasoning).toBe("想一下");
  expect(parseDelta('{"choices":[{"delta":{"reasoning":"想"}}]}').reasoning).toBe("想");
  expect(parseDelta('{"choices":[],"usage":{"completion_tokens":42}}').completionTokens).toBe(42);
  expect(parseDelta("[DONE]").done).toBe(true);
  expect(() => parseDelta('{"error":{"message":"No models loaded"}}')).toThrow("No models loaded");
});

test("本機端點：每秒的詞元數從第一個字算起，一次送完時量不到", () => {
  expect(tokensPerSecond(100, 0.5, 2.5)).toBe(50);
  expect(tokensPerSecond(100, 0.5, 0.51)).toBe(0);
  expect(tokensPerSecond(1, 0.5, 2.5)).toBe(0);
  expect(tokensPerSecond(0, 0.5, 2.5)).toBe(0);
});

test("本機的語言模型：依瀏覽器寫出擋下的方式", () => {
  const safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15";
  const ios = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1";
  const chrome = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
  const edge = `${chrome} Edg/143.0.0.0`;
  const firefox = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0";
  expect(localBrowser(safari, false)).toBe("safari");
  // iOS 上的 Chrome、Brave 都是 WebKit，跟 Safari 一樣擋下
  expect(localBrowser(ios, false)).toBe("safari");
  expect(localBrowser(ios, true)).toBe("safari");
  // Brave 的 UA 跟 Chrome 相同，靠 navigator.brave 分出來
  expect(localBrowser(chrome, true)).toBe("brave");
  expect(localBrowser(chrome, false)).toBe("chromium");
  expect(localBrowser(edge, false)).toBe("chromium");
  expect(localBrowser(firefox, false)).toBe("other");

  // Safari 只在 HTTPS 頁面上擋下
  expect(browserHint("safari", true)).toBe("safari");
  expect(browserHint("safari", false)).toBeNull();
  expect(browserHint("brave", false)).toBe("brave");
  expect(browserHint("chromium", true)).toBe("chromium");
  expect(browserHint("other", true)).toBe("other");
});

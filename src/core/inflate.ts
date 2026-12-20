// 有上限的解壓縮。zip、gzip 與 PNG 的壓縮文字欄位都用瀏覽器內建的 DecompressionStream，
// 原本整個解完才比對大小，宣告很小、實際很大的資料會在比對之前就把記憶體用完。
// 這裡一邊讀一邊累計，超過上限就中止，不再往下解。

export type InflateFormat = "deflate" | "deflate-raw" | "gzip";

// 解壓縮之後超過上限
export class InflateLimitError extends Error {
  constructor() {
    super("inflate limit");
    this.name = "InflateLimitError";
  }
}

// 資料本身解不開時丟出的是瀏覽器的錯誤（TypeError），超過上限丟 InflateLimitError
export async function inflate(data: Uint8Array, format: InflateFormat, limit: number): Promise<Uint8Array> {
  const reader = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new InflateLimitError();
    }
    chunks.push(value);
  }
  if (chunks.length === 1) return chunks[0]!;
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

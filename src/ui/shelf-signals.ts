import { useEffect, useState } from "preact/hooks";
import type { Version } from "../core/tray.ts";
import { SIGNATURE_MAX, looksLikeSignature } from "../tools/software-verify/signature.ts";
import { checkDocInWorker } from "./parse-client.ts";
import type { Signals } from "./shelf.ts";
import { TEXT_SAMPLE, looksLikeText } from "../core/text-sniff.ts";

// 檔案畫面的工具列表要用到、需要讀檔案結構才知道的訊號（src/ui/shelf.ts）。打開檔案時算一次，
// 依版本記住。只讀結構，不解碼影像也不載入模型：文件開啟前檢查的規則、PDF 的 %%EOF、簽章檔與純文字的開頭。
// 太大的檔案沒有訊號，工具列表照樣列出工具，只是不建議

const cache = new Map<number, Signals>();
const DOC_MAX = 64 * 1024 * 1024;

async function compute(version: Version, signal: AbortSignal): Promise<Signals> {
  const signals: Signals = {};
  const { format, blob } = version;
  if (format === "unknown") {
    // 大檔案也讀開頭，Tails 的映像檔超過 256 MB，仍然要列出下載的軟體驗證
    const head = new Uint8Array(await blob.slice(0, TEXT_SAMPLE).arrayBuffer());
    signals.text = looksLikeText(head);
    if (blob.size <= SIGNATURE_MAX) signals.signature = looksLikeSignature(head.subarray(0, 64));
    return signals;
  }
  if (version.large) return signals;
  const { CHECK_FORMATS, summarizeCheck } = await import("../tools/doc-check/index.ts");
  if (!CHECK_FORMATS.includes(format) || blob.size > DOC_MAX) return signals;
  // 在 Worker 裡讀，刻意做壞的檔案卡住時不影響頁面，時間到就標成沒有完整檢查
  const { check, revisions } = await checkDocInWorker({ blob, format }, signal);
  signals.docCheck = summarizeCheck(check);
  if (revisions !== undefined) signals.pdfRevisions = revisions;
  return signals;
}

export function useSignals(version: Version): Signals {
  const [signals, setSignals] = useState<Signals>(() => cache.get(version.id) ?? {});
  useEffect(() => {
    const known = cache.get(version.id);
    if (known) return setSignals(known);
    const control = new AbortController();
    setSignals({});
    void compute(version, control.signal)
      .catch(() => ({}))
      .then((s) => {
        // 換到別的檔案時結束還在讀的 Worker，不記下結果，之後打開再讀一次
        if (control.signal.aborted) return;
        cache.set(version.id, s);
        setSignals(s);
      });
    return () => control.abort();
  }, [version.id]);
  return signals;
}

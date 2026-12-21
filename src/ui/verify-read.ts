// 查證（src/ui/VerifyTool.tsx）讀檔案的部分：EXIF、XMP、PDF（pdf-lib，舊版本、數位簽章與 pkijs 的驗證）、
// Office、信件與 ProofMode 的證明檔（openpgp）。在 Worker 裡執行（src/ui/parse.worker.ts），
// 查證收到的檔案是別人給的，刻意做壞的檔案讓解析卡住時，時間到就結束那個 Worker，只有那個檔案顯示讀不出來。
// Worker 用不了時在頁面裡執行同一份。只用純資料，不碰畫面
import type { Format } from "../core/bytes.ts";
import type { Finding } from "../core/tool.ts";
import { type Evidence, examine } from "../tools/verify/examine.ts";

export interface VerifyRequest {
  blob: Blob;
  format: Format;
  findings?: Finding[]; // 加入暫存區時的檢查結果，examine 用在沒有自己讀的格式
  large?: boolean; // 太大、沒有整個讀進記憶體的檔案，只用 findings
  signatures?: boolean; // 驗證 PDF 的數位簽章（pkijs 這時才載入）。比對版本時只要中繼資料，不驗證
}

export async function verifyFile({ blob, format, findings = [], large = false, signatures = false }: VerifyRequest): Promise<Evidence> {
  const bytes = large ? new Uint8Array(0) : new Uint8Array(await blob.arrayBuffer());
  const evidence = await examine(bytes, format, findings);
  if (signatures && evidence.signatures.some((s) => s.contents)) {
    const { checkPdfSignatures } = await import("./pdf-signature-check.ts");
    await checkPdfSignatures(bytes, evidence.signatures, evidence.dss);
  }
  return evidence;
}

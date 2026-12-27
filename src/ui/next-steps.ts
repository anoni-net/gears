import { isPhoto } from "../core/bytes.ts";
import { CONTENT_FINDINGS } from "../core/tool.ts";
import type { TrayFile } from "../core/tray.ts";
import { stripMetadata } from "../tools/index.ts";

// 處理完一步之後的「接下來」（檔案畫面的右欄最上面，src/ui/FileView.tsx）。
// 讀者常以為按完一個按鈕就安全了：清除中繼資料之後，照片裡的人臉、截圖上的電話還在；加密之後，
// 密語要用另一個管道告訴對方。這裡依剛才做的那一步，列出它沒有處理到、最要緊的一到三件事，
// 有對應的工具時附上按鈕。工具列表（shelf.ts）回答「這個檔案能用哪些工具」，這裡回答「剛才那一步沒做到什麼」。
// 只用已經算好的資料，不讀檔案，有單元測試

export interface NextAction {
  tool: string;
  kind: "file" | "editor" | "create";
}

// 每一步的說明是 next.<key>，按鈕是 next.button.<key>（兩個以上時是 next.button.<key>.<工具>）。
// 按鈕的名稱跟工具列的「打開遮蔽」這類不同，同一個畫面上兩顆同名的按鈕，讀螢幕軟體分不出來
const editor = (tool: string): NextAction => ({ tool, kind: "editor" });
export const NEXT_ACTIONS = {
  screen: [editor("redact")],
  "redact-review": [],
  strip: [{ tool: "strip-metadata", kind: "file" }],
  content: [],
  encrypt: [editor("encrypt")],
  "encrypt-passphrase": [],
  "encrypt-key": [],
  send: [
    { tool: "nearby", kind: "create" },
    { tool: "remote", kind: "create" },
    { tool: "drop-off", kind: "create" },
  ],
  "decrypt-check": [editor("doc-check")],
  "decrypt-save": [],
  "safe-pdf": [],
} satisfies Record<string, NextAction[]>;
export type NextKey = keyof typeof NEXT_ACTIONS;

export interface NextStep {
  key: NextKey; // next.<key> 的字串
  actions: NextAction[];
}

// 交出去之前會產生新版本的工具。做完之後要提醒的事相近
const HANDOVER = new Set(["strip-metadata", "redact", "blend", "heic-to-jpeg", "print-dots", "pdf-pages"]);
const MAX_STEPS = 3;

// available：這個工具能不能處理目前的版本（格式、大小），由畫面依工具的 accepts 判斷
export function nextSteps(file: TrayFile, available: (tool: string) => boolean): NextStep[] {
  const current = file.versions.at(-1)!;
  const last = current.tool;
  // 只有原檔，或是其他工具放進暫存區的檔案（QR code、收到的檔案），還沒有「剛才那一步」
  if (!last || file.versions.length < 2) return [];
  const applied = (id: string) => file.versions.some((v) => v.tool === id);
  const found = new Set(current.findings.map((f) => f.code));
  const steps: NextStep[] = [];
  const add = (key: NextKey) => steps.push({ key, actions: NEXT_ACTIONS[key] });

  if (last === "encrypt") {
    const passphrase = current.report?.notes?.some((n) => n.code === "age-passphrase") ?? false;
    add(passphrase ? "encrypt-passphrase" : "encrypt-key");
    add("send");
  } else if (last === "decrypt") {
    if (available("doc-check")) add("decrypt-check");
    add("decrypt-save");
  } else if (last === "doc-check") {
    add("safe-pdf");
  } else if (HANDOVER.has(last) && file.intent !== "check") {
    // 畫面上的內容：清除中繼資料、縮小、轉檔都不會改變照片與截圖上看得到的東西
    if (isPhoto(current.format) && last !== "redact" && !applied("redact") && available("redact")) add("screen");
    // 自動尋找會漏，套用之後的圖要再看一次
    if (last === "redact") add("redact-review");
    // 這一步之後還有中繼資料（PDF 頁面選取會把頁面的 XMP 帶過去）
    // 遮蔽時讀者勾選保留拍攝資訊的，是自己要留下的，不提醒
    const kept = current.report?.kept.some((r) => r.code === "exif-kept") ?? false;
    const stripLeft = !kept && stripMetadata.accepts(current.format) && stripMetadata.resolves.some((code) => found.has(code));
    if (last !== "strip-metadata" && stripLeft && !current.large) add("strip");
    // 文件的內文、註解與修訂是讀者寫的內容，清除中繼資料保留下來
    if (CONTENT_FINDINGS.some((code) => found.has(code))) add("content");
    if (!applied("encrypt") && available("encrypt")) add("encrypt");
  }
  return steps.slice(0, MAX_STEPS);
}

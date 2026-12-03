// 練習頁（src/ui/PracticePage.tsx，#259）的三項練習。tool 是「打開…」要換到的工具，
// sample 是「改用範例…」放進暫存區的範例檔（src/ui/samples.ts），steps 是步驟的數量。
//
// 新增一項：在 TASKS 加一筆，三個語系加上 practice.<id>.title、meta、why、step.<n>、note、sample
// （tests/unit/i18n.spec.ts 會檢查）。步驟照畫面上的按鈕名稱寫，改了按鈕的字串時一起改，
// tests/e2e/practice.spec.ts 確認步驟裡引用的按鈕在工具畫面上找得到
export const TASKS = [
  { id: "photo", tool: "strip-metadata", sample: "photo", steps: 5 },
  { id: "screenshot", tool: "redact", sample: "screenshot", steps: 5 },
  { id: "handover", tool: "encrypt", sample: "photo", steps: 5 },
] as const;

export type PracticeTask = (typeof TASKS)[number];

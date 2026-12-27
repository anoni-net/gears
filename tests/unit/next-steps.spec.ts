import { expect, test } from "@playwright/test";
import type { Format } from "../../src/core/bytes.ts";
import type { Finding, Report } from "../../src/core/tool.ts";
import type { Intent, TrayFile } from "../../src/core/tray.ts";
import { editorTools } from "../../src/tools/index.ts";
import { NEXT_ACTIONS, nextSteps } from "../../src/ui/next-steps.ts";
import { zhTW } from "../../src/i18n/zh-TW.ts";
import { toolIds } from "../../src/tools/index.ts";

// 處理完一步之後的「接下來」：依剛才那一步，列出它沒處理到的事

let id = 1;
interface Step {
  tool: string;
  format?: Format;
  findings?: Finding["code"][];
  report?: Report;
}
function file(format: Format, steps: Step[], intent?: Intent): TrayFile {
  const blob = new Blob(["x"]);
  const versions = [{ id: id++, tool: null, blob, format, findings: [], large: false }, ...steps.map((s) => ({ id: id++, tool: s.tool as never, blob, format: s.format ?? format, findings: (s.findings ?? []).map((code) => ({ code })), large: false, report: s.report }))];
  return { id: id++, name: "x", addedAt: 0, versions, ...(intent ? { intent } : {}) };
}

// 跟畫面相同：編輯畫面的工具能不能處理目前的版本
const accepts = (f: TrayFile) => (tool: string) => editorTools.some((t) => t.id === tool && t.accepts(f.versions.at(-1)!.format));
const keys = (f: TrayFile) => nextSteps(f, accepts(f)).map((s) => `${s.key}${s.actions.length ? `:${s.actions.map((a) => a.tool).join("+")}` : ""}`);

test("只有原檔時沒有下一步", () => {
  expect(keys(file("jpeg", []))).toEqual([]);
});

test("照片清除中繼資料之後：提醒畫面上的人臉與電話還在，可以遮蔽，再提醒可以加密", () => {
  expect(keys(file("jpeg", [{ tool: "strip-metadata" }]))).toEqual(["screen:redact", "encrypt:encrypt"]);
  // 縮成常見尺寸、HEIC 轉 JPEG 也一樣，畫面沒有改變
  expect(keys(file("jpeg", [{ tool: "blend" }]))).toEqual(["screen:redact", "encrypt:encrypt"]);
  expect(keys(file("heic", [{ tool: "heic-to-jpeg", format: "jpeg" }]))).toEqual(["screen:redact", "encrypt:encrypt"]);
});

test("遮蔽之後：提醒自動尋找會漏、整張圖再看一次，不再建議遮蔽", () => {
  expect(keys(file("png", [{ tool: "redact" }]))).toEqual(["redact-review", "encrypt:encrypt"]);
  // 遮蔽之後又清除中繼資料：已經遮蔽過，不再提醒畫面
  expect(keys(file("jpeg", [{ tool: "redact" }, { tool: "strip-metadata" }]))).toEqual(["encrypt:encrypt"]);
  // 遮蔽時勾選保留拍攝資訊：中繼資料是讀者自己要留下的，不提醒清除
  const kept: Report = { removed: [], kept: [{ code: "exif-kept" }] };
  expect(keys(file("jpeg", [{ tool: "redact", findings: ["location", "datetime"], report: kept }]))).toEqual(["redact-review", "encrypt:encrypt"]);
  expect(keys(file("jpeg", [{ tool: "redact", findings: ["location", "datetime"] }]))).toEqual(["redact-review", "strip:strip-metadata", "encrypt:encrypt"]);
});

test("文件清除中繼資料之後：內文的個資與註解還在，要回到原本的軟體處理", () => {
  expect(keys(file("docx", [{ tool: "strip-metadata", findings: ["body-pii", "doc-comments"] }]))).toEqual(["content", "encrypt:encrypt"]);
  // 沒有內文的資訊時只提醒加密
  expect(keys(file("docx", [{ tool: "strip-metadata" }]))).toEqual(["encrypt:encrypt"]);
});

test("PDF 頁面選取之後還帶著中繼資料：可以再清除一次", () => {
  expect(keys(file("pdf", [{ tool: "pdf-pages", findings: ["owner", "datetime"] }]))).toEqual(["strip:strip-metadata", "encrypt:encrypt"]);
});

test("已經加密過的不再建議加密", () => {
  expect(keys(file("jpeg", [{ tool: "encrypt", format: "age" }, { tool: "decrypt", format: "jpeg" }, { tool: "strip-metadata" }]))).toEqual(["screen:redact"]);
});

test("加密之後：用密語時提醒用另一個管道告訴對方，用公鑰時提醒確認公鑰，接著是交給對方的方式", () => {
  const passphrase: Report = { removed: [], kept: [], notes: [{ code: "age-passphrase" }] };
  expect(keys(file("jpeg", [{ tool: "encrypt", format: "age", report: passphrase }]))).toEqual(["encrypt-passphrase", "send:nearby+remote+drop-off"]);
  expect(keys(file("jpeg", [{ tool: "encrypt", format: "age", report: { removed: [], kept: [] } }]))).toEqual(["encrypt-key", "send:nearby+remote+drop-off"]);
});

test("解密之後：文件可以先做開啟前檢查，提醒關掉分頁就清空", () => {
  expect(keys(file("age", [{ tool: "decrypt", format: "docx" }]))).toEqual(["decrypt-check:doc-check", "decrypt-save"]);
  expect(keys(file("age", [{ tool: "decrypt", format: "jpeg" }]))).toEqual(["decrypt-save"]);
});

test("轉成安全的 PDF 之後：說明原檔仍然有風險", () => {
  expect(keys(file("pdf", [{ tool: "doc-check" }], "check"))).toEqual(["safe-pdf"]);
});

test("檢查收到的檔案時，不提醒遮蔽與加密", () => {
  expect(keys(file("jpeg", [{ tool: "strip-metadata" }], "check"))).toEqual([]);
});

test("最多三個，畫面上的內容排在最前面", () => {
  const steps = nextSteps(file("png", [{ tool: "blend", findings: ["owner", "body-pii"] }]), () => true);
  expect(steps.map((s) => s.key)).toEqual(["screen", "strip", "content"]);
});

test("每一步都有說明，有按鈕的每一顆都有名稱，按鈕打開的工具都存在", () => {
  const keys = new Set(Object.keys(zhTW));
  for (const [key, actions] of Object.entries(NEXT_ACTIONS)) {
    expect(keys.has(`next.${key}`), key).toBe(true);
    for (const action of actions) {
      expect(toolIds, action.tool).toContain(action.tool);
      const name = actions.length > 1 ? `next.button.${key}.${action.tool}` : `next.button.${key}`;
      expect(keys.has(name), name).toBe(true);
    }
  }
});

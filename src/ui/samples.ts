import { t } from "../i18n/index.ts";

// 範例頁的檔案（src/ui/SamplesPage.tsx）。按下按鈕時才產生，產生的程式與 pdf-lib 用到時才載入。
// 照片用 canvas 畫一張圖再插進 EXIF，手機「關於本機」的截圖也用 canvas 畫，其他由 src/tools/samples/files.ts 直接寫出位元組。

export const FILE_SAMPLES = [
  { id: "photo", tool: "strip-metadata", name: "IMG_2048.JPG", type: "image/jpeg" },
  { id: "screenshot", tool: "redact", name: "about-phone.png", type: "image/png" },
  { id: "docx", tool: "doc-check", name: "讀書會通知.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  { id: "eml", tool: "email-check", name: "帳戶異常通知.eml", type: "message/rfc822" },
  { id: "pdf", tool: "verify", name: "報價單-2026-118.pdf", type: "application/pdf" },
] as const;

export type FileSample = (typeof FILE_SAMPLES)[number];

// 一張看得出是範例的風景：天空、山、一棟高樓與文字。Tor Browser 沒有允許讀取 canvas 時
// toBlob 給的是雜訊，照樣是一張帶 EXIF 的 JPEG，清除中繼資料一樣能示範
async function photoJpeg(): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 900;
  const ctx = canvas.getContext("2d")!;
  const sky = ctx.createLinearGradient(0, 0, 0, 900);
  sky.addColorStop(0, "#7cc4e8");
  sky.addColorStop(1, "#e4f3fa");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1200, 900);
  ctx.fillStyle = "#5d8a6a";
  ctx.beginPath();
  ctx.moveTo(0, 700);
  ctx.quadraticCurveTo(300, 520, 620, 680);
  ctx.quadraticCurveTo(900, 560, 1200, 660);
  ctx.lineTo(1200, 900);
  ctx.lineTo(0, 900);
  ctx.fill();
  ctx.fillStyle = "#35505e";
  for (let i = 0; i < 8; i++) ctx.fillRect(560 + i * 4, 180 + i * 60, 80 - i * 8, 62);
  ctx.fillRect(596, 120, 8, 60);
  ctx.fillStyle = "#00202d";
  ctx.font = "bold 44px sans-serif";
  ctx.fillText("anoni.net Gears", 60, 110);
  ctx.font = "32px sans-serif";
  ctx.fillText("SAMPLE PHOTO", 60, 160);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/jpeg", 0.85));
  return new Uint8Array(await blob.arrayBuffer());
}

// 手機設定裡「關於本機」的截圖：名稱、型號、序號、電話號碼與 IMEI 都是虛構的，練習頁（#259）的第二項與遮蔽用。
// 標籤與名稱跟著介面的語系，數字與序號各語系相同。PNG 不帶中繼資料，Tor Browser 沒有允許讀取 canvas 時是雜訊
async function aboutPhonePng(): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = 750;
  canvas.height = 1334;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f2f2f7";
  ctx.fillRect(0, 0, 750, 1334);
  ctx.fillStyle = "#000000";
  ctx.font = "600 30px sans-serif";
  ctx.fillText("9:41", 60, 56);
  ctx.textAlign = "center";
  ctx.font = "600 34px sans-serif";
  ctx.fillText(t("samples.screenshot.screen.title"), 375, 150);
  ctx.textAlign = "left";
  const rows: [string, string][] = [
    [t("samples.screenshot.screen.name"), t("samples.screenshot.screen.nameValue")],
    [t("samples.screenshot.screen.model"), "Phone 15"],
    [t("samples.screenshot.screen.serial"), "F4KQ7XJ2LM"],
    [t("samples.screenshot.screen.phone"), "0912-345-678"],
    ["IMEI", "35 209900 176148 1"],
  ];
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.roundRect(32, 220, 686, rows.length * 96, 24);
  ctx.fill();
  rows.forEach(([label, value], i) => {
    const y = 220 + i * 96;
    if (i > 0) {
      ctx.fillStyle = "#d1d1d6";
      ctx.fillRect(64, y, 654, 2);
    }
    ctx.font = "32px sans-serif";
    ctx.fillStyle = "#000000";
    ctx.fillText(label, 64, y + 60);
    ctx.fillStyle = "#6e6e73";
    ctx.textAlign = "right";
    ctx.fillText(value, 686, y + 60);
    ctx.textAlign = "left";
  });
  ctx.fillStyle = "#8e8e93";
  ctx.font = "28px sans-serif";
  ctx.fillText("anoni.net Gears · SAMPLE SCREENSHOT", 64, 220 + rows.length * 96 + 70);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

export async function makeSampleFile(sample: FileSample): Promise<File> {
  if (sample.id === "screenshot") return new File([(await aboutPhonePng()) as Uint8Array<ArrayBuffer>], sample.name, { type: sample.type });
  const files = await import("../tools/samples/files.ts");
  const data =
    sample.id === "photo"
      ? files.withPhoneExif(await photoJpeg())
      : sample.id === "docx"
        ? await files.trackedDocx()
        : sample.id === "eml"
          ? files.phishingEmail()
          : await files.revisedPdf();
  return new File([data as Uint8Array<ArrayBuffer>], sample.name, { type: sample.type });
}

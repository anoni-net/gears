import { expect, test } from "@playwright/test";
import { safeName } from "../../src/core/filename.ts";
import { createTray } from "../../src/core/tray.ts";
import { parseEmail } from "../../src/tools/email/parse.ts";
import { parseMessage } from "../../src/tools/nearby/protocol.ts";

// U+202E 讓後面的字倒過來顯示，「report‮fdp.exe」在畫面上看起來像 reportexe.pdf
const RLO = "\u202e";

test("檔名拿掉改變文字方向、看不見與控制用的字元", () => {
  expect(safeName(`report${RLO}fdp.exe`)).toBe("reportfdp.exe");
  expect(safeName("a\u200bb\u2066c\u2069\ufeff.txt")).toBe("abc.txt");
  expect(safeName("line\u0085break\u007f.pdf")).toBe("linebreak.pdf");
  expect(safeName("照片 2026.jpg")).toBe("照片 2026.jpg");
  expect(safeName(RLO)).toBe("file");
  expect(safeName("", "message.eml")).toBe("message.eml");
});

test("面對面與遠端傳送：對方送來的檔名拿掉隱藏的字元", () => {
  const meta = { name: `invoice${RLO}fdp.exe`, size: 1, type: "text/html", sha256: "0".repeat(64) };
  const parsed = parseMessage(JSON.stringify({ t: "files", files: [meta] }));
  expect(parsed).toMatchObject({ t: "files", files: [{ name: "invoicefdp.exe" }] });
});

test("信件的附件檔名拿掉隱藏的字元", () => {
  const eml = [
    "From: a@example.com",
    "To: b@example.com",
    "Subject: test",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="b"',
    "",
    "--b",
    "Content-Type: text/plain",
    "",
    "hello",
    "--b",
    "Content-Type: application/octet-stream",
    `Content-Disposition: attachment; filename*=UTF-8''report%E2%80%AEfdp.exe`,
    "Content-Transfer-Encoding: base64",
    "",
    "AAAA",
    "--b--",
    "",
  ].join("\r\n");
  expect(parseEmail(eml).attachments.map((a) => a.name)).toEqual(["reportfdp.exe"]);
});

test("暫存區：原檔的類型照判斷出來的格式，不用檔案宣告的類型", async () => {
  const tray = createTray([]);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
  await tray.add([new File([jpeg], `photo${RLO}gpj.html`, { type: "text/html" })]);
  const [file] = tray.get().files;
  expect(file!.name).toBe("photogpj.html");
  expect(file!.versions[0]!.format).toBe("jpeg");
  expect(file!.versions[0]!.blob.type).toBe("image/jpeg");
  // 判斷不出格式的一律是 application/octet-stream
  await tray.add([new File(["text <script></script>"], "page.txt", { type: "text/html" })]);
  expect(tray.get().files[1]!.versions[0]!.blob.type).toBe("application/octet-stream");
});

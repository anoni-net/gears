import { expect, test } from "@playwright/test";
import type { Format } from "../../src/core/bytes.ts";
import type { TrayFile } from "../../src/core/tray.ts";
import { outputName } from "../../src/ui/output-name.ts";

let id = 1;
function file(name: string, ...formats: [string | null, Format][]): TrayFile {
  const blob = new Blob(["x"]);
  const versions = formats.map(([tool, format]) => ({ id: id++, tool: tool as never, blob, format, findings: [], large: false }));
  return { id: id++, name, addedAt: 0, versions };
}

test("加密檔留著原本的副檔名，解密之後才認得出是什麼檔案", () => {
  expect(outputName(file("名單.csv", [null, "unknown"], ["encrypt", "age"]), 0)).toBe("gears-1.csv.age");
  expect(outputName(file("report.pdf", [null, "pdf"], ["encrypt", "age"]), 1)).toBe("gears-2.pdf.age");
  expect(outputName(file("IMG_0001.JPEG", [null, "jpeg"], ["encrypt", "age"]), 0)).toBe("gears-1.jpg.age");
});

test("解密時拿掉 .age，用裡面的副檔名", () => {
  expect(outputName(file("gears-1.csv.age", [null, "age"], ["decrypt", "unknown"]), 0)).toBe("gears-1.csv");
  expect(outputName(file("名單.csv", [null, "unknown"], ["encrypt", "age"], ["decrypt", "unknown"]), 0)).toBe("gears-1.csv");
  // 舊版只寫 .age，看不出原本的格式
  expect(outputName(file("gears-1.age", [null, "age"], ["decrypt", "unknown"]), 0)).toBe("gears-1.bin");
});

test("加入時就是加密檔，名稱裡有原本的副檔名才留著", () => {
  expect(outputName(file("gears-3.txt.age", [null, "age"]), 0)).toBe("gears-1.txt.age");
  expect(outputName(file("secret.age", [null, "age"]), 0)).toBe("gears-1.age");
});

test("判斷不出格式時，會被系統直接執行的副檔名不沿用", () => {
  expect(outputName(file("invoice.hta", [null, "unknown"]), 0)).toBe("gears-1.bin");
  expect(outputName(file("page.HTML", [null, "unknown"]), 0)).toBe("gears-1.bin");
  expect(outputName(file("link.lnk", [null, "unknown"]), 0)).toBe("gears-1.bin");
  expect(outputName(file("名單.csv", [null, "unknown"]), 0)).toBe("gears-1.csv");
  // 壓縮檔沿用原本的副檔名，jar、cbz 照樣留著，會執行的換成 zip
  expect(outputName(file("tool.jar", [null, "zip"]), 0)).toBe("gears-1.jar");
  expect(outputName(file("evil.exe", [null, "zip"]), 0)).toBe("gears-1.zip");
  // 加密檔裡面的副檔名也一樣
  expect(outputName(file("x.hta.age", [null, "age"]), 0)).toBe("gears-1.bin.age");
});

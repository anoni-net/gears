import { LARGE_FILE } from "../../core/tool.ts";
import { type NewEntry, writeZip } from "../../core/zip.ts";

// 寄放之前把選好的檔案整理成一個。純邏輯，有單元測試。

// 合計的上限。超過 LARGE_FILE 的檔案暫存區不整個讀進記憶體，也不提供解密，寄放更大的加密檔，對方在 Gears
// 打不開。留 1 MB 給壓縮檔的目錄與 age 的檔頭、驗證碼，加密之後仍然不超過 LARGE_FILE
export const MAX_TOTAL = LARGE_FILE - 1024 * 1024;

export interface Outgoing {
  name: string;
  blob: Blob;
}

// 保留原本的檔名時可能重複，壓縮檔裡同名的檔案解壓縮時會互相蓋掉，後面的加上編號
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const dot = name.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let unique = name;
    for (let n = 2; used.has(unique.toLowerCase()); n++) unique = `${stem}-${n}${ext}`;
    used.add(unique.toLowerCase());
    return unique;
  });
}

// 一個檔案直接交出去，兩個以上包成一個 zip，對方只要下載、解密一次，伺服器與連結也只有一份。
// 照片與文件本身多半已經壓縮過，直接存放
export async function pack(files: Outgoing[]): Promise<Outgoing> {
  if (files.length === 1) return files[0]!;
  const names = uniqueNames(files.map((f) => f.name));
  const entries: NewEntry[] = [];
  for (const [i, file] of files.entries()) entries.push({ name: names[i]!, data: new Uint8Array(await file.blob.arrayBuffer()), compress: false });
  return { name: "gears.zip", blob: new Blob([(await writeZip(entries)) as Uint8Array<ArrayBuffer>], { type: "application/zip" }) };
}

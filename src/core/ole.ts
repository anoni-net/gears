// OLE2 複合文件：舊版 Office（.doc、.xls、.ppt）用的容器，.msi、.msg 也是同一種。設了開啟密碼的
// docx、xlsx、pptx 也會包成這種格式。只看裡面有哪些串流，不解析內容

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

export const isOle2 = (data: Uint8Array) => SIGNATURE.every((b, i) => data[i] === b);

// 目錄裡每一項 128 個位元組，名稱是 UTF-16、從項目的開頭寫起，第 64 個位元組是名稱的長度（含結尾的 0）。
// 目錄放在哪個磁區不必追蹤，從檔案開頭每 128 個位元組看一次就會經過每一項
function hasStream(data: Uint8Array, names: readonly string[]): boolean {
  for (let at = 512; at + 128 <= data.length; at += 128) {
    if (data[at + 65] !== 0 || !data[at]) continue;
    for (const name of names) {
      if (data[at + 64] !== (name.length + 1) * 2) continue;
      let same = true;
      for (let i = 0; same && i < name.length; i++) same = data[at + i * 2] === name.charCodeAt(i) && data[at + i * 2 + 1] === 0;
      if (same) return true;
    }
  }
  return false;
}

// 舊版的 Word、Excel、PowerPoint，與設了開啟密碼的 Office 文件
export const isOleOffice = (data: Uint8Array) => isOle2(data) && hasStream(data, ["WordDocument", "Workbook", "Book", "PowerPoint Document", "EncryptedPackage"]);

export const hasVba = (data: Uint8Array) => isOle2(data) && hasStream(data, ["_VBA_PROJECT", "_VBA_PROJECT_CUR"]);

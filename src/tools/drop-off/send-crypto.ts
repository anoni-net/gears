/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Send 上傳檔案用的加密，改寫自 anoni-net/send f64df62d 的 app/ece.js 與 app/keychain.js（MPL-2.0），
// 這個檔案因此維持 MPL-2.0，工作台其他的程式是 MIT。只搬上傳用得到的部分，原本用的 Buffer 換成 Uint8Array，
// 不必多帶 buffer 與 base64-js 兩個套件。輸出要跟 Send 逐位元組相同，tests/unit/drop-off.spec.ts 用 RFC 8188 的
// 範例與 Send 原始碼產生的對照值比對，tests/send/ 用真的 Send 下載一次。
//
// 檔案的格式是 RFC 8188（aes128gcm）：檔頭 21 個位元組（salt、區塊大小、金鑰代號的長度 0），接著是一個一個
// 區塊。每個區塊的明文最後加一個位元組，2 是最後一塊，1 是後面還有。

export const RECORD_SIZE = 64 * 1024;
const TAG = 16;
const SECRET_BYTES = 16;
// 一個區塊能放的內容：扣掉驗證碼與結尾的一個位元組
const perRecord = (recordSize: number) => recordSize - TAG - 1;

const encoder = new TextEncoder();

export const newSecret = () => crypto.getRandomValues(new Uint8Array(SECRET_BYTES));

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

const hkdf = (salt: Uint8Array<ArrayBuffer>, info: string) => ({ name: "HKDF", hash: "SHA-256", salt, info: encoder.encode(info) });
const inputKey = (secret: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey", "deriveBits"]);
const aesKey = async (secret: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>, info: string) =>
  crypto.subtle.deriveKey(hkdf(salt, info), await inputKey(secret), { name: "AES-GCM", length: 128 }, false, ["encrypt"]);

// 加密之後的大小，進度與大小上限用
export const sealedSize = (size: number, recordSize = RECORD_SIZE) => 21 + size + (TAG + 1) * Math.ceil(size / perRecord(recordSize));

// 逐塊加密，第一個交出來的是檔頭。salt 與 recordSize 只有測試會指定
export async function* sealFile(
  secret: Uint8Array<ArrayBuffer>,
  file: Blob,
  salt: Uint8Array<ArrayBuffer> = crypto.getRandomValues(new Uint8Array(16)),
  recordSize = RECORD_SIZE,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const key = await aesKey(secret, salt, "Content-Encoding: aes128gcm\0");
  const nonceBase = new Uint8Array(await crypto.subtle.deriveBits(hkdf(salt, "Content-Encoding: nonce\0"), await inputKey(secret), 128)).slice(0, 12);

  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, recordSize);
  yield header;

  const step = perRecord(recordSize);
  for (let seq = 0, at = 0; at < file.size; seq++, at += step) {
    // 序號只有 32 位元，超過就會重複使用同一個 nonce
    if (seq > 0xffffffff) throw new Error("record sequence number exceeds limit");
    const nonce = nonceBase.slice();
    const tail = new DataView(nonce.buffer);
    tail.setUint32(8, (tail.getUint32(8) ^ seq) >>> 0);

    const data = new Uint8Array(await file.slice(at, at + step).arrayBuffer());
    const plain = new Uint8Array(data.length + 1);
    plain.set(data);
    plain[data.length] = at + step >= file.size ? 2 : 1;
    yield new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, plain));
  }
}

export interface FileInfo {
  name: string;
  size: number;
  type: string;
}

// 檔名、大小與類型另外加密，下載的人打開連結時看得到，伺服器看不到。IV 固定是 0（Send 的格式就是這樣），
// 同一把金鑰只能用來加密一次，所以金鑰每次上傳都重新產生（upload.ts 的 dropOff），不要在外面重複使用
export async function sealInfo(secret: Uint8Array<ArrayBuffer>, { name, size, type }: FileInfo): Promise<Uint8Array> {
  const key = await aesKey(secret, new Uint8Array(), "metadata");
  const info = { name, size, type, manifest: { files: [{ name, size, type }] } };
  return new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(12) }, key, encoder.encode(JSON.stringify(info))));
}

// 交給伺服器的驗證金鑰。下載的人用連結裡的金鑰算出同一把，簽過伺服器給的亂數才能下載。從它推不回檔案的金鑰
export async function verifierOf(secret: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const key = await crypto.subtle.deriveKey(hkdf(new Uint8Array(), "authentication"), await inputKey(secret), { name: "HMAC", hash: "SHA-256" }, true, ["sign"]);
  return new Uint8Array(await crypto.subtle.exportKey("raw", key));
}

import { expect, test } from "@playwright/test";
import { generateHybridIdentity, generateIdentity, identityToRecipient } from "age-encryption";
import { sniff } from "../../src/core/bytes.ts";
import { MixedRecipientsError, decrypt, encrypt, generateKeyPair, isArmored, keyFileText, parseRecipients } from "../../src/tools/age/index.ts";

const data = new TextEncoder().encode("內部簡報：第三季的數字 🔒");

test("密語加密再解密，內容一樣；密語錯了解不開", async () => {
  const out = await encrypt(data, { passphrase: "correct horse battery staple", armored: false, scryptLogN: 10 });
  expect(sniff(out)).toBe("age");
  expect(await decrypt(out, "correct horse battery staple")).toEqual(data);
  await expect(decrypt(out, "wrong")).rejects.toThrow();
});

test("加密給公鑰，用私鑰解開；文字格式也認得", async () => {
  const identity = await generateIdentity();
  const recipient = await identityToRecipient(identity);
  const out = await encrypt(data, { recipients: [recipient], armored: true });
  expect(isArmored(out)).toBe(true);
  expect(sniff(out)).toBe("age");
  expect(await decrypt(out, `# 我的私鑰\n${identity}\n`)).toEqual(data);
  await expect(decrypt(out, await generateIdentity())).rejects.toThrow();
});

test("公鑰清單略過空行與註解，標出格式不對的", () => {
  const good = "age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p";
  expect(parseRecipients(`# 小明\n${good}\n\nssh-ed25519 AAAA\n`)).toEqual({ valid: [good], invalid: ["ssh-ed25519 AAAA"], mixed: false });
});

test("預設產生後量子的金鑰組，可以互相加解密，金鑰檔跟 age-keygen 同一種格式", async () => {
  const { identity, recipient } = await generateKeyPair();
  expect(identity).toMatch(/^AGE-SECRET-KEY-PQ-1[0-9A-Z]+$/);
  expect(recipient).toMatch(/^age1pq1[02-9ac-hj-np-z]+$/);
  expect(recipient.length).toBeGreaterThan(1900);
  expect(parseRecipients(recipient)).toEqual({ valid: [recipient], invalid: [], mixed: false });
  const file = keyFileText(identity, recipient, new Date("2026-10-15T00:00:00Z"));
  expect(file).toBe(`# created: 2026-10-15T00:00:00.000Z\n# public key: ${recipient}\n${identity}\n`);
  const out = await encrypt(data, { recipients: [recipient], armored: false });
  // 檔頭是後量子的 stanza，沒有 X25519 的
  const header = new TextDecoder().decode(out).split("\n--- ")[0]!;
  expect(header).toContain("-> mlkem768x25519 ");
  expect(header).not.toContain("-> X25519 ");
  // 整份金鑰檔貼進解密畫面也解得開，只貼私鑰也可以
  expect(await decrypt(out, file)).toEqual(data);
  expect(await decrypt(out, identity)).toEqual(data);
  await expect(decrypt(out, (await generateKeyPair()).identity)).rejects.toThrow();
});

test("相容舊版的金鑰組仍可使用", async () => {
  const { identity, recipient } = await generateKeyPair("classic");
  expect(identity).toMatch(/^AGE-SECRET-KEY-1[0-9A-Z]+$/);
  expect(recipient).toMatch(/^age1[02-9ac-hj-np-z]{58}$/);
  const out = await encrypt(data, { recipients: [recipient], armored: true });
  expect(await decrypt(out, keyFileText(identity, recipient, new Date()))).toEqual(data);
});

test("後量子的公鑰可以有好幾把，任何一把的私鑰都解得開", async () => {
  const a = await generateKeyPair();
  const b = await generateKeyPair();
  const parsed = parseRecipients(`${a.recipient}\n# 第二位\n${b.recipient}\n`);
  expect(parsed).toEqual({ valid: [a.recipient, b.recipient], invalid: [], mixed: false });
  const out = await encrypt(data, { recipients: parsed.valid, armored: false });
  expect(await decrypt(out, a.identity)).toEqual(data);
  expect(await decrypt(out, b.identity)).toEqual(data);
  // 私鑰檔裡兩種私鑰都有時也認得
  const classic = await generateIdentity();
  expect(await decrypt(out, `${classic}\n${b.identity}\n`)).toEqual(data);
});

test("後量子與傳統的公鑰混在一起時拒絕加密", async () => {
  const pq = await identityToRecipient(await generateHybridIdentity());
  const classic = await identityToRecipient(await generateIdentity());
  const parsed = parseRecipients(`${pq}\n${classic}`);
  expect(parsed.valid).toEqual([pq, classic]);
  expect(parsed.invalid).toEqual([]);
  expect(parsed.mixed).toBe(true);
  // 不經過 parseRecipients 直接呼叫也擋得到，順序反過來也一樣
  await expect(encrypt(data, { recipients: [pq, classic], armored: false })).rejects.toThrow(MixedRecipientsError);
  await expect(encrypt(data, { recipients: [classic, pq], armored: true })).rejects.toThrow(MixedRecipientsError);
  // 只有傳統的公鑰時照常加密
  expect(parseRecipients(`${classic}\n${await identityToRecipient(await generateIdentity())}`).mixed).toBe(false);
});

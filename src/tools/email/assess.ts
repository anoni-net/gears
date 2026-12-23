import { registrableDomain, sameSite } from "../url-check/host.ts";
import type { TimeValue } from "../verify/times.ts";
import type { AuthRecord, Message } from "./parse.ts";

// 這封信是不是真的從它說的地方寄來。只看收件伺服器記在信裡的寄件驗證結果（SPF、DKIM、
// DMARC），跟寄件人的網域對不對得上。
//
// 只看標頭裡最上面那一筆 Authentication-Results，它沒有結果時不往下找。寄件的人也可以自己
// 寫這種標頭，所以再比對記下結果的伺服器是不是收下這封信的那一台（最上面的 Received），對得上
// 才算通過，對不上時結果是 unconfirmed，把兩個名稱都列出來讓讀者判斷。名稱對得上也不是證明，
// 畫面上寫出伺服器的名稱請讀者確認。轉寄時保留的 ARC 不當成依據。
// 驗證通過只代表信確實來自那個網域，網域本身可不可信（例如長得很像銀行的網域）要另外看。

export type Verdict = "pass" | "unconfirmed" | "fail" | "unclear" | "unrecorded";

export type NoteCode = "multiple-from" | "reply-to" | "display-name" | "return-path" | "date-skew" | "headers-only" | "body-only" | "dangerous-attachment" | "remote-content";

export interface Note {
  code: NoteCode;
  value?: string;
  other?: string;
  times?: [TimeValue, TimeValue];
}

export interface Assessment {
  verdict: Verdict;
  domain?: string; // 寄件人的網域
  authserv?: string; // 記下驗證結果的伺服器
  receiver?: string; // 收下這封信的伺服器（最上面的 Received）
  checks: { method: "spf" | "dkim" | "dmarc"; result: string; domain?: string; aligned: boolean }[];
  notes: Note[];
}

const PASS = new Set(["pass"]);
const FAIL = new Set(["fail", "softfail", "permerror", "policy"]);

const same = (a: string | undefined, b: string | undefined) => !!a && !!b && sameSite(a, b);

// 會執行程式或常拿來釣魚的附件類型
const DANGEROUS = new RegExp(
  `\\.(${[
    "exe|scr|com|pif|bat|cmd|ps1|js|jse|vbs|vbe|wsf|hta|cpl|msi|msix|appinstaller|jar|reg|chm", // 程式
    "lnk|url|rdp|library-ms|search-ms|settingcontent-ms|iso|img|vhdx?", // 捷徑、遠端桌面與映像檔
    "html?|mht|mhtml|svg", // 網頁
    "docm?|dotm?|xlsm|xlsb|xls|xlt|xltm|xlam|xll|pptm?|potm?|ppsm?|ppam|sldm|rtf|one", // 可以帶巨集與舊版的 Office
  ].join("|")})[. ]*$`,
  "i",
);

// 最上面的 Received 再往上，都是收下信的那一端加的。有的服務每一項檢查各寫一筆（Proton Mail），
// 都在那個範圍裡、由同一台伺服器記下時合在一起看，其他情況只看最上面那一筆
function topRecord(msg: Message): AuthRecord | undefined {
  const first = msg.auth[0];
  if (!first || first.hops > 0 || !msg.received.length) return first;
  return { ...first, results: msg.auth.filter((r) => r.hops === 0 && r.authserv === first.authserv).flatMap((r) => r.results) };
}

// 收下信的伺服器的名稱，與記下結果的伺服器是不是同一個機構的。兩種大型服務的寫法不同：
// - Gmail 最上面的 Received 是內部位址（2002:a05: 開頭的 IPv6），結果由 mx.google.com 記下
// - 微軟的郵件服務不寫記下結果的伺服器名稱，收下信時一定會加上自己的一筆
function recorder(record: AuthRecord, msg: Message): { authserv?: string; receiver?: string; confirmed: boolean } {
  let receiver = msg.received[0]?.by?.toLowerCase().replace(/\.$/, "");
  if (receiver && /^2002:a05:/.test(receiver)) receiver = "google.com";
  const authserv = record.authserv ?? (receiver?.endsWith(".outlook.com") ? "outlook.com" : undefined);
  const site = (host: string | undefined) => (host && /[a-z]$/.test(host) && host.includes(".") ? registrableDomain(host) : undefined);
  return { authserv, receiver, confirmed: !!site(authserv) && site(authserv) === site(receiver) };
}

// 名稱裡看起來像 email 的字。先切成一段一段，再看有沒有小老鼠與後面的網域，一次用一個正規表示式比對時，
// 很長的名稱要好幾十秒
function addressIn(name: string): string | undefined {
  for (const word of name.split(/[\s<>"]+/)) {
    const at = word.indexOf("@", 1);
    if (at < 0) continue;
    const last = [...word.matchAll(/\.[a-z]{2,}/gi)].at(-1);
    if (last && last.index > at + 1) return word.slice(0, last.index + last[0].length);
  }
  return undefined;
}

export function assess(msg: Message): Assessment {
  const domain = msg.from?.domain;
  const record = topRecord(msg);
  const { authserv, receiver, confirmed } = record ? recorder(record, msg) : { authserv: undefined, receiver: undefined, confirmed: false };
  const checks: Assessment["checks"] = [];
  for (const r of record?.results ?? []) {
    if (r.method !== "spf" && r.method !== "dkim" && r.method !== "dmarc") continue;
    const d =
      r.method === "spf"
        ? (r.props["smtp.mailfrom"]?.split("@").pop() ?? r.props["smtp.helo"])
        : r.method === "dkim"
          ? (r.props["header.d"] ?? r.props["header.i"]?.replace(/^@/, "").split("@").pop())
          : r.props["header.from"];
    checks.push({ method: r.method, result: r.result, domain: d?.toLowerCase(), aligned: same(d, domain) });
  }

  let verdict: Verdict = "unrecorded";
  if (checks.length) {
    const dmarc = checks.find((c) => c.method === "dmarc");
    const alignedPass = checks.some((c) => c.method !== "dmarc" && c.aligned && PASS.has(c.result));
    // dmarc 的結果是別的網域的，不能拿來說這個寄件人通過
    if (dmarc && dmarc.aligned && PASS.has(dmarc.result)) verdict = "pass";
    else if (dmarc && FAIL.has(dmarc.result)) verdict = "fail";
    else if (alignedPass) verdict = "pass";
    else if (checks.some((c) => FAIL.has(c.result))) verdict = "fail";
    else verdict = "unclear";
    if (verdict === "pass" && !confirmed) verdict = "unconfirmed";
  }

  const notes: Note[] = [];
  if (!msg.from && !msg.received.length) notes.push({ code: "body-only" });
  else if (!msg.hasBody) notes.push({ code: "headers-only" });
  if (msg.from && msg.otherFrom.length) notes.push({ code: "multiple-from", value: msg.otherFrom.map((f) => f.address).join(" "), other: msg.from.address });
  const reply = msg.replyTo.find((r) => !same(r.domain, domain));
  if (reply && msg.from) notes.push({ code: "reply-to", value: reply.address, other: msg.from.address });
  const shown = msg.from?.name && addressIn(msg.from.name);
  if (shown && msg.from && shown.toLowerCase() !== msg.from.address.toLowerCase()) notes.push({ code: "display-name", value: shown, other: msg.from.address });
  const bounce = msg.returnPath?.split("@").pop();
  if (bounce && domain && !same(bounce, domain)) notes.push({ code: "return-path", value: bounce.toLowerCase() });
  // 寄出時間由寄件的程式填寫，跟第一站收到的時間差一天以上
  const first = msg.received.at(-1)?.time;
  if (msg.date && first && msg.date.offset && first.offset && Math.abs(first.sort - msg.date.sort) > 24 * 3600000) {
    notes.push({ code: "date-skew", times: [msg.date, first] });
  }
  for (const a of msg.attachments) if (DANGEROUS.test(a.name)) notes.push({ code: "dangerous-attachment", value: a.name });
  // 內文的外部圖片：郵件軟體顯示圖片時就會去抓，寄件的人就知道信被打開了
  if (msg.remote.length) notes.push({ code: "remote-content", value: String(msg.remote.length) });

  return { verdict, domain, authserv, receiver, checks, notes };
}

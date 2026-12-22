import { AUDIO_FORMATS, EXTENSION, type Format, VIDEO_FORMATS, isPhoto } from "../core/bytes.ts";
import { list, t, tDynamic } from "../i18n/index.ts";
import type { Evidence, TimeEntry } from "../tools/verify/examine.ts";
import { DIGITAL_SOURCE_TYPES, type Provenance } from "../tools/verify/provenance.ts";
import { C2PA_ACTIONS, CAWG_ACCOUNT_TYPES, CAWG_TRAINING_KINDS, CAWG_TRAINING_USES, type C2paAccount, type C2paAction } from "../tools/verify/c2pa.ts";
import { isoTime } from "../tools/verify/times.ts";
import type { PdfSignatureCheck, RevocationCheck, TimestampCheck } from "../tools/verify/pdf-signature.ts";
import type { ProofItem, SigResult } from "../tools/verify/proofmode.ts";
import { providerText } from "./provider-text.ts";
import type { CaseFile, Group, Summary, Warning } from "../tools/verify/summary.ts";
import type { TimeValue } from "../tools/verify/times.ts";

// 查證紀錄的呈現：畫面與匯出的 Markdown 用同一套說法。順序照讀者想問的：先看有沒有
// 需要留意的地方，再看每個檔案的重點，最後才是檔案之間的關聯與完整的時間線。
// 檔案一律用檔名稱呼，不讓讀者在編號之間對照。

export interface CaseEntry extends CaseFile {
  addedAt: number;
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(1)} ${units[i]}`;
}

// 裝置的時鐘，寫出時區，例如 2026-10-16 14:05:09（UTC+08:00）
export function localTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const zone = `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return timeText({ text: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`, offset: zone });
}

export const timeText = (v: TimeValue | { text: string; offset?: string }) => t("verify.time", { time: v.text, zone: v.offset ? `UTC${v.offset}` : t("verify.noZone") });

export const kindText = (e: TimeEntry) => (e.note ? t("verify.kindNote", { kind: tDynamic(`verify.kind.${e.kind}`), note: e.note }) : tDynamic(`verify.kind.${e.kind}`));
export const sourceText = (e: TimeEntry) => tDynamic(`verify.source.${e.source}`);

export function typeText(format: Format): string {
  const kind = format === "eml" ? "email" : format === "pdf" ? "pdf" : isPhoto(format) ? "photo" : VIDEO_FORMATS.includes(format) ? "video" : AUDIO_FORMATS.includes(format) ? "audio" : ["docx", "xlsx", "pptx", "docm", "xlsm", "pptm", "odt", "ods", "odp", "odg", "rtf", "ole"].includes(format) ? "document" : "other";
  return tDynamic(`verify.type.${kind}`);
}

// 類型與副檔名，例如「照片 · JPG」。兩者相同時（PDF）只寫一次
export function typeLine(format: Format): string {
  const type = typeText(format);
  if (format === "ole") return `${type} · ${t("file.format.ole")}`;
  const ext = EXTENSION[format].toUpperCase();
  return type === ext ? type : `${type} · ${ext}`;
}

// 卡片上的兩個重點時間：開始（拍攝、建立或檔案記錄的時間）與最後一次修改
export function keyTimes(ev: Evidence): { start?: TimeEntry; modified?: TimeEntry } {
  const pick = (kind: TimeEntry["kind"]) => ev.times.find((x) => x.kind === kind);
  const start = pick("taken") ?? ev.times.find((x) => x.kind === "created" && x.source !== "xmp") ?? pick("created") ?? pick("sent") ?? pick("recorded");
  const modified = ev.times.filter((x) => x.kind === "modified").at(-1);
  return { start, modified: modified && start && modified.text === start.text && modified.offset === start.offset ? undefined : modified };
}

export const names = (files: CaseFile[], indices: number[]) => list(indices.map((i) => files[i - 1]?.name ?? String(i)));

export function warningTitle(w: Warning): string {
  return tDynamic(`verify.warn.${w.code}.title`);
}

export function warningDetail(w: Warning, files: CaseFile[]): string {
  const [value, other] = w.times ? w.times.map(timeText) : [w.value ?? "", w.other ?? ""];
  return tDynamic(`verify.warn.${w.code}.detail`, { files: names(files, w.files), value: value!, other: other! });
}

// PDF 數位簽章的驗證結果（src/tools/verify/pdf-signature.ts）。簽署者的憑證主體照實列出，
// 自然人憑證的主體有姓名，讀者看過再決定怎麼保管
function signatureLines(c: PdfSignatureCheck): string[] {
  const time = (iso?: string) => {
    const v = iso ? isoTime(iso) : undefined;
    return v ? timeText(v) : (iso ?? "-");
  };
  const stamp = (ts: TimestampCheck) => {
    if (ts.imprint === "mismatch") return t("verify.pdfsig.timestamp.mismatch");
    if (ts.signature === "invalid") return t("verify.pdfsig.timestamp.invalid");
    const vars = { time: time(ts.time), tsa: ts.tsa ?? "-", root: ts.root ?? "-" };
    if (ts.purpose === "other") return t("verify.pdfsig.timestamp.purpose", vars);
    return t(ts.chain === "trusted" ? "verify.pdfsig.timestamp.trusted" : "verify.pdfsig.timestamp.untrusted", vars);
  };
  // 簽署者以外的憑證（中繼憑證、時間戳記服務的憑證）的撤銷狀態
  const other = (who: string, r: RevocationCheck) => {
    const vars = { who, source: r.source ? tDynamic(`verify.pdfsig.revocation.source.${r.source}`) : "-", time: time(r.checkedAt), revoked: time(r.revokedAt) };
    return tDynamic(`verify.pdfsig.otherRevocation.${r.status === "revoked" && r.afterTimestamp ? "revoked-after" : r.status}`, vars);
  };
  const tsaRevocation = (ts: TimestampCheck) => [
    ...(ts.revocation ? [other(t("verify.pdfsig.who.tsa", { subject: ts.tsa ?? "-" }), ts.revocation)] : []),
    ...(ts.chainRevocation ?? []).map((link) => other(t("verify.pdfsig.who.chain", { subject: link.subject }), link.check)),
  ];
  const out: string[] = [];
  // 整份文件的時間戳記：簽署者就是時間戳記服務，只列時間戳記
  if (c.kind === "document" && c.timestamp) {
    out.push(t("verify.pdfsig.document", { time: time(c.timestamp.time) }));
    if (c.integrity === "changed") out.push(t("verify.pdfsig.changed"));
    else out.push(tDynamic(`verify.pdfsig.signature.${c.signature}`), stamp(c.timestamp), ...tsaRevocation(c.timestamp));
    return out;
  }
  if (c.integrity === "changed") out.push(t("verify.pdfsig.changed"));
  else if (c.integrity === "other-content") out.push(t("verify.pdfsig.other-content"));
  else out.push(tDynamic(`verify.pdfsig.signature.${c.signature}`));
  if (c.signer) out.push(t("verify.pdfsig.signer", { value: c.signer }));
  if (c.issuer) out.push(t("verify.pdfsig.issuer", { value: c.issuer }));
  if (c.validFrom && c.validTo) out.push(t("verify.pdfsig.validity", { from: time(c.validFrom), to: time(c.validTo) }));
  if (c.signingTime) out.push(t("verify.pdfsig.signingTime", { time: time(c.signingTime) }));
  if (c.timestamp) out.push(stamp(c.timestamp), ...tsaRevocation(c.timestamp));
  if (c.chain === "trusted") out.push(t("verify.pdfsig.chain.trusted", { root: c.root ?? "-" }));
  else if (c.chain === "trusted-at-timestamp") out.push(t("verify.pdfsig.chain.trusted-at-timestamp", { root: c.root ?? "-" }));
  else if (c.chain === "trusted-at-signing") out.push(t("verify.pdfsig.chain.trusted-at-signing", { root: c.root ?? "-" }));
  else if (c.chain === "untrusted") out.push(t("verify.pdfsig.chain.untrusted"));
  const r = c.revocation;
  if (r) {
    const vars = { source: r.source ? tDynamic(`verify.pdfsig.revocation.source.${r.source}`) : "-", time: time(r.checkedAt), revoked: time(r.revokedAt) };
    const key = r.status === "revoked" && r.afterTimestamp ? "revoked-after" : r.status;
    out.push(tDynamic(`verify.pdfsig.revocation.${key}`, vars));
  }
  for (const link of c.chainRevocation ?? []) out.push(other(t("verify.pdfsig.who.chain", { subject: link.subject }), link.check));
  return out;
}

// 每個檔案的其他痕跡（修訂次數、範本、簽章），畫面與匯出共用
export function traceLines(ev: Evidence): string[] {
  const out: string[] = [];
  for (const trace of ev.traces) {
    if (trace.code === "thumbnail" || trace.code === "pdf-revisions") continue; // 另外顯示
    out.push(tDynamic(`verify.trace.${trace.code}`, { n: trace.count ?? 0, value: trace.value ?? "" }));
  }
  for (const s of ev.signatures) {
    const who = s.name ?? t("verify.unknownSigner");
    const vars = { name: who, time: s.time ? timeText(s.time) : "-" };
    const cover = s.coversWhole ? "whole" : s.later?.validationOnly ? "validation" : "partial";
    out.push(tDynamic(`verify.signature.${cover}${s.check ? "Checked" : ""}`, vars));
    if (s.later?.validationOnly && s.later.metadata) out.push(t("verify.signature.metadata"));
    if (s.check) out.push(...signatureLines(s.check));
  }
  return out;
}

// 來源標示：卡片上的提示詞只列開頭，完整的收在完整資訊，匯出的紀錄全部寫出
const shorten = (text: string, full: boolean) => (full || text.length <= 120 ? text : `${text.slice(0, 120)}…`);

const sourceTypeText = (code: string) =>
  (DIGITAL_SOURCE_TYPES as readonly string[]).includes(code) ? t("verify.prov.code", { text: tDynamic(`verify.dst.${code}`), code }) : code;

const labelText = (value: string) => (["1", "2", "3"].includes(value) ? tDynamic(`verify.tc260.label.${value}`) : t("verify.tc260.labelOther", { value }));

const actionText = (a: C2paAction) => {
  const name = (C2PA_ACTIONS as readonly string[]).includes(a.action) ? tDynamic(`verify.c2pa.action.${a.action}`) : a.action;
  const detail = [a.softwareAgent, a.digitalSource ? sourceTypeText(a.digitalSource) : undefined].filter(Boolean).join("，");
  return detail ? t("verify.c2pa.actionWith", { action: name, detail }) : name;
};

const known = (list: readonly string[], value: string | undefined, prefix: string) => (value && list.includes(value) ? tDynamic(`${prefix}.${value}`) : value);

// 身分聲明裡的帳號照實列出（跟服務提供者編碼裡的個人號碼同一個原則），讀者看過再決定怎麼保管
const accountText = (a: C2paAccount) => {
  const value = [a.provider, a.username ?? a.name, a.uri ? `<${a.uri}>` : undefined].filter(Boolean).join(" ");
  const time = a.verifiedAt ? isoTime(a.verifiedAt) : undefined;
  const text = t("verify.c2pa.account", { type: known(CAWG_ACCOUNT_TYPES, a.type, "verify.c2pa.accountType") ?? t("verify.c2pa.accountType.other"), value: value || "-" });
  return time ? t("verify.c2pa.accountVerified", { text, time: timeText(time) }) : text;
};

// 內容憑證：第二階段驗證過的列出結果，還沒驗證（或沒辦法驗證）的說明原因
function c2paLines(p: Provenance): string[] {
  const result = p.c2paCheck;
  if (!result) return [t("verify.prov.c2pa")];
  if ("error" in result) return [tDynamic(`verify.c2pa.error.${result.error}`)];
  const c = result.check;
  const out = [c.state === "trusted" ? tDynamic(`verify.c2pa.state.trusted.${c.trustList ?? "official"}`) : tDynamic(`verify.c2pa.state.${c.state}`)];
  for (const problem of c.problems) out.push(tDynamic(`verify.c2pa.problem.${problem}`));
  if (c.signer || c.issuer) out.push(t("verify.c2pa.signer", { name: c.signer && c.issuer && c.signer !== c.issuer ? `${c.signer}（${c.issuer}）` : (c.signer ?? c.issuer)! }));
  if (c.signedAt) {
    const time = isoTime(c.signedAt);
    out.push(tDynamic(`verify.c2pa.signedAt.${c.timestamp}`, { time: time ? timeText(time) : c.signedAt }));
  }
  if (!c.problems.includes("revoked")) out.push(tDynamic(`verify.c2pa.revocation.${c.revocation}`));
  if (c.generator) out.push(t("verify.c2pa.generator", { value: c.generator }));
  if (c.actions.length) out.push(t("verify.c2pa.actions", { value: list(c.actions.map(actionText)) }));
  if (c.ingredients) out.push(t("verify.c2pa.ingredients", { n: c.ingredients }));
  for (const id of c.identities) {
    out.push(id.kind === "ica" ? t("verify.c2pa.identity.ica", { name: id.issuer ?? "-" }) : t("verify.c2pa.identity.x509", { name: id.signer && id.issuer && id.signer !== id.issuer ? `${id.signer}（${id.issuer}）` : (id.signer ?? id.issuer ?? "-") }));
    for (const a of id.accounts) out.push(accountText(a));
  }
  if (c.identityStatus) out.push(tDynamic(`verify.c2pa.identity.${c.identityStatus}`));
  if (c.training.length) {
    const items = c.training.map((x) => t("verify.c2pa.trainingItem", { kind: known(CAWG_TRAINING_KINDS, x.kind, "verify.c2pa.trainingKind") ?? x.kind, use: known(CAWG_TRAINING_USES, x.use, "verify.c2pa.trainingUse") ?? x.use }));
    out.push(t("verify.c2pa.training", { value: list(items) }));
  }
  return out;
}

export function provenanceLines(ev: Evidence, full = false): string[] {
  const p = ev.provenance;
  if (!p) return [];
  const out: string[] = [];
  if (p.c2pa) out.push(...c2paLines(p));
  if (p.digitalSource) out.push(t("verify.prov.source", { value: sourceTypeText(p.digitalSource) }));
  if (p.aiSystem) out.push(p.aiVersion ? t("verify.prov.aiSystemVersion", { value: p.aiSystem, version: p.aiVersion }) : t("verify.prov.aiSystem", { value: p.aiSystem }));
  if (p.promptWriter) out.push(t("verify.prov.promptWriter", { value: p.promptWriter }));
  if (p.prompt) out.push(t("verify.prov.prompt", { value: shorten(p.prompt, full) }));
  for (const g of p.generators) {
    const tool = tDynamic(`verify.generator.${g.tool}`);
    out.push(g.model ? t("verify.prov.generatorModel", { tool, model: g.model }) : t("verify.prov.generator", { tool }));
    if (g.prompt) out.push(t("verify.prov.generatorPrompt", { value: shorten(g.prompt, full) }));
  }
  for (const l of p.tc260) {
    out.push(t("verify.prov.tc260", { where: tDynamic(`verify.tc260.where.${l.where}`), value: l.label ? labelText(l.label) : t("verify.tc260.noLabel") }));
    if (l.producer) out.push(t("verify.prov.tc260Producer", { value: providerText(l.producer) }));
    if (l.produceId) out.push(t("verify.prov.tc260ProduceId", { value: l.produceId }));
    if (l.propagator) out.push(t("verify.prov.tc260Propagator", { value: providerText(l.propagator) }));
    if (l.propagateId) out.push(t("verify.prov.tc260PropagateId", { value: l.propagateId }));
    if (l.security.length) out.push(t("verify.prov.tc260Security"));
  }
  return out;
}

// ProofMode：每一份證明的檢查結果，畫面與匯出共用
const sigText = (part: "mediaSig" | "proofSig", r: SigResult) =>
  r.kind === "good" ? t(`verify.proofmode.${part}.good`, { time: r.created ? localTime(r.created) : "-" }) : tDynamic(`verify.proofmode.${part}.${r.kind}`);

export function proofLines(item: ProofItem): string[] {
  const out = [item.media ? t("verify.proofmode.media", { name: item.media.name }) : t("verify.proofmode.noMedia", { hash: item.hash })];
  if (item.media) out.push(sigText("mediaSig", item.mediaSig));
  out.push(sigText("proofSig", item.proofSig));
  if (item.ots) out.push(t("verify.proofmode.ots"));
  if (item.gst) out.push(t("verify.proofmode.gst"));
  return out;
}

// 指紋每 4 個字一組，跟下載的軟體驗證相同。不從那裡匯入，免得把內建的公鑰一起帶進來
export const fingerprintText = (fp: string) => fp.toUpperCase().replace(/(.{4})(?!$)/g, "$1 ");

// 卡片上被截短的提示詞，完整的放在完整資訊
export function fullPrompts(ev: Evidence): string[] {
  const p = ev.provenance;
  if (!p) return [];
  return [p.prompt, ...p.generators.map((g) => g.prompt)].filter((x): x is string => !!x && x.length > 120);
}

export const peopleText = (ev: Evidence) => list(ev.people.map((p) => t("verify.person", { role: tDynamic(`verify.role.${p.role}`), name: p.value })));

// 出現在兩個以上檔案的裝置、序號、軟體與人名
export function relations(summary: Summary): { label: string; group: Group }[] {
  const out: { label: string; group: Group }[] = [];
  const add = (label: string, groups: Group[]) => {
    for (const g of groups) if (g.files.length > 1) out.push({ label, group: g });
  };
  add(t("verify.device"), summary.devices);
  add(t("verify.serial"), summary.serials);
  add(t("verify.software"), summary.software);
  for (const p of summary.people) if (p.files.length > 1) out.push({ label: tDynamic(`verify.role.${p.role}`), group: p });
  return out;
}

export function overviewText(files: CaseFile[], summary: Summary): string {
  return summary.warnings.length
    ? t("verify.overview", { n: files.length, m: summary.warnings.length })
    : t("verify.overviewClean", { n: files.length });
}

// 匯出的 Markdown。讀者會存檔、交給同事或附在報導的工作紀錄裡，開頭寫清楚是什麼時候、
// 用哪一版的工具產生，每個檔案都附上雜湊值
// 相近的圖片（src/ui/SimilarImages.tsx）：畫面上的分組照樣寫進紀錄，不寫距離或分數。
// 讀不到 canvas 時只比了內容完全相同（SHA-256），也寫明
export interface SimilarReport {
  blocked: boolean;
  model: boolean; // 有沒有用 DINOv2 比對
  groups: { names: string[]; layer: "pdq" | "dino"; alsoNear: { name: string; near: string[] }[] }[];
  skipped: string[]; // 解不開、沒有比對的圖
}

function similarLines(similar: SimilarReport): string[] {
  if (similar.blocked) return [t("verify.similar.reportBlocked")];
  const out = [t(similar.model ? "verify.similar.methodBoth" : "verify.similar.methodPdq")];
  if (!similar.groups.length) out.push(t("verify.similar.none"));
  similar.groups.forEach((g, k) => {
    out.push(`- ${t("verify.similar.group", { n: k + 1, m: g.names.length })}：${list(g.names)}。${tDynamic(`verify.similar.layer.${g.layer}`)}`);
    for (const a of g.alsoNear) out.push(`    - ${a.name}：${t("verify.similar.alsoNear", { names: list(a.near) })}`);
  });
  if (similar.skipped.length) out.push("", t("verify.similar.reportSkipped", { names: list(similar.skipped) }));
  if (!similar.model) out.push("", t("verify.similar.limitPdq"));
  out.push("", t("verify.similar.limit"));
  return out;
}

export function buildReport(files: CaseEntry[], summary: Summary, now: number, commit: string, similar?: SimilarReport | null): string {
  const lines: string[] = [];
  const h = (level: number, text: string) => lines.push("", `${"#".repeat(level)} ${text}`, "");
  lines.push(`# ${t("verify.report.title")}`, "");
  lines.push(`- ${t("verify.report.generated")}：${localTime(now)}`);
  lines.push(`- ${t("verify.report.tool")}：anoni.net Gears（${commit}）`);
  lines.push("", t("verify.caveat"), "", overviewText(files, summary));

  if (summary.warnings.length) {
    h(2, t("verify.section.warnings"));
    for (const w of summary.warnings) lines.push(`- **${warningTitle(w)}**：${warningDetail(w, files)}`);
  }

  if (similar) {
    h(2, t("verify.section.similar"));
    lines.push(...similarLines(similar));
  }

  h(2, t("verify.section.files"));
  for (const f of files) {
    const ev = f.evidence;
    const { start, modified } = keyTimes(ev);
    h(3, f.name);
    lines.push(`- ${t("verify.fact.type")}：${typeLine(f.format)} · ${formatSize(f.size)}`);
    if (start) lines.push(`- ${kindText(start)}：${timeText(start)}`);
    if (modified) lines.push(`- ${t("verify.fact.modified")}：${timeText(modified)}`);
    if (ev.devices.length) lines.push(`- ${t("verify.device")}：${list(ev.devices)}`);
    if (ev.serials.length) lines.push(`- ${t("verify.serial")}：${list(ev.serials)}`);
    if (ev.software.length) lines.push(`- ${t("verify.software")}：${list(ev.software)}`);
    if (ev.people.length) lines.push(`- ${t("verify.fact.people")}：${peopleText(ev)}`);
    for (const l of ev.locations) lines.push(`- ${t("verify.fact.location")}：${l.lat.toFixed(5)}, ${l.lon.toFixed(5)}`);
    if (ev.email?.subject) lines.push(`- ${t("verify.fact.subject")}：${ev.email.subject}`);
    if (ev.email) lines.push(`- ${tDynamic(`email.verdict.${ev.email.verdict}.title`)}`);
    if (ev.email?.attachments.length) lines.push(`- ${t("verify.email.attachments", { n: ev.email.attachments.length })}${list(ev.email.attachments.map((a) => a.name))}`);
    if (ev.thumbnail) lines.push(`- ${t("verify.thumbNote")}`);
    if (ev.revisions.length) lines.push(`- ${t("verify.revisions", { n: ev.revisions.length + 1 })}`);
    for (const line of traceLines(ev)) lines.push(`- ${line}`);
    if (ev.proofmode) {
      const pm = ev.proofmode;
      lines.push(`- ${t("verify.proofmode.title", { n: pm.items.length })}`);
      lines.push(`    - ${t("verify.proofmode.key")}：${pm.fingerprint ? `\`${fingerprintText(pm.fingerprint)}\`` : t("verify.proofmode.noKey")}`);
      if (pm.unmatched.length) lines.push(`    - ${t("verify.proofmode.unmatched", { names: list(pm.unmatched) })}`);
      for (const item of pm.items) {
        for (const line of proofLines(item)) lines.push(`    - ${line}`);
        if (item.fields.length) {
          lines.push(`    - ${t("verify.proofmode.fields", { n: item.fields.length })}：`);
          for (const [k, v] of item.fields) lines.push(`        - ${k}：${v}`);
        }
      }
    }
    const prov = provenanceLines(ev, true);
    if (prov.length) {
      lines.push(`- ${t("verify.fact.provenance")}：`);
      for (const line of prov) lines.push(`    - ${line}`);
      lines.push(`    - ${t("verify.provenanceNote")}`);
    }
    lines.push(`- SHA-256：\`${f.hash ?? "-"}\``);
    lines.push(`- ${t("verify.fact.added")}：${localTime(f.addedAt)}`);
    if (ev.times.length) {
      lines.push(`- ${t("verify.fact.allTimes")}：`);
      for (const e of ev.times) lines.push(`    - ${timeText(e)}：${kindText(e)}（${sourceText(e)}）`);
    }
  }

  const rel = relations(summary);
  if (files.length > 1 && rel.length) {
    h(2, t("verify.section.relations"));
    for (const r of rel) lines.push(`- ${r.label}：${r.group.value}（${names(files, r.group.files)}）`);
  }

  if (files.length > 1 && summary.timeline.length) {
    h(2, t("verify.section.timeline"));
    lines.push(t("verify.timelineNote"), "");
    for (const e of summary.timeline) lines.push(`- ${timeText(e)}：${files[e.file - 1]!.name}，${kindText(e)}（${sourceText(e)}）`);
  }
  return `${lines.join("\n")}\n`;
}

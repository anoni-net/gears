import { useEffect, useRef, useState } from "preact/hooks";
import { VIDEO_FORMATS, isMedia, isPhoto } from "../core/bytes.ts";
import { CONTENT_FINDINGS, type Report, type RunOptions, ToolError } from "../core/tool.ts";
import { Stopped, type TrayFile, type Version } from "../core/tray.ts";
import { list, t, tDynamic } from "../i18n/index.ts";
import { tray } from "../state.ts";
import { editorTools, fileTools } from "../tools/index.ts";
import type { Box } from "../tools/redact/index.ts";
import { callout } from "./callout.ts";
import { FileEditorView } from "./registry.tsx";
import { ScreenCheck } from "./ScreenCheck.tsx";
import { ScreenshotHelp } from "./ScreenshotHelp.tsx";
import { Icon, IconCircle } from "./Icon.tsx";
import { TOOL_META } from "./tool-meta.ts";
import { useObjectUrl } from "./hooks.ts";
import { saveBlob } from "./save.ts";
import { QrContentView } from "./QrContentView.tsx";
import { canvasReadable } from "./canvas-access.ts";
import { decodeImage } from "./image-decode.ts";
import { isWasmUnavailable } from "./wasm.ts";
import { PRIVATE_FORMATS, type Scanned, decodeCodeFromBlob } from "./qr-scan.ts";
import { outputName } from "./output-name.ts";
import { providerText } from "./provider-text.ts";
import { CopyButton } from "./CopyButton.tsx";
import { StopButton } from "./StopButton.tsx";
import { routeUrl } from "../router.ts";
import { track } from "./analytics.ts";
import { type Reason, type ShelfEntry, buildShelf } from "./shelf.ts";
import { type NextAction, type NextStep, nextSteps } from "./next-steps.ts";
import { useSignals } from "./shelf-signals.ts";
import { Slot, useShellSlots } from "./shell-slots.tsx";

// 預覽圖。Brave、Chrome、Firefox 不能直接顯示 HEIC，載入失敗時改用 libheif 解碼，
// 畫成 PNG 再顯示。解碼也失敗時說明原因，中繼資料照樣能處理
function Preview({ url, blob, format }: { url?: string; blob: Blob; format: Version["format"] }) {
  const [state, setState] = useState<"native" | "decoding" | "decoded" | "broken" | "canvasBlocked" | "noWasm">("native");
  const [decoded, setDecoded] = useState<string>();
  useEffect(() => () => {
    if (decoded) URL.revokeObjectURL(decoded);
  }, [decoded]);

  const fallback = async () => {
    if (format !== "heic") return setState("broken");
    // 解碼之後要從 canvas 輸出成 PNG，瀏覽器不讓讀取時會是一張雜訊圖（見 canvas-access.ts）
    if (!canvasReadable()) return setState("canvasBlocked");
    setState("decoding");
    try {
      const bitmap = await decodeImage(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
      bitmap.close();
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!png) throw new Error("encode");
      setDecoded(URL.createObjectURL(png));
      setState("decoded");
    } catch (error) {
      setState(isWasmUnavailable(error) ? "noWasm" : "broken");
    }
  };

  return (
    <figure class="preview">
      {state === "native" && url ? <img src={url} alt="" onError={fallback} /> : null}
      {state === "decoding" ? <p class="hint">{t("file.decoding")}</p> : null}
      {state === "decoded" ? <img src={decoded} alt="" /> : null}
      {state === "broken" ? <p class="hint">{t("file.noPreview")}</p> : null}
      {state === "canvasBlocked" ? <p class="hint">{t("canvas.blockedPreview")}</p> : null}
      {state === "noWasm" ? <p class="hint">{t("wasm.heicPreview")}</p> : null}
    </figure>
  );
}

// 音訊與影片用瀏覽器內建的播放器。MKV、AVI 這類多半播不了，改成說明。
// 網址自己管：換版本時先讓播放器放掉網址再收回，iOS 的 Safari 才不會去讀已經收回的網址
function MediaPreview({ blob, format }: { blob: Blob; format: Version["format"] }) {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [url, setUrl] = useState<string>();
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    const next = URL.createObjectURL(blob);
    setUrl(next);
    setBroken(false);
    return () => {
      ref.current?.removeAttribute("src");
      ref.current?.load();
      URL.revokeObjectURL(next);
    };
  }, [blob]);
  if (!url) return null;
  return (
    <figure class="preview media">
      {broken ? (
        <p class="hint">{t("file.noPlayback")}</p>
      ) : VIDEO_FORMATS.includes(format) ? (
        <video ref={ref} src={url} controls preload="metadata" playsInline onError={() => setBroken(true)} />
      ) : (
        <audio ref={ref} src={url} controls preload="metadata" onError={() => setBroken(true)} />
      )}
    </figure>
  );
}

// 視窗式外殼的中間，照片與影音以外的檔案也顯示內容（FilePreview.tsx）。用到時才載入，原本的版面不受影響
type PreviewComponent = typeof import("./FilePreview.tsx").FilePreview;
let loadedPreview: PreviewComponent | null = null;
function LazyFilePreview({ version }: { version: Version }) {
  const [Preview, setPreview] = useState<PreviewComponent | null>(() => loadedPreview);
  useEffect(() => {
    if (Preview) return;
    let alive = true;
    import("./FilePreview.tsx")
      .then((m) => {
        loadedPreview = m.FilePreview;
        if (alive) setPreview(() => m.FilePreview);
      })
      // 載入失敗（例如離線又還沒存過）時中間只留處理紀錄，跟原本一樣
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return Preview ? <Preview version={version} /> : null;
}

function FindingList({ findings }: { findings: Version["findings"] }) {
  return (
    <ul class="findings">
      {findings.map((f) => (
        <li key={f.code}>
          <span>{tDynamic(`finding.${f.code}`)}</span>
          {f.value ? <code>{f.code === "aigc" ? f.value.split("\n").map(providerText).join("\n") : f.value}</code> : null}
        </li>
      ))}
    </ul>
  );
}

// 文件的註解與追蹤修訂：預設保留，讀者勾選之後才拿掉
function ContentChoices({ version, busy, running, onApply }: { version: Version; busy: boolean; running: boolean; onApply?: (options: RunOptions) => void }) {
  const apply = useRef<HTMLButtonElement>(null);
  const hasComments = version.findings.some((f) => f.code === "doc-comments");
  const hasRevisions = version.findings.some((f) => f.code === "revisions");
  const [removeComments, setRemoveComments] = useState(false);
  const [acceptRevisions, setAcceptRevisions] = useState(false);
  if (!onApply || (!hasComments && !hasRevisions)) return null;
  return (
    <div class="content-choices">
      {hasComments ? (
        <label class="check">
          <input type="checkbox" checked={removeComments} onChange={(e) => setRemoveComments((e.currentTarget as HTMLInputElement).checked)} />
          <span>
            {t("content.removeComments")}
            <small>{t("content.removeCommentsNote")}</small>
          </span>
        </label>
      ) : null}
      {hasRevisions ? (
        <label class="check">
          <input type="checkbox" checked={acceptRevisions} onChange={(e) => setAcceptRevisions((e.currentTarget as HTMLInputElement).checked)} />
          <span>
            {t("content.acceptRevisions")}
            <small>{t("content.acceptRevisionsNote")}</small>
          </span>
        </label>
      ) : null}
      <button
        type="button"
        ref={apply}
        disabled={busy || (!removeComments && !acceptRevisions)}
        onClick={() => onApply({ removeComments: hasComments && removeComments, acceptRevisions: hasRevisions && acceptRevisions })}
      >
        {t("content.apply")}
      </button>
      <StopButton active={running} focus={apply} />
    </div>
  );
}

const UNCHECKED_TEXT = { timeout: "findings.unchecked", error: "findings.uncheckedError", unsupported: "findings.uncheckedUnsupported" } as const;

// 文件的註解、追蹤修訂與附加檔案是內容，清除之後仍然在，跟中繼資料分開列
// scope：沒有找到中繼資料時，說明只檢查了中繼資料。處理過之後「接下來」已經寫了畫面上的內容與下一步，不重複
function Findings({
  version,
  busy,
  running = false,
  onApply,
  scope = true,
}: {
  version: Version;
  busy?: boolean;
  running?: boolean;
  onApply?: (options: RunOptions) => void;
  scope?: boolean;
}) {
  const metadata = version.findings.filter((f) => !CONTENT_FINDINGS.includes(f.code));
  const content = version.findings.filter((f) => CONTENT_FINDINGS.includes(f.code));
  return (
    <>
      {metadata.length ? (
        <>
          <FindingList findings={metadata} />
          {/* 讀到一半就停下來：列出的只是停下來之前找到的 */}
          {version.unchecked ? (
            <p class="hint" data-testid="findings-unchecked">
              {t("findings.partial")}
            </p>
          ) : null}
        </>
      ) : version.unchecked ? (
        <p class="hint" data-testid="findings-unchecked">
          {t(UNCHECKED_TEXT[version.unchecked])}
        </p>
      ) : (
        <>
          <p>{t("findings.none")}</p>
          {scope ? <p class="hint">{t("findings.scope")}</p> : null}
        </>
      )}
      {content.length ? (
        <div class="content-findings" data-testid="content-findings">
          <h3>{t("findings.content")}</h3>
          <FindingList findings={content} />
          <p class="hint">{t("findings.contentNote")}</p>
          <ContentChoices version={version} busy={!!busy} running={running} onApply={onApply} key={version.id} />
        </div>
      ) : null}
    </>
  );
}

// 處理報告的「處理方式」：這一步實際做的事，例如重新壓縮、塗黑、加密。原本跟拿掉的資訊混在
// 「拿掉的」底下，「用一般的參數重新壓縮」讀起來像被拿掉的東西（2026-10-22 的使用回饋）
const DONE_CODES = new Set([
  "reencode",
  "blend-resize",
  "blend-reencode",
  "redaction",
  "pdf-pages",
  "print-dots-yellow",
  "print-dots-bw",
  "heic-converted",
  "age-passphrase",
  "age-recipients",
  "age-armor",
  "age-decrypted",
]);

function ReportView({ report }: { report: Report }) {
  const rows = (items: Report["removed"]) =>
    items.map((item, i) => (
      <li key={i}>
        {/* 字串裡有 {n} 的（例如「沒有選的 3 頁」）直接帶入數量，其他的另外附上「N 個範圍」 */}
        <span>{tDynamic(`segment.${item.code}`, item.count !== undefined ? { n: item.count } : undefined)}</span>
        {item.count !== undefined && !tDynamic(`segment.${item.code}`).includes("{n}") ? <small>{t("report.count", { n: item.count })}</small> : null}
        {item.bytes !== undefined ? <small>{t("report.bytes", { n: item.bytes.toLocaleString() })}</small> : null}
      </li>
    ));
  const all = [...report.removed, ...(report.notes ?? [])];
  const done = all.filter((item) => DONE_CODES.has(item.code));
  const removed = report.removed.filter((item) => !DONE_CODES.has(item.code));
  const notes = (report.notes ?? []).filter((item) => !DONE_CODES.has(item.code));
  return (
    <div class="report">
      {done.length ? (
        <div>
          <h3>{t("report.done")}</h3>
          <ul>{rows(done)}</ul>
        </div>
      ) : null}
      {removed.length ? (
        <div>
          <h3>{t("report.removed")}</h3>
          <ul>{rows(removed)}</ul>
        </div>
      ) : null}
      {report.kept.length ? (
        <div>
          <h3>{t("report.kept")}</h3>
          <ul>{rows(report.kept)}</ul>
        </div>
      ) : null}
      {notes.length ? <ul>{rows(notes)}</ul> : null}
    </div>
  );
}

// 這一步跟上一個版本比，原本找到的資訊少了幾項。遮蔽這類會重新編碼的工具，中繼資料是
// 順帶拿掉的，讀者沒有主動要求，不說的話看起來像資料平白消失。
function RemovedNote({ version, previous }: { version: Version; previous: Version }) {
  const now = new Set(version.findings.map((f) => f.code));
  const gone = previous.findings.filter((f) => !now.has(f.code));
  if (!gone.length) return null;
  const reencoded = version.report?.removed.some((r) => r.code === "reencode");
  return (
    <p class="hint" data-testid="removed-note">
      {t("findings.removed", { n: gone.length })}
      {reencoded
        ? version.report?.kept.some((r) => r.code === "exif-kept")
          ? t("findings.exifKept")
          : t("findings.reencoded", { tool: tDynamic(`tool.${version.tool}`) })
        : null}
    </p>
  );
}

// 處理紀錄：檔名下方一排步驟，原檔與之後每一步各一個按鈕，下面顯示選中那一步做了什麼。
// 原本是一行很小的「原檔 → 清除中繼資料後」，報告只看得到最新一步，讀者要退回上一步才知道剛才做了什麼；
// 改成收合清單之後，手機上仍然不會注意到（2026-10-22 的使用回饋）。新增一步或復原之後回到最新的一步，可以復原
function Steps({ file, busy }: { file: TrayFile; busy: boolean }) {
  const versions = file.versions;
  const last = versions.length - 1;
  const [picked, setPicked] = useState(last);
  useEffect(() => setPicked(last), [last]);
  const at = Math.min(picked, last);
  const v = versions[at]!;
  // QR code 產生器、面對面傳送這類工具放進來的檔案，第一步寫出是哪個工具建立的
  const label = (x: Version, i: number) =>
    i > 0 ? tDynamic(`tool.${x.tool}`) : x.tool ? tDynamic(`file.version.${x.tool}`) : t("file.original");
  const metadata = (x: Version) => x.findings.filter((f) => !CONTENT_FINDINGS.includes(f.code));
  const inspectable = fileTools.some((tool) => tool.accepts(versions[0]!.format));
  // 選中那一步的說明。步驟按鈕已經寫了工具名稱，這裡不再重複，只寫是第幾步、是不是目前的版本，
  // 復原放在同一行，報告接在下面
  const meta =
    at === 0 ? (
      inspectable ? (metadata(v).length ? t(v.unchecked ? "history.foundPartial" : "history.found", { n: metadata(v).length }) : v.unchecked ? t("tray.unchecked") : t("tray.clean")) : null
    ) : at === last ? (
      t("history.current")
    ) : (
      t("history.step", { n: at })
    );
  // 只有原檔時，找到的資訊已經列在右欄，這裡不再列一次，說明之後每一步都會列在這裡。
  // 處理過之後點回原檔，才列出原本找到的細項，可以跟現在比對
  const body =
    at === 0 ? (
      last === 0 ? (
        <p class="hint">{t("history.empty")}</p>
      ) : metadata(v).length && inspectable ? (
        <FindingList findings={metadata(v)} />
      ) : null
    ) : (
      <>
        <RemovedNote version={v} previous={versions[at - 1]!} />
        {v.report ? <ReportView report={v.report} /> : null}
      </>
    );
  return (
    <section class="steps" aria-labelledby="steps-title" data-testid="history">
      <h2 id="steps-title">{t("history.title")}</h2>
      <ol class="step-track">
        {versions.map((x, i) => (
          <li key={x.id} aria-current={i === last ? "step" : undefined} data-testid={i === last && i > 0 ? "history-current" : undefined}>
            <button
              type="button"
              class={i === last ? "step current" : "step"}
              aria-pressed={i === at}
              aria-controls="step-detail"
              onClick={() => setPicked(i)}
            >
              {i > 0 ? <span class="step-no" aria-hidden="true">{i}</span> : null}
              <span>{label(x, i)}</span>
            </button>
          </li>
        ))}
      </ol>
      {meta || body ? (
        <div id="step-detail" class="step-detail" data-testid="step-detail">
          <div class="step-meta">
            <span>{meta}</span>
            {at === last && at > 0 ? (
              <button type="button" class="link" onClick={() => tray.undo(file.id)} disabled={busy}>
                {t("history.undo")}
              </button>
            ) : null}
          </div>
          {body}
        </div>
      ) : null}
    </section>
  );
}

// 加密完成之後給對方的說明，跟檔案一起傳過去。收到 .age 檔的人多半不知道要怎麼打開（2026-10-19 的使用回饋）。
// 網址用目前的網站與語系（onion 版就是 onion 的網址），密語不寫進去
function RecipientNote({ version }: { version: Version }) {
  const passphrase = version.report?.notes?.some((n) => n.code === "age-passphrase") ?? false;
  const text = t(passphrase ? "output.recipient.passphrase" : "output.recipient.key", { url: `${location.origin}${routeUrl("decrypt")}` });
  return (
    <div class="recipient-note" data-testid="recipient-note">
      <h3>{t("output.recipient.title")}</h3>
      <p class="hint">{t(passphrase ? "output.recipient.hintPassphrase" : "output.recipient.hintKey")}</p>
      <blockquote>{text}</blockquote>
      <CopyButton text={text} label={t("output.recipient.copy")} primary={false} />
    </div>
  );
}

// 處理完一步之後，那一步沒有處理到、最要緊的事（src/ui/next-steps.ts）。放在右欄最上面，讀者剛按完按鈕、
// 視線回到這裡時看得到。外框是說明的提示框（下一步的建議）。按鈕是一般樣式：檔案畫面唯一的實心按鈕是下載
function NextSteps({ steps, busy, onAct }: { steps: NextStep[]; busy: boolean; onAct(action: NextAction): void }) {
  if (!steps.length) return null;
  return (
    <section class={`${callout()} next-steps`} aria-labelledby="next-title" data-testid="next-steps">
      <h2 id="next-title">{t("next.title")}</h2>
      <ol>
        {steps.map((step) => (
          <li key={step.key} data-step={step.key}>
            <p>{tDynamic(`next.${step.key}`)}</p>
            {step.actions.length ? (
              <div class="buttons">
                {step.actions.map((action) => (
                  <button key={action.tool} type="button" disabled={busy} onClick={() => onAct(action)}>
                    {tDynamic(step.actions.length > 1 ? `next.button.${step.key}.${action.tool}` : `next.button.${step.key}`)}
                  </button>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

// 下載與分享，放在檔名那一列的右邊。原本是一個有「交出去」標題的區塊，處理之後才出現，放在右欄頂端
// 或檔名旁邊的窄欄裡，把整列撐高，檔名下面空出一大塊（2026-10-22 的使用回饋）
//
// 下載是按鈕，按下時才建立 blob: 網址（saveBlob），不把網址留在畫面上。blob: 網址的文件屬於這個網站，
// 連結留在畫面上的話，讀者按中鍵或右鍵另開分頁時，WebKit 會把 HTML 當成網頁打開，類型設成
// application/octet-stream 也一樣（2026-12-20 在正式站實測）
function Output({ version, name }: { version: Version; name: string }) {
  const file = new File([version.blob], name, { type: version.blob.type });
  const canShare = typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
  return (
    <section class="output" aria-label={t("output.title")}>
      <div class="buttons">
        <button
          type="button"
          class="primary"
          aria-describedby="output-note"
          onClick={() => saveBlob(new Blob([version.blob], { type: "application/octet-stream" }), name)}
        >
          {t("output.download")}
        </button>
        {canShare ? (
          <button
            type="button"
            onClick={() =>
              navigator
                .share({ files: [file] })
                .then(() => track("save", { how: "share" }))
                .catch(() => {})
            }
          >
            {t("output.share")}
          </button>
        ) : null}
      </div>
      <p class="hint" id="output-note">
        {t("output.nameNote")}
      </p>
    </section>
  );
}

const reasonText = (reason: Reason) =>
  tDynamic(`shelf.reason.${reason.key}`, {
    n: reason.n ?? 0,
    findings: list((reason.findings ?? []).map((code) => tDynamic(`finding.${code}`))),
  });

// 清除中繼資料不接受這種檔案時的說明。收到的信件、有巨集的文件、簽章檔指向下面對的工具
function noInspectMessage(version: Version, signature: boolean) {
  if (version.large) return "file.tooLarge" as const;
  if (version.format === "age") return "file.encrypted" as const;
  if (["docm", "xlsm", "pptm"].includes(version.format)) return "file.macro" as const;
  if (version.format === "eml") return "file.email" as const;
  if (version.format === "rtf") return "file.rtf" as const;
  if (version.format === "ole") return "file.ole" as const;
  if (signature) return "file.signature" as const;
  return "file.unsupported" as const;
}

// 工具列的一項。建議的工具是卡片，附上理由與完整說明；其他工具收成一行，第二行用桌面上那句讀者會遇到的情況
// （desk.when）。圖示不用分類色：分類色在桌面上幫讀者找工具，在這裡讀者在意的是下一步，綠色與玫瑰紅又會跟
// 已處理、清空暫存區的顏色混在一起。整個檔案畫面只有一顆實心按鈕（primary），還沒處理時是第一個建議的工具
function ShelfRowBody({ id, applied, reason }: { id: string; applied: boolean; reason: Reason | undefined }) {
  return (
    <>
      <span class={`sh-tile ${TOOL_META[id]!.cat}`} aria-hidden="true">
        <Icon name={TOOL_META[id]!.icon} />
      </span>
      <span class="sh-shelf-text">
        <span class="sh-shelf-name">
          {tDynamic(`tool.${id}`)}
          {applied ? <span class="badge done">{t("tools.done")}</span> : null}
          {reason ? <span class="badge suggest">{t("tools.recommended")}</span> : null}
        </span>
        <small>{reason ? reasonText(reason) : tDynamic(`desk.when.${id}`)}</small>
      </span>
    </>
  );
}

function ShelfItem({ entry, busy, running, primary, onAct }: { entry: ShelfEntry; busy: boolean; running: boolean; primary: boolean; onAct(): void }) {
  const { id, kind, actionable, applied, reason } = entry;
  const ref = useRef<HTMLButtonElement>(null);
  // 清除這類直接處理的工具，處理超過一秒半時在旁邊出現「停止」
  const stop = kind === "file" ? <StopButton active={running} focus={ref} class="shelf-stop" /> : null;
  const inShell = !!useShellSlots();
  // 按鈕只寫動詞（AGENTS.md「設計語言」的動作）：直接處理的寫動作本身（清除），會打開編輯畫面或另一個工具的一律寫「打開」，
  // 同一列已經有工具名稱。讀螢幕軟體唸的名稱帶上工具名稱，一整列的「打開」才分得出來
  const label = kind === "file" ? tDynamic(`tool.${id}.action`) : applied && kind === "editor" ? tDynamic(`tool.${id}.again`) : t("tools.open");
  const named = kind === "file" || (applied && kind === "editor") ? undefined : t("tools.openNamed", { tool: tDynamic(`tool.${id}`) });
  const action = !actionable ? (
    applied ? null : <span class="hint nothing">{t("tools.nothing")}</span>
  ) : (
    <>
      <button type="button" ref={ref} class={primary ? "primary" : ""} disabled={busy} onClick={onAct} aria-label={named}>
        {busy && kind === "file" ? t("tools.busy") : label}
      </button>
      {stop}
    </>
  );
  // 視窗式外殼的檢閱器：照 macOS 的「打開檔案的應用程式」清單，一整列就是按鈕，左邊是分組色的圖示色塊，
  // 動作寫在列尾。讀螢幕軟體唸的名稱跟原本的按鈕相同
  if (inShell)
    return (
      <li class="sh-shelf-item">
        {actionable ? (
          <>
            <button
              type="button"
              ref={ref}
              class={primary ? "sh-shelf-row is-primary" : "sh-shelf-row"}
              disabled={busy}
              onClick={onAct}
              aria-label={named ?? label}
              title={tDynamic(`tool.${id}.desc`)}
            >
              <ShelfRowBody id={id} applied={applied} reason={reason} />
              <span class="sh-shelf-act">
                {busy && kind === "file" ? t("tools.busy") : label}
                {kind === "file" ? null : <Icon name="chevron-right" />}
              </span>
            </button>
            {stop}
          </>
        ) : (
          <div class="sh-shelf-row static" title={tDynamic(`tool.${id}.desc`)}>
            <ShelfRowBody id={id} applied={applied} reason={reason} />
            {applied ? null : <span class="sh-shelf-act muted">{t("tools.nothing")}</span>}
          </div>
        )}
      </li>
    );
  if (!reason)
    return (
      <li class="compact" title={tDynamic(`tool.${id}.desc`)}>
        <Icon name={TOOL_META[id]!.icon} />
        <span class="shelf-name">
          <strong>{tDynamic(`tool.${id}`)}</strong>
          {applied ? <span class="badge done">{t("tools.done")}</span> : null}
          <small>{tDynamic(`desk.when.${id}`)}</small>
        </span>
        {/* 處理檔案的工具沒有東西可處理時不顯示按鈕，免得讀者以為還要按。需要編輯畫面的工具可以再做一次 */}
        {action}
      </li>
    );
  return (
    <li class="recommended">
      <span class="ic">
        <Icon name={TOOL_META[id]!.icon} />
      </span>
      <span class="shelf-name">
        <strong>{tDynamic(`tool.${id}`)}</strong>
        {applied ? <span class="badge done">{t("tools.done")}</span> : null}
        <span class="badge suggest">{t("tools.recommended")}</span>
        <small class="reason">{reasonText(reason)}</small>
        <small>{tDynamic(`tool.${id}.desc`)}</small>
      </span>
      {action}
    </li>
  );
}

interface Props {
  file: TrayFile;
  others: TrayFile[]; // 暫存區裡的所有檔案，工具列表用來找成對的簽章檔
  index: number;
  busy: boolean;
  preferred?: string; // 從工具的網址進來時，那個工具排在最前面
  onOpenTool(id: string, preset?: string): void;
}

// 圖片裡的 QR code 與條碼任何人拍到都讀得出來，登機證、票券上的常帶有個資，所以自動讀一次。
// 商品條碼不找（PRIVATE_FORMATS），照片裡常拍到包裝
function QrInImage({ blob, onOpenTool }: { blob: Blob; onOpenTool: Props["onOpenTool"] }) {
  const [found, setFound] = useState<Scanned | null>(null);
  useEffect(() => {
    let alive = true;
    setFound(null);
    // 瀏覽器不讓讀取 canvas 時（Tor Browser）不顯示，讀者沒有要求讀 QR code
    void decodeCodeFromBlob(blob, PRIVATE_FORMATS).then((result) => alive && setFound(result), () => {});
    return () => {
      alive = false;
    };
  }, [blob]);
  if (found === null) return null;
  return (
    <section class="qr-found" aria-labelledby="qr-found-title">
      <h2 id="qr-found-title">{t(found.format === "QRCode" ? "qrread.inImage" : "qrread.inImageBarcode")}</h2>
      <p class="hint">{t("qrread.inImageNote")}</p>
      <QrContentView text={found.text} format={found.format} onOpenTool={onOpenTool} />
    </section>
  );
}

// 要在圖上操作的編輯畫面，用整個寬度（FileView 的 wide）
const WIDE_EDITORS = new Set(["redact", "print-dots", "pdf-pages", "video-frames"]);
// 視窗式外殼裡另外佔滿中間的：結果本身就是要讀的內容（逐字稿、檢查到的連線）
const SHELL_CENTER = new Set(["transcribe", "doc-check"]);

export function FileView({ file, others, index, busy, preferred, onOpenTool }: Props) {
  const current = file.versions.at(-1)!;
  const isImage = isPhoto(current.format);
  const media = isMedia(current.format);
  // 大檔案只交給支援大檔案的工具。遮蔽、加密這類編輯工具會把整個檔案讀進記憶體，
  // 逐字稿可以分段解碼（acceptsLarge）
  const usable = (tool: { accepts(f: Version["format"]): boolean; acceptsLarge?(f: Version["format"]): boolean }) =>
    current.large ? !!tool.acceptsLarge?.(current.format) : tool.accepts(current.format);
  const canInspect = fileTools.some(usable);
  const next = nextSteps(file, (id) => editorTools.some((tool) => tool.id === id && usable(tool)));
  const preview = useObjectUrl(isImage ? current.blob : undefined);
  const [error, setError] = useState<string>();
  // 從編輯類工具的網址進來（例如遮蔽的任務），選好檔案就直接打開編輯畫面
  const [editing, setEditing] = useState<string | null>(() =>
    editorTools.some((tool) => tool.id === preferred && tool.accepts(current.format)) && current.tool !== preferred ? preferred! : null,
  );
  // 編輯畫面固定用打開時的那個版本。套用之後新版本先加進暫存區、編輯畫面才關掉，中間把新版本傳進去的話，
  // 編輯畫面會用新的檔案重新開啟一次（PDF 會再建一個 pdf.js 的 Worker，WebKit 在 COEP 底下擋下）
  const base = useRef<Version>(current);
  const section = useRef<HTMLElement>(null);
  if (!editing) base.current = current;
  // 檢查畫面內容找到的框，按「打開遮蔽」時交給遮蔽放好。記下是哪個版本的，座標只對那個版本有效，
  // 遮蔽關掉時清掉，之後從工具列打開遮蔽不會再帶進來
  const [screenFound, setScreenFound] = useState<{ version: number; boxes: Box[]; maybe: Box[] } | null>(null);
  const canRedact = editorTools.some((tool) => tool.id === "redact" && tool.accepts(current.format));
  // 影片的關鍵影格只收影片，從搜尋進來的人手上多半是截圖。選了圖片時把截圖的做法留在畫面上，
  // 否則說明會跟著選檔前的畫面一起消失。從影片挑出來的影格也是圖片，不顯示
  const screenshotHelp = preferred === "video-frames" && isImage && !editing && file.versions[0]!.tool !== "video-frames";

  // 哪一處發起的清除：工具列表與「接下來」是 tools，文件內容的選項是 content。「停止」只出現在發起的那一處
  const [running, setRunning] = useState<"tools" | "content" | null>(null);
  const run = async (toolId: string, options?: RunOptions, from: "tools" | "content" = "tools") => {
    const tool = fileTools.find((x) => x.id === toolId)!;
    setError(undefined);
    setRunning(from);
    try {
      await tray.apply(file.id, tool, options);
    } catch (e) {
      // 讀者按了停止，檔案維持原樣，不顯示錯誤
      if (e instanceof Stopped) return;
      setError(
        e instanceof ToolError
          ? t(e.reason === "broken" ? "tool.error.broken" : "tool.error.unsupported")
          : t("tool.error.verify"),
      );
    } finally {
      setRunning(null);
    }
  };


  // 能處理這個檔案的工具，照桌面的三組排列，最多兩個建議（src/ui/shelf.ts）
  const signals = useSignals(current);
  const groups = buildShelf({ file, others, preferred, signals });
  // 從空白開始的工具：查證整理的就是暫存區的檔案，其他的把這個檔案帶過去
  const openCreate = (id: string) => onOpenTool(id, id === "verify" ? undefined : `tray:${file.id}`);
  // 整個檔案畫面只有一顆實心按鈕：處理過的是下載，還沒處理的是第一個建議的工具
  const primaryId = current.tool ? null : groups.flatMap((g) => g.entries).find((e) => e.reason && e.actionable)?.id;
  const act = (entry: ShelfEntry) =>
    entry.kind === "create" ? openCreate(entry.id) : entry.kind === "editor" ? setEditing(entry.id) : void run(entry.id);

  // 要在圖上操作的編輯畫面（框選、勾頁面、挑影格）本身就是預覽，用整個寬度。其他的編輯畫面放在右欄，
  // 左邊的預覽與處理紀錄留著：看著照片選尺寸、選加密方式，畫面不會整個換掉
  // 視窗式外殼（試做）裡，要在圖上操作的編輯畫面佔滿中間、選項在右邊的檢閱器。只有選項的編輯畫面
  // （加密、縮成常見尺寸這類）整個放進檢閱器，中間的預覽與處理紀錄留著
  const inShell = !!useShellSlots();
  const wide = !!editing && (WIDE_EDITORS.has(editing) || (inShell && SHELL_CENTER.has(editing)));
  const sideEditor = inShell && !!editing && !wide;
  const editorRef = useRef<HTMLElement>(null);
  useEffect(() => {
    // 從下方的工具列打開時，編輯畫面在預覽的旁邊或下面，捲過去
    const top = editorRef.current?.getBoundingClientRect().top;
    if (top !== undefined && (top < 0 || top > window.innerHeight * 0.6)) editorRef.current!.scrollIntoView({ block: "start" });
  }, [editing]);

  return (
    // 版面：檔名與下載同一列，接著是檔案本身（預覽與處理紀錄），最後是找到的資訊與工具。寬螢幕上
    // 檔案本身在左欄、找到的資訊與工具在右欄，手機上排成一欄，順序一樣（styles.css）
    <section
      class={`file${(isImage || media) && !wide ? " has-preview" : ""}${screenshotHelp ? " has-help" : ""}`}
      aria-labelledby="file-title"
      ref={section}
    >
      <Slot name="head">
      <div class="file-head">
        <div>
          <h1 id="file-title">{file.name}</h1>
          {file.sample ? (
            <p class="hint" data-testid="sample-note">
              {t("file.sample")}
            </p>
          ) : null}
        </div>
        {current.tool && !editing ? <Output version={current} name={outputName(file, index)} /> : null}
      </div>
      </Slot>

      {screenshotHelp ? <ScreenshotHelp picked onRedact={canRedact ? () => setEditing("redact") : undefined} /> : null}

      {/* 左欄是檔案本身：現在的樣子，以及怎麼變成這樣。右欄是動作：找到的資訊與工具，或是打開的編輯畫面。
          處理紀錄放在預覽下面，看結果時順著讀到這一步做了什麼。只有原檔時也顯示，第一次處理之後，
          第一步出現在原本就看得到的地方（2026-10-22 的使用回饋）。沒有預覽的文件排成一欄，處理紀錄在上面 */}
      {!wide ? (
        <div class="file-main">
          {isImage ? <Preview url={preview} blob={current.blob} format={current.format} key={preview} /> : null}
          {media ? <MediaPreview blob={current.blob} format={current.format} /> : null}
          {inShell && !isImage && !media ? <LazyFilePreview version={current} /> : null}
          <Steps file={file} busy={busy || !!editing} />
        </div>
      ) : null}
      {/* 外殼裡的逐字稿佔滿中間，播放器留在上方，對照錄音校對 */}
      {inShell && editing === "transcribe" && media ? (
        <div class="sh-player">
          <MediaPreview blob={current.blob} format={current.format} />
        </div>
      ) : null}
      {editing ? (
        <Slot name={sideEditor ? "inspector" : "none"}>
        <section class={wide ? "editor wide" : "editor"} aria-labelledby="editor-title" ref={editorRef}>
          <Slot name="inspectorTitle">
            <h2 id="editor-title" class="tool-title">
              <IconCircle name={TOOL_META[editing]!.icon} cat={TOOL_META[editing]!.cat} />
              {tDynamic(`tool.${editing}`)}
            </h2>
          </Slot>
          <FileEditorView
            id={editing}
            blob={base.current.blob}
            format={base.current.format}
            found={editing === "redact" && screenFound?.version === base.current.id ? screenFound : undefined}
            onCancel={() => {
              setEditing(null);
              setScreenFound(null);
            }}
            onDone={(blob, report) => {
              setError(undefined);
              tray
                .addVersion(file.id, blob, editing, report)
                .then(() => {
                  setEditing(null);
                  setScreenFound(null);
                  // 編輯畫面很長，套用的按鈕在底部。關掉之後畫面變短，停在原處的話看到的是工具列表，
                  // 捲回檔案的開頭，下載、步驟與預覽就在眼前
                  if ((section.current?.getBoundingClientRect().top ?? 0) < 0) section.current?.scrollIntoView({ block: "start" });
                })
                // 清空暫存區時中斷的檢查（Stopped）不算錯誤
                .catch((e) => !(e instanceof Stopped) && setError(t("tool.error.verify")));
            }}
          />
          {error ? (
            <p class="error" role="alert">
              {error}
            </p>
          ) : null}
        </section>
        </Slot>
      ) : (
        <Slot name="inspector">
        <div class="panel">
          <NextSteps
            steps={next}
            busy={busy}
            onAct={(action) =>
              action.kind === "file" ? void run(action.tool) : action.kind === "editor" ? setEditing(action.tool) : onOpenTool(action.tool)
            }
          />
          {/* 加密之後給對方的說明，比較長，放在右欄最上面，不擠在檔名那一列 */}
          {current.tool === "encrypt" ? <RecipientNote version={current} /> : null}
          {canInspect ? (
            <>
              <h2>{t("findings.title")}</h2>
              <Findings
                version={current}
                busy={busy}
                scope={!next.length}
                running={running === "content"}
                onApply={current.large ? undefined : (options) => void run("strip-metadata", options, "content")}
              />
            </>
          ) : (
            <p class={callout(["rtf", "ole"].includes(current.format) ? "warn" : "info")}>{t(noInspectMessage(current, !!signals.signature))}</p>
          )}


          {isImage && file.versions[0]!.tool === null ? <QrInImage blob={current.blob} onOpenTool={onOpenTool} /> : null}

          <h2>{t("tools.title")}</h2>
          {groups.map((group) => (
            <div class="shelf-group" key={group.id}>
              <h3>{tDynamic(`desk.group.${group.id}`)}</h3>
              <ul class="shelf">
                {group.entries.map((entry) => (
                  <ShelfItem key={entry.id} entry={entry} busy={busy} running={running === "tools"} primary={entry.id === primaryId} onAct={() => act(entry)} />
                ))}
              </ul>
            </div>
          ))}
          {/* 中繼資料之外，畫面上看得到的人臉與個資。按下檢查才載入模型，結果跟著版本走。
              放在工具之後（AGENTS.md「設計語言」的骨架）：讀者讀完檔案裡有什麼，下一步的工具緊接在後，這一區是另一件事 */}
          {isImage && !current.large ? (
            <ScreenCheck
              key={current.id}
              blob={current.blob}
              busy={busy}
              canRedact={canRedact}
              receiving={file.intent === "check"}
              onOpenTool={onOpenTool}
              onRedact={(found) => {
                setScreenFound({ version: current.id, ...found });
                setEditing("redact");
              }}
            />
          ) : null}
          {error ? (
            <p class="error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        </Slot>
      )}
    </section>
  );
}

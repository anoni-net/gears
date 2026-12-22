import { useEffect, useRef, useState } from "preact/hooks";
import { WorkerUnavailable, type Version } from "../core/tray.ts";
import { list, t } from "../i18n/index.ts";
import { Icon } from "./Icon.tsx";
import { fileIcon } from "./file-icon.ts";
import type { PdfPages } from "./pdf-pages.ts";
import { SHEET_COLS, SHEET_ROWS, type SheetGrid, columnName } from "../core/sheet.ts";
import { previewInWorker } from "./parse-client.ts";
import { type Doc, MAX_CHARS, type PreviewRequest, previewable } from "./preview-read.ts";
import { formatSize } from "./verify-report.ts";

// 視窗式外殼（試做）的中間：照片與影音以外的檔案也看得到內容，像 macOS 的快速查看。
// 只在瀏覽器裡讀，不連線、不執行檔案裡的程式：PDF 用 pdf.js 畫成圖（跟遮蔽同一份，沒有開啟 PDF 的
// JavaScript），Word、PowerPoint 與 LibreOffice 只讀出文字，試算表畫出存檔時開著的工作表的左上角
// （src/core/sheet.ts），信件只顯示標頭與純文字（HTML 不算繪，信裡的圖片不會被載入），網頁與純文字
// 照原始碼顯示，壓縮檔列出裡面的檔名。其他格式、太大或讀不出來的檔案顯示檔案卡（圖示、格式、大小），
// 中間不會留白。預覽是自動執行的，失敗時只換成說明，不報錯。PDF 以外的解析在 Worker 裡（src/ui/preview-read.ts），
// 刻意做壞的檔案讓解析卡住時，時間到就結束那個 Worker、改顯示檔案卡，頁面不會停住。
// 預覽是讓讀者認出這是不是要用的那份檔案，看起來合理、其實錯了的預覽比沒有預覽更糟，拿不準時少顯示

const MAX_PAGES = 50; // PDF 最多預覽幾頁，捲進畫面才畫
const PAGE_SIDE = 1600; // 頁面畫成圖的長邊，中間約 700 像素寬，高解析度螢幕上也清楚
function Card({ version, pdfFailed }: { version: Version; pdfFailed?: boolean }) {
  return (
    <div class="doc-card">
      <Icon name={fileIcon(version.format, false)} />
      <p class="doc-card-name">
        {version.format === "unknown" ? t("file.preview.unknown") : version.format === "ole" ? t("file.format.ole") : version.format.toUpperCase()} · {formatSize(version.blob.size)}
      </p>
      <p class="hint">{t(version.large ? "file.preview.large" : pdfFailed ? "file.preview.pdfFailed" : "file.preview.none")}</p>
    </div>
  );
}

function PdfPage({ pdf, index }: { pdf: PdfPages; index: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"waiting" | "drawn" | "failed">("waiting");
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let alive = true;
    // 捲進畫面才畫，長的文件不會一打開就把每一頁都畫一次（同 PDF 頁面選取的縮圖）
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        pdf
          .render(index, PAGE_SIDE)
          .then((bitmap) => {
            if (alive) {
              el.width = bitmap.width;
              el.height = bitmap.height;
              el.getContext("2d")!.drawImage(bitmap, 0, 0);
              setState("drawn");
            }
            bitmap.close();
          })
          .catch(() => alive && setState("failed"));
      },
      { rootMargin: "400px" },
    );
    observer.observe(el);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [pdf, index]);
  return (
    <figure class={`doc-page ${state}`}>
      <canvas ref={canvas} width={612} height={792} aria-hidden="true" />
      <figcaption>{t("file.preview.page", { n: index + 1 })}</figcaption>
    </figure>
  );
}

function PdfPreview({ version }: { version: Version }) {
  const [pdf, setPdf] = useState<PdfPages | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let opened: PdfPages | null = null;
    setPdf(null);
    setFailed(false);
    void (async () => {
      const { openPdf } = await import("./pdf-pages.ts");
      opened = await openPdf(new Uint8Array(await version.blob.arrayBuffer()));
      if (!alive) return opened.close();
      setPdf(opened);
    })().catch(() => alive && setFailed(true));
    // 換版本或離開時放掉 pdf.js 的文件與 Worker，之後打開的編輯畫面才不會跟它搶
    return () => {
      alive = false;
      opened?.close();
    };
  }, [version.blob]);
  if (failed) return <Card version={version} pdfFailed />;
  if (!pdf) return <p class="hint doc-loading">{t("file.preview.loading")}</p>;
  const shown = Math.min(pdf.count, MAX_PAGES);
  return (
    <>
      <p class="hint doc-note">
        {t("file.preview.pages", { n: pdf.count })}
        {pdf.count > shown ? ` ${t("file.preview.morePages", { n: shown })}` : ""}
      </p>
      {Array.from({ length: shown }, (_, i) => (
        <PdfPage key={i} pdf={pdf} index={i} />
      ))}
    </>
  );
}

function SheetTable({ grid, name }: { grid: SheetGrid; name: string }) {
  const cols = Array.from({ length: grid.cols }, (_, i) => i);
  return (
    // 寬的表格在這一塊裡左右捲動，鍵盤也要捲得動（WCAG 2.1.1）
    <div class="doc-sheet" tabIndex={0} role="region" aria-label={t("file.preview.sheetTable", { name })}>
      <table>
        <thead>
          <tr>
            <td class="doc-sheet-corner" />
            {cols.map((c) => (
              <th key={c} scope="col">
                {columnName(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.rows.map((row) => (
            <tr key={row.n}>
              <th scope="row">{row.n}</th>
              {cols.map((c) => (
                <td key={c}>{row.cells[c] ?? ""}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type SheetDoc = Extract<Doc, { kind: "sheet" }>;

function SheetPreview({ doc, version, onSheet }: { doc: SheetDoc; version: Version; onSheet(index: number): void }) {
  const [index, setIndex] = useState(doc.index);
  useEffect(() => setIndex(doc.index), [doc]);
  const sheet = doc.sheets[index];
  const grid = index === doc.index ? doc.grid : null; // 換工作表時讀完之前顯示讀取中
  return (
    <>
      <p class="hint doc-note">
        {doc.sheets.length > 1 && doc.activeKnown ? `${t("file.preview.sheetActive")} ` : ""}
        {t("file.preview.sheetNote")}
      </p>
      {doc.sheets.length > 1 ? (
        <fieldset class="segmented doc-sheet-tabs">
          <legend>{t("file.preview.sheets")}</legend>
          {doc.sheets.map((s, i) => (
            <label key={i}>
              <input
                type="radio"
                name="doc-sheet"
                checked={i === index}
                onChange={() => {
                  setIndex(i);
                  onSheet(i);
                }}
              />
              {s.name}
              {s.hidden ? t("file.preview.sheetHidden") : ""}
            </label>
          ))}
        </fieldset>
      ) : null}
      {sheet?.hidden ? <p class="hint doc-note">{t("file.preview.sheetHiddenNote")}</p> : null}
      {grid === null ? (
        <p class="hint doc-loading">{t("file.preview.loading")}</p>
      ) : grid === "large" || grid === "failed" ? (
        <p class="hint doc-note">{t(grid === "large" ? "file.preview.sheetLarge" : "file.preview.sheetFailed")}</p>
      ) : grid.rows.length ? (
        <>
          <SheetTable grid={grid} name={sheet?.name ?? ""} />
          {grid.moreRows ? <p class="hint doc-note">{t("file.preview.sheetMoreRows", { n: SHEET_ROWS })}</p> : null}
          {grid.moreCols ? <p class="hint doc-note">{t("file.preview.sheetMoreCols", { col: columnName(SHEET_COLS - 1) })}</p> : null}
        </>
      ) : (
        <p class="hint doc-note">{t("file.preview.sheetEmpty")}</p>
      )}
    </>
  );
}

function clip(text: string) {
  return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text;
}

function TextBody({ text, source }: { text: string; source?: boolean }) {
  if (!text.trim()) return <p class="hint">{t("file.preview.empty")}</p>;
  return (
    <>
      <div class={source ? "doc-text source" : "doc-text"}>{clip(text)}</div>
      {text.length > MAX_CHARS ? <p class="hint doc-note">{t("file.preview.truncated", { n: MAX_CHARS.toLocaleString() })}</p> : null}
    </>
  );
}

function DocView({ doc, version, onSheet }: { doc: Doc; version: Version; onSheet(index: number): void }) {
  if (doc.kind === "card") return <Card version={version} />;
  if (doc.kind === "sheet") return <SheetPreview doc={doc} version={version} onSheet={onSheet} />;
  if (doc.kind === "text") {
    return (
      <>
        {doc.note ? <p class="hint doc-note">{t(doc.note === "html" ? "file.preview.source" : "file.preview.textOnly")}</p> : null}
        <TextBody text={doc.text} source={doc.mono} />
      </>
    );
  }
  if (doc.kind === "email") {
    const rows: [string, string | undefined][] = [
      [t("file.preview.subject"), doc.subject],
      [t("file.preview.from"), doc.from],
      [t("file.preview.to"), doc.to.join(", ") || undefined],
      [t("file.preview.date"), doc.date],
    ];
    return (
      <>
        <p class="hint doc-note">{t("file.preview.emailOnly")}</p>
        <div class="doc-paper">
          <dl class="doc-mail-head">
            {rows
              .filter(([, value]) => value)
              .map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
          </dl>
          <TextBody text={doc.text} />
          {doc.attachments.length ? (
            <p class="hint">{t("file.preview.attachments", { list: list(doc.attachments) })}</p>
          ) : null}
        </div>
      </>
    );
  }
  return (
    <>
      <p class="hint doc-note">
        {t("file.preview.entries", { n: doc.total })}
        {doc.total > doc.names.length ? ` ${t("file.preview.moreEntries", { n: doc.names.length })}` : ""}
      </p>
      <ul class="doc-entries">
        {doc.names.map((e) => (
          <li key={e.name}>
            <span>{e.name}</span>
            <small>{formatSize(e.size)}</small>
          </li>
        ))}
      </ul>
    </>
  );
}

// 交給 Worker 讀。Worker 用不了（建立不了、程式載入不了）時在頁面裡讀同一份，其他的錯誤與逾時交給畫面顯示檔案卡
async function loadDoc(request: PreviewRequest, signal: AbortSignal): Promise<Doc> {
  try {
    return await previewInWorker(request, signal);
  } catch (error) {
    if (!(error instanceof WorkerUnavailable)) throw error;
    const { preview } = await import("./preview-read.ts");
    return preview(request);
  }
}

export function FilePreview({ version }: { version: Version }) {
  // 讀好的預覽跟它是哪個檔案的綁在一起：外殼換檔案時這個元件留著，不能把上一個檔案的內容顯示在這個檔案底下
  const [loaded, setLoaded] = useState<{ blob: Blob; doc: Doc } | null>(null);
  // 讀者選的工作表，只對選的那個版本有效，換版本時回到存檔時開著的那一個
  const [pick, setPick] = useState<{ blob: Blob; index: number } | null>(null);
  const sheet = pick?.blob === version.blob ? pick.index : undefined;
  const isPdf = version.format === "pdf" && !version.large;
  // 不必讀的（太大、沒有預覽的格式）直接顯示檔案卡，不建立 Worker
  const direct = !isPdf && (version.large || !previewable(version.format));
  const doc: Doc | null = direct ? { kind: "card" } : loaded?.blob === version.blob ? loaded.doc : null;
  useEffect(() => {
    if (isPdf || direct) return;
    const { blob, format } = version;
    const stop = new AbortController();
    loadDoc({ blob, format, sheet }, stop.signal)
      .then((next) => !stop.signal.aborted && setLoaded({ blob, doc: next }))
      .catch(() => {
        if (stop.signal.aborted) return;
        // 換工作表失敗時留著工作表的清單，只說明這個工作表讀不出來
        setLoaded((prev) =>
          prev?.blob === blob && prev.doc.kind === "sheet" && sheet !== undefined ? { blob, doc: { ...prev.doc, index: sheet, grid: "failed" } } : { blob, doc: { kind: "card" } },
        );
      });
    // 換版本、換工作表或離開時結束還在讀的 Worker
    return () => stop.abort();
  }, [version.blob, isPdf, direct, sheet]);
  return (
    // 可以捲動的區塊要能用鍵盤捲（WCAG 2.1.1），所以可以聚焦、有名稱
    <section class="doc-preview" tabIndex={0} aria-label={t("file.preview.label")} data-testid="file-preview">
      {isPdf ? <PdfPreview version={version} /> : doc ? <DocView doc={doc} version={version} onSheet={(index) => setPick({ blob: version.blob, index })} /> : <p class="hint doc-loading">{t("file.preview.loading")}</p>}
    </section>
  );
}

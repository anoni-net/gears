import { safeName } from "../core/filename.ts";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Format } from "../core/bytes.ts";
import type { Version } from "../core/tray.ts";
import { readZip, entryData } from "../core/zip.ts";
import { list, t } from "../i18n/index.ts";
import { Icon } from "./Icon.tsx";
import { fileIcon } from "./file-icon.ts";
import type { PdfPages } from "./pdf-pages.ts";
import { SHEET_COLS, SHEET_ROWS, type SheetGrid, type Workbook, columnName, readWorkbook } from "../core/sheet.ts";
import { looksLikeText } from "./shelf-signals.ts";
import { formatSize } from "./verify-report.ts";

// 視窗式外殼（試做）的中間：照片與影音以外的檔案也看得到內容，像 macOS 的快速查看。
// 只在瀏覽器裡讀，不連線、不執行檔案裡的程式：PDF 用 pdf.js 畫成圖（跟遮蔽同一份，沒有開啟 PDF 的
// JavaScript），Word、PowerPoint 與 LibreOffice 只讀出文字，試算表畫出存檔時開著的工作表的左上角
// （src/core/sheet.ts），信件只顯示標頭與純文字（HTML 不算繪，信裡的圖片不會被載入），網頁與純文字
// 照原始碼顯示，壓縮檔列出裡面的檔名。其他格式、太大或讀不出來的檔案顯示檔案卡（圖示、格式、大小），
// 中間不會留白。預覽是自動執行的，失敗時只換成說明，不報錯。
// 預覽是讓讀者認出這是不是要用的那份檔案，看起來合理、其實錯了的預覽比沒有預覽更糟，拿不準時少顯示

const MAX_PAGES = 50; // PDF 最多預覽幾頁，捲進畫面才畫
const PAGE_SIDE = 1600; // 頁面畫成圖的長邊，中間約 700 像素寬，高解析度螢幕上也清楚
const MAX_CHARS = 20_000; // 文字預覽最多幾個字
const MAX_ENTRIES = 300; // 壓縮檔最多列幾個檔名

type Doc =
  | { kind: "text"; text: string; note?: "doc" | "html"; mono?: boolean }
  | { kind: "email"; subject?: string; from?: string; to: string[]; date?: string; text: string; attachments: string[] }
  | { kind: "entries"; names: { name: string; size: number }[]; total: number }
  | { kind: "card" };

const OFFICE_TEXT: readonly Format[] = ["docx", "docm", "pptx", "pptm", "odt", "odp"];
const SHEETS = ["xlsx", "xlsm", "ods"] as const;
type SheetFormat = (typeof SHEETS)[number];
const isSheet = (format: Format): format is SheetFormat => (SHEETS as readonly Format[]).includes(format);

// 投影片照編號排，slide10 排在 slide9 後面
const slideNumber = (name: string) => Number(/slide(\d+)\.xml$/.exec(name)?.[1] ?? 0);

async function officeText(bytes: Uint8Array, format: Format): Promise<string> {
  const zip = readZip(bytes);
  const read = async (name: string) => {
    const entry = zip.entries.find((e) => e.name === name);
    return entry ? new TextDecoder().decode(await entryData(bytes, entry)) : "";
  };
  const { ooxmlText, odfText } = await import("../tools/strip-metadata/body-pii.ts");
  if (format === "docx" || format === "docm") return ooxmlText(await read("word/document.xml"), { deleted: false });
  if (format === "pptx" || format === "pptm") {
    const slides = zip.entries.filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name)).sort((a, b) => slideNumber(a.name) - slideNumber(b.name));
    const texts: string[] = [];
    for (const slide of slides) texts.push(ooxmlText(new TextDecoder().decode(await entryData(bytes, slide)), { deleted: false }).trim());
    return texts.filter(Boolean).join("\n\n");
  }
  return odfText(await read("content.xml"));
}

// 判斷不出格式的純文字：先當成 UTF-8，錯字太多時改用 Big5（台灣常見的 CSV）
function decodeText(bytes: Uint8Array): string {
  const utf8 = new TextDecoder().decode(bytes);
  const bad = utf8.split("�").length - 1;
  if (bad > utf8.length / 100) {
    try {
      return new TextDecoder("big5").decode(bytes);
    } catch {
      // 不支援 Big5 時照 UTF-8
    }
  }
  return utf8;
}

async function load(version: Version): Promise<Doc> {
  const { format, blob } = version;
  if (version.large) return { kind: "card" };
  if (OFFICE_TEXT.includes(format)) {
    return { kind: "text", text: (await officeText(new Uint8Array(await blob.arrayBuffer()), format)).trim(), note: "doc" };
  }
  if (format === "eml") {
    const { parseEmail } = await import("../tools/email/parse.ts");
    const message = parseEmail(new Uint8Array(await blob.arrayBuffer()));
    const who = (a?: { name?: string; address: string }) => (a ? (a.name ? `${a.name} <${a.address}>` : a.address) : undefined);
    return {
      kind: "email",
      subject: message.subject,
      from: who(message.from),
      to: message.to.map((a) => who(a)!),
      date: message.headers.find((h) => h.name.toLowerCase() === "date")?.value,
      text: message.text,
      attachments: message.attachments.map((a) => a.name),
    };
  }
  if (format === "zip" || format === "epub") {
    const entries = readZip(new Uint8Array(await blob.arrayBuffer())).entries.filter((e) => !e.name.endsWith("/"));
    return { kind: "entries", names: entries.slice(0, MAX_ENTRIES).map((e) => ({ name: safeName(e.name), size: e.size })), total: entries.length };
  }
  if (format === "html" || format === "unknown") {
    const head = new Uint8Array(await blob.slice(0, MAX_CHARS * 4).arrayBuffer());
    if (format === "unknown" && !looksLikeText(head.subarray(0, 8 * 1024))) return { kind: "card" };
    return { kind: "text", text: decodeText(head), note: format === "html" ? "html" : undefined, mono: true };
  }
  return { kind: "card" };
}

function Card({ version, pdfFailed }: { version: Version; pdfFailed?: boolean }) {
  return (
    <div class="doc-card">
      <Icon name={fileIcon(version.format, false)} />
      <p class="doc-card-name">
        {version.format === "unknown" ? t("file.preview.unknown") : version.format.toUpperCase()} · {formatSize(version.blob.size)}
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

function SheetPreview({ version, format }: { version: Version; format: SheetFormat }) {
  const [book, setBook] = useState<Workbook | null | "failed">(null);
  const [index, setIndex] = useState(0);
  const [grid, setGrid] = useState<SheetGrid | null | "large" | "failed">(null);
  useEffect(() => {
    let alive = true;
    setBook(null);
    void (async () => {
      const next = await readWorkbook(new Uint8Array(await version.blob.arrayBuffer()), format);
      if (!alive) return;
      setBook(next && next.sheets.length ? next : "failed");
      if (next) setIndex(next.active);
    })().catch(() => alive && setBook("failed"));
    return () => {
      alive = false;
    };
  }, [version.blob]);
  useEffect(() => {
    if (!book || book === "failed") return;
    let alive = true;
    setGrid(null);
    book
      .read(index)
      .then((next) => alive && setGrid(next ?? "large"))
      .catch(() => alive && setGrid("failed"));
    return () => {
      alive = false;
    };
  }, [book, index]);
  if (book === "failed") return <Card version={version} />;
  if (!book) return <p class="hint doc-loading">{t("file.preview.loading")}</p>;
  const sheet = book.sheets[index];
  return (
    <>
      <p class="hint doc-note">
        {book.sheets.length > 1 && book.activeKnown ? `${t("file.preview.sheetActive")} ` : ""}
        {t("file.preview.sheetNote")}
      </p>
      {book.sheets.length > 1 ? (
        <fieldset class="segmented doc-sheet-tabs">
          <legend>{t("file.preview.sheets")}</legend>
          {book.sheets.map((s, i) => (
            <label key={i}>
              <input type="radio" name="doc-sheet" checked={i === index} onChange={() => setIndex(i)} />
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

function DocView({ doc, version }: { doc: Doc; version: Version }) {
  if (doc.kind === "card") return <Card version={version} />;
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

export function FilePreview({ version }: { version: Version }) {
  const [doc, setDoc] = useState<Doc | null>(null);
  const isPdf = version.format === "pdf" && !version.large;
  const sheet = isSheet(version.format) && !version.large ? version.format : null;
  useEffect(() => {
    if (isPdf || sheet) return;
    let alive = true;
    setDoc(null);
    load(version)
      .then((next) => alive && setDoc(next))
      .catch(() => alive && setDoc({ kind: "card" }));
    return () => {
      alive = false;
    };
  }, [version.blob, isPdf, sheet]);
  return (
    // 可以捲動的區塊要能用鍵盤捲（WCAG 2.1.1），所以可以聚焦、有名稱
    <section class="doc-preview" tabIndex={0} aria-label={t("file.preview.label")} data-testid="file-preview">
      {isPdf ? <PdfPreview version={version} /> : sheet ? <SheetPreview version={version} format={sheet} /> : doc ? <DocView doc={doc} version={version} /> : <p class="hint doc-loading">{t("file.preview.loading")}</p>}
    </section>
  );
}

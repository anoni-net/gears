import { useEffect, useRef, useState } from "preact/hooks";
import type { TrayFile } from "../core/tray.ts";
import { writeZip } from "../core/zip.ts";
import { list, t } from "../i18n/index.ts";
import { tray } from "../state.ts";
import { fileTools } from "../tools/index.ts";
import { outputName } from "./output-name.ts";
import { track } from "./analytics.ts";
import { useWorking } from "./working.ts";
import { StopButton } from "./StopButton.tsx";

// 暫存區有兩個以上的檔案時，一次清除全部的中繼資料、一次下載成一個壓縮檔。
// 壓縮檔裡的檔名跟單檔下載一樣不沿用原檔名，時間由 src/core/zip.ts 統一成 1980-01-01。

// 壓縮檔在記憶體裡組成，太大的檔案不放進去，請讀者個別下載
const MAX_ZIP = 512 * 1024 * 1024;

const strip = fileTools.find((tool) => tool.id === "strip-metadata")!;

function save(blob: Blob, name: string) {
  track("save", { how: "zip" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// 一次處理整個暫存區的狀態與動作。暫存區的下方（BatchActions）與視窗式外殼的「檔案」選單共用
export function useBatch(files: TrayFile[], busy: boolean) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ done: number; failed: string[]; stopped: boolean } | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [zipping, setZipping] = useState(false);
  useWorking(!!progress || zipping);
  // 清空暫存區之後，上一次的結果不再適用
  useEffect(() => {
    if (files.length) return;
    setResult(null);
    setSkipped([]);
  }, [files.length]);

  const pending = files.filter((f) => tray.needs(strip, f.versions.at(-1)!)).length;
  const working = busy || zipping || progress !== null;

  const stripAll = async () => {
    setResult(null);
    const outcome = await tray.applyAll(strip, (done, total) => setProgress({ done, total }));
    setProgress(null);
    setResult(outcome);
  };

  const downloadAll = async () => {
    setZipping(true);
    try {
      const entries = [];
      const left: string[] = [];
      let total = 0;
      for (const [i, file] of files.entries()) {
        const version = file.versions.at(-1)!;
        if (version.large || total + version.blob.size > MAX_ZIP) {
          left.push(file.name);
          continue;
        }
        total += version.blob.size;
        // 照片、影片與文件本身多半已經壓縮過，直接存放，不再壓縮一次
        entries.push({ name: outputName(file, i), data: new Uint8Array(await version.blob.arrayBuffer()), compress: false });
      }
      setSkipped(left);
      if (entries.length) save(new Blob([(await writeZip(entries)) as Uint8Array<ArrayBuffer>], { type: "application/zip" }), "gears.zip");
    } finally {
      setZipping(false);
    }
  };

  return { progress, result, skipped, zipping, pending, working, stripAll, downloadAll };
}

// keep：讀者在檢查收到的檔案（查證這類工具，或檔案都是從那一組加入的），中繼資料是查證的線索，
// 不放一次清除的按鈕。原本在查證的畫面上，最顯眼的按鈕是清除，跟讀者要保留證據的需求相反
export function BatchActions({ files, busy, keep }: { files: TrayFile[]; busy: boolean; keep: boolean }) {
  const { progress, result, skipped, zipping, pending, working, stripAll, downloadAll } = useBatch(files, busy);
  const strip = useRef<HTMLButtonElement>(null);
  if (files.length < 2) return null;

  return (
    <div class="batch" data-testid="batch">
      {keep ? null : (
        <button type="button" ref={strip} class={pending ? "primary" : ""} disabled={working || !pending} onClick={stripAll}>
          {pending ? t("batch.strip", { n: pending }) : t("batch.nothing")}
        </button>
      )}
      <StopButton active={progress !== null} focus={strip} batch />
      <button type="button" disabled={working} onClick={downloadAll}>
        {zipping ? t("batch.zipping") : t("batch.download")}
      </button>
      {progress ? (
        <p class="hint" role="status">
          {t("batch.progress", { done: progress.done, total: progress.total })}
        </p>
      ) : null}
      {result ? (
        <p class={result.failed.length ? "error" : result.stopped ? "hint" : "ok"} role="status">
          {result.stopped ? t("batch.stopped", { n: result.done }) : t("batch.done", { n: result.done })}
          {result.failed.length ? t("batch.failed", { names: list(result.failed) }) : null}
        </p>
      ) : null}
      {skipped.length ? (
        <p class="hint" role="status">
          {t("batch.skipped", { names: list(skipped) })}
        </p>
      ) : null}
      <p class="hint">{t("batch.note")}</p>
    </div>
  );
}

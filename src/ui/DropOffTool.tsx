import { useEffect, useRef, useState } from "preact/hooks";
import { getLocale, t, tDynamic } from "../i18n/index.ts";
import { routeUrl } from "../router.ts";
import { IS_ONION, ONION_HOST, SEND_ENDPOINT, SEND_URL } from "../site.ts";
import { encryptChecked } from "../tools/age/index.ts";
import { MAX_TOTAL, pack } from "../tools/drop-off/pack.ts";
import { type DropCode, DropError, dropLink, dropOff } from "../tools/drop-off/upload.ts";
import { type AgeKey, useAgeKey } from "./AgeKeyFields.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { Missing } from "./Missing.tsx";
import { PrivacyLink } from "./PrivacyLink.tsx";
import { ProgressBar } from "./ProgressBar.tsx";
import { track, trackFail } from "./analytics.ts";
import { callout } from "./callout.ts";
import { useTray } from "./hooks.ts";
import { EmptyTrayPicker, size, useOutgoing, useWakeLock } from "./transfer-ui.tsx";
import { useWorking } from "./working.ts";

// 寄放檔案（anoni-net/gears#272）：對方不會同時在線上時，把加密過的檔案交給社群的 Send 保管，對方之後用連結下載。
// 上傳的協定在 src/tools/drop-off/。連結與密語只顯示在畫面上，不寫進任何儲存空間：連結裡有金鑰，裝置被檢查時
// 不該留著寄放過什麼的紀錄。

const DOWNLOADS = [1, 3, 10] as const;
const KEEP = [3600, 86400, 604800] as const; // 1 小時、1 天、7 天，Send 的上限是 7 天

// 對方要怎麼打開：用密語、用私鑰、原本就是 .age 檔（用他們約好的方式），或沒有另外加密
type Lock = "passphrase" | "recipients" | "already" | "none";

interface Done {
  link: string;
  onion: string;
  lock: Lock;
  passphrase: string;
  downloads: number;
  until: string;
}

type Phase = { kind: "idle" } | { kind: "encrypting" } | { kind: "uploading"; sent: number; total: number } | { kind: "done"; done: Done } | { kind: "error"; reason: DropCode | "encrypt" };

const untilText = (seconds: number) =>
  new Date(Date.now() + seconds * 1000).toLocaleString(getLocale(), { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });

export function DropOffTool() {
  const state = useTray();
  const out = useOutgoing(state);
  const age = useAgeKey();
  const [encrypts, setEncrypts] = useState(true);
  const [downloads, setDownloads] = useState<number>(DOWNLOADS[0]);
  const [keep, setKeep] = useState<number>(KEEP[1]);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const abort = useRef<AbortController | null>(null);
  const working = phase.kind === "encrypting" || phase.kind === "uploading";
  useWorking(working);
  useWakeLock(working);
  // 換到別的工具時停止上傳。沒有傳完的檔案，Send 不會留下
  useEffect(() => () => abort.current?.abort(), []);

  const total = out.files.reduce((sum, f) => sum + f.versions.at(-1)!.blob.size, 0);
  const tooLarge = total > MAX_TOTAL;
  // 只有一個檔案、已經是 .age 時不再加密一次，對方才不必解密兩次
  const already = out.files.length === 1 && out.files[0]!.versions.at(-1)!.format === "age";
  const locks = encrypts && !already;
  const ready = out.files.length > 0 && !tooLarge && (!locks || !!age.key);

  const start = async () => {
    const key: AgeKey | null = locks ? age.key : null;
    const controller = new AbortController();
    abort.current = controller;
    const { signal } = controller;
    let encrypting = true;
    setPhase({ kind: "encrypting" });
    try {
      let { name, blob } = await pack(out.outgoing());
      if (key) {
        const sealed = await encryptChecked(new Uint8Array(await blob.arrayBuffer()), { ...key, armored: false });
        name = `${name}.age`;
        blob = new Blob([sealed as Uint8Array<ArrayBuffer>]);
      }
      encrypting = false;
      if (signal.aborted) throw new DropError("cancelled");
      setPhase({ kind: "uploading", sent: 0, total: blob.size });
      const dropped = await dropOff(blob, name, {
        endpoint: SEND_ENDPOINT,
        downloads,
        seconds: keep,
        signal,
        onProgress: (sent, all) => setPhase({ kind: "uploading", sent, total: all }),
      });
      track("tool-done", { tool: "drop-off" });
      setPhase({
        kind: "done",
        done: {
          link: dropLink(SEND_URL, dropped),
          // 兩個網址後面是同一個 Send，沒有設 Send 的密碼時互通。onion 版不給一般版的網址（scripts/check-site.mjs）
          onion: IS_ONION ? "" : dropLink(`http://send.${ONION_HOST}/`, dropped),
          lock: already ? "already" : !key ? "none" : "passphrase" in key ? "passphrase" : "recipients",
          passphrase: key && "passphrase" in key ? key.passphrase : "",
          downloads,
          until: untilText(keep),
        },
      });
    } catch (error) {
      const reason = encrypting ? "encrypt" : error instanceof DropError ? error.code : "server";
      if (reason === "cancelled" || signal.aborted) return setPhase({ kind: "idle" });
      trackFail("drop-off", reason === "connect" || reason === "closed" ? "network" : reason === "too-large" ? "too-large" : "other");
      setPhase({ kind: "error", reason });
    }
  };

  if (phase.kind === "done") return <Result {...phase.done} onAgain={() => setPhase({ kind: "idle" })} />;

  if (working)
    return (
      <div class="drop-off" aria-busy="true">
        <p role="status" data-testid="drop-off-status">
          {phase.kind === "uploading" ? t("dropOff.uploading", { done: size(phase.sent), total: size(phase.total) }) : t("dropOff.preparing")}
        </p>
        <ProgressBar label={t("dropOff.progress")} value={phase.kind === "uploading" ? phase.sent / Math.max(1, phase.total) : null} />
        <div class="buttons action-bar">
          <button type="button" onClick={() => abort.current?.abort()}>
            {t("common.cancel")}
          </button>
        </div>
      </div>
    );

  if (!state.files.length)
    return (
      <div class="drop-off">
        <EmptyTrayPicker note={t("dropOff.emptyTray")} />
        <Notes />
      </div>
    );

  return (
    <div class="drop-off">
      {out.picker}
      {tooLarge ? (
        <p class="error" role="alert">
          {t("dropOff.tooLarge", { max: size(MAX_TOTAL), total: size(total) })}
        </p>
      ) : null}

      {already ? (
        <p class="hint" data-testid="drop-off-already">
          {t("dropOff.already")}
        </p>
      ) : (
        <>
          <label class="check">
            <input type="checkbox" checked={encrypts} onChange={(e) => setEncrypts(e.currentTarget.checked)} data-testid="drop-off-encrypt" />
            {t("dropOff.encrypt")}
          </label>
          <p class="hint">{t(encrypts ? "dropOff.encryptNote" : "dropOff.plainNote")}</p>
          {encrypts ? age.fields : null}
        </>
      )}

      <fieldset class="segmented">
        <legend>{t("dropOff.downloads")}</legend>
        {DOWNLOADS.map((n) => (
          <label key={n}>
            <input type="radio" name="drop-off-downloads" checked={downloads === n} onChange={() => setDownloads(n)} />
            {String(n)}
          </label>
        ))}
      </fieldset>
      <fieldset class="segmented">
        <legend>{t("dropOff.keep")}</legend>
        {KEEP.map((seconds) => (
          <label key={seconds}>
            <input type="radio" name="drop-off-keep" checked={keep === seconds} onChange={() => setKeep(seconds)} />
            {tDynamic(`dropOff.keep.${seconds}`)}
          </label>
        ))}
      </fieldset>

      <div class="buttons action-bar">
        <button type="button" class="primary" disabled={!ready} onClick={() => void start()}>
          {t("dropOff.start")}
        </button>
      </div>
      <Missing items={[!out.files.length && t("transfer.pick"), locks && age.missing]} />
      {phase.kind === "error" ? (
        <p class="error" role="alert">
          {tDynamic(`dropOff.error.${phase.reason}`)}
        </p>
      ) : null}
      <Notes />
    </div>
  );
}

function Notes() {
  return (
    <p class="hint" data-testid="drop-off-notes">
      {t(IS_ONION ? "dropOff.noteOnion" : "dropOff.note")} <PrivacyLink section="drop-off" />
    </p>
  );
}

function Result({ link, onion, lock, passphrase, downloads, until, onAgain }: Done & { onAgain(): void }) {
  const decryptUrl = new URL(routeUrl("decrypt"), location.origin).href;
  // 可以整段貼給對方的說明，不含密語
  const message = [
    t("dropOff.message", { link, n: downloads, until }),
    lock === "none" ? "" : tDynamic(`dropOff.message.${lock}`, { url: decryptUrl }),
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <div class="drop-off" data-testid="drop-off-done">
      <div class={callout("ok")} role="status">
        <p>{t("dropOff.done", { n: downloads, until })}</p>
      </div>
      <LinkBox id="drop-off-link" label={t("dropOff.link")} value={link}>
        <CopyButton text={link} label={t("dropOff.copyLink")} primary />
        <CopyButton text={message} label={t("dropOff.copyMessage")} />
      </LinkBox>
      {onion ? (
        <details>
          <summary>{t("dropOff.onionLink")}</summary>
          <LinkBox id="drop-off-onion-link" label={t("dropOff.onionLink")} value={onion}>
            <CopyButton text={onion} label={t("dropOff.copyLink")} />
          </LinkBox>
        </details>
      ) : null}
      {lock === "passphrase" ? (
        <LinkBox id="drop-off-passphrase" label={t("dropOff.passphrase")} value={passphrase}>
          <CopyButton text={passphrase} label={t("dropOff.copyPassphrase")} />
        </LinkBox>
      ) : null}
      <div class={callout(lock === "none" ? "warn" : "info")}>
        <p>{tDynamic(`dropOff.next.${lock}`)}</p>
        <p>{t("dropOff.leave")}</p>
      </div>
      <p class="hint">{t("dropOff.undo")}</p>
      <div class="buttons">
        <button type="button" onClick={onAgain}>
          {t("dropOff.again")}
        </button>
      </div>
    </div>
  );
}

function LinkBox({ id, label, value, children }: { id: string; label: string; value: string; children: preact.ComponentChildren }) {
  return (
    <div class="remote-link">
      <label for={id}>{label}</label>
      <textarea id={id} readOnly rows={2} value={value} data-testid={id} />
      <div class="buttons">{children}</div>
    </div>
  );
}

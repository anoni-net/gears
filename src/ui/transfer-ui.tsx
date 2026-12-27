// 面對面傳送與遠端傳送共用的畫面：選要送出的檔案、介紹 Send、檔案大小、傳送時不讓螢幕關掉。

import { useEffect, useRef, useState } from "preact/hooks";
import type { TrayFile, TrayState } from "../core/tray.ts";
import { t } from "../i18n/index.ts";
import { IS_ONION, SEND_URL } from "../site.ts";
import { tray } from "../state.ts";
import { Icon } from "./Icon.tsx";
import { outputName } from "./output-name.ts";

// 暫存區是空的時候，工具裡自己放一個「選擇檔案」。手機上的工具頁會把空的暫存區收起來（styles.css 的 .tray.compact），
// 只靠暫存區的話，手機上沒有地方可以選檔案。選好的檔案以「安全地傳送」的目的放進暫存區，跟查證的做法相同
export function EmptyTrayPicker({ note }: { note: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <p class="hint">{note}</p>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="transfer-input"
        onChange={(e) => {
          const el = e.currentTarget;
          void tray.add([...(el.files ?? [])], null, "send");
          el.value = "";
        }}
      />
      <div class="buttons">
        <button type="button" class="pick-files" onClick={() => input.current?.click()}>
          <Icon name="file-upload-outline" />
          {t("tray.pick")}
        </button>
      </div>
    </>
  );
}

// 兩種傳送都要兩端同時在線，對方不會同時開著頁面時改用社群的 Send。保存期限與次數由 Send 的畫面說明。
// 從 onion 版寄放時，Send 給的下載連結也是 onion 網址，先寫明對方要用 Tor Browser
export function SendHint() {
  return (
    <p class="hint" data-testid="send-hint">
      {t(IS_ONION ? "transfer.send.onion" : "transfer.send.note")}{" "}
      <a href={SEND_URL} target="_blank" rel="noopener" data-testid="send-hint-link">
        {t("transfer.send.link")}
      </a>
    </p>
  );
}

export const size = (n: number) => (n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// 傳送的時候不讓螢幕關掉，手機鎖屏之後連線可能斷掉
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let alive = true;
    void navigator.wakeLock.request("screen").then((l) => (alive ? (lock = l) : void l.release()), () => {});
    return () => {
      alive = false;
      void lock?.release();
    };
  }, [active]);
}

// 要送出的檔案：預設全選，打開工具之後才加入暫存區的檔案也勾上（seen 記著已經處理過的檔案）。
// 檔名預設跟下載一樣改成 gears 加編號，原本的檔名常帶著日期或人名。傳給自己的其他裝置時可以保留
export function useOutgoing(state: TrayState) {
  const [picked, setPicked] = useState<Set<number>>(() => new Set(state.files.map((f) => f.id)));
  const seen = useRef(new Set(state.files.map((f) => f.id)));
  useEffect(() => {
    const added = state.files.filter((f) => !seen.current.has(f.id)).map((f) => f.id);
    if (!added.length) return;
    for (const id of added) seen.current.add(id);
    setPicked((s) => new Set([...s, ...added]));
  }, [state.files]);
  const [keepNames, setKeepNames] = useState(false);
  const nameOf = (f: TrayFile) => (keepNames ? f.name : outputName(f, state.files.indexOf(f)));
  const files = state.files.filter((f) => picked.has(f.id));
  const toggle = (id: number) => setPicked((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : new Set([...s, id])));
  return {
    files,
    outgoing: () => files.map((f) => ({ name: nameOf(f), blob: f.versions.at(-1)!.blob })),
    picker: (
      <>
        {/* 檔案放在有外框的清單裡，一個檔案一列、大小靠右。「保留原本的檔名」是設定，放在清單外面，
            不然看起來像是清單的最後一個檔案 */}
        <fieldset class="choices">
          <legend>{t("transfer.pick")}</legend>
          <div class="transfer-files" data-testid="transfer-files">
            {state.files.map((f) => (
              <label key={f.id} class="transfer-file">
                <input type="checkbox" checked={picked.has(f.id)} onChange={() => toggle(f.id)} />
                <span class="name">{nameOf(f)}</span>
                <span class="size">{size(f.versions.at(-1)!.blob.size)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label class="check transfer-option">
          <input type="checkbox" checked={keepNames} onChange={(e) => setKeepNames(e.currentTarget.checked)} data-testid="nearby-keep-names" />
          <span>
            {t("transfer.keepNames")}
            <small class="hint">{t("transfer.keepNamesNote")}</small>
          </span>
        </label>
      </>
    ),
  };
}

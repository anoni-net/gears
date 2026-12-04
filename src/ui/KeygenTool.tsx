import { useMemo, useState } from "preact/hooks";
import { t } from "../i18n/index.ts";
import { type KeyKind, generateKeyPair, isPostQuantum, keyFileText, keysAvailable } from "../tools/age/index.ts";
import { MARGIN, encodeQr, qrPath, qrPng, qrSvg } from "../tools/qrcode/index.ts";
import { CopyButton } from "./CopyButton.tsx";
import { track, trackFail } from "./analytics.ts";
import { type KeyPair, keygenSession } from "./keygen-session.ts";
import { saveBlob } from "./save.ts";
import type { CreateToolProps } from "./types.ts";

const KEY_FILE = "age-key.txt";

// 遮住的私鑰只留開頭到 bech32 的分隔字元 1：AGE-SECRET-KEY-1 或 AGE-SECRET-KEY-PQ-1
function maskIdentity(identity: string): string {
  return identity.slice(0, identity.indexOf("1") + 1) + "•".repeat(24);
}

// 公鑰的 QR code 直接畫在這裡，不跳到 QR code 產生器，免得離開之後找不回私鑰。
// 只給傳統的公鑰（約 60 個字元）：後量子的公鑰約 1,960 個字元，QR code 要到第 37 版
// （165 × 165 格），規格放得下，手機的相機很難從螢幕或印出來的紙上掃到，所以不提供
function RecipientQr({ recipient }: { recipient: string }) {
  const matrix = useMemo(() => encodeQr(recipient, "M"), [recipient]);
  const n = matrix.size + MARGIN * 2;
  return (
    <div class="key-qr">
      <svg class="qr-preview" role="img" aria-label={t("keygen.qrLabel")} viewBox={`0 0 ${n} ${n}`} shape-rendering="crispEdges">
        <rect width="100%" height="100%" fill="#fff" />
        <path d={qrPath(matrix)} fill="#000" />
      </svg>
      <div class="buttons">
        <button type="button" onClick={() => saveBlob(new Blob([qrPng(matrix) as Uint8Array<ArrayBuffer>], { type: "image/png" }), "age-public-key.png")}>
          {t("common.downloadPng")}
        </button>
        <button type="button" onClick={() => saveBlob(new Blob([qrSvg(matrix)], { type: "image/svg+xml" }), "age-public-key.svg")}>
          {t("common.downloadSvg")}
        </button>
      </div>
    </div>
  );
}

// 產生 age 的金鑰組，預設是後量子的金鑰，對方的工具比較舊時可以改選相容舊版。
// 私鑰預設遮住，按了才顯示。金鑰檔可以下載，也可以放進暫存區，
// 接著用密語加密之後再存。金鑰組存在 keygen-session，離開這個工具再回來還在。
export function KeygenTool({ onCreate }: CreateToolProps) {
  const [pair, setPairState] = useState<KeyPair | null>(keygenSession.get);
  const [kind, setKind] = useState<KeyKind>(() => (pair && !isPostQuantum(pair.recipient) ? "classic" : "pq"));
  const [shown, setShown] = useState(false);
  const [qr, setQr] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const available = keysAvailable();

  const generate = async () => {
    setFailed(false);
    setBusy(true);
    try {
      const { identity, recipient } = await generateKeyPair(kind);
      const next = { identity, recipient, file: keyFileText(identity, recipient, new Date()) };
      keygenSession.set(next);
      setPairState(next);
      setShown(false);
      setQr(false);
      track("tool-done", { tool: "age-keygen" });
    } catch {
      trackFail("age-keygen", "other");
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const keyFile = () => new File([pair!.file], KEY_FILE, { type: "text/plain" });
  const pq = pair ? isPostQuantum(pair.recipient) : false;

  return (
    <div class="keygen">
      <p class="hint">{t("keygen.intro")}</p>
      {!available ? (
        <p class="callout danger" role="alert">
          {t("age.needsHttps")}
        </p>
      ) : null}
      <fieldset class="choices" disabled={!available || busy}>
        <legend>{t("keygen.kind")}</legend>
        {(["pq", "classic"] as const).map((k) => (
          <label class="check" key={k}>
            <input type="radio" name="keygen-kind" checked={kind === k} onChange={() => setKind(k)} />
            <span>
              {t(k === "pq" ? "keygen.kind.pq" : "keygen.kind.classic")}
              <small>{t(k === "pq" ? "keygen.kind.pqNote" : "keygen.kind.classicNote")}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <div class="buttons">
        <button type="button" class={pair ? "" : "primary"} disabled={!available || busy} onClick={generate}>
          {busy ? t("common.working") : pair ? t("keygen.again") : t("keygen.generate")}
        </button>
      </div>
      {failed ? (
        <p class="error" role="alert">
          {t("keygen.failed")}
        </p>
      ) : null}
      {pair ? <p class="hint">{t("keygen.againNote")}</p> : null}

      {pair ? (
        <>
          <section aria-labelledby="recipient-title">
            <h3 id="recipient-title">{t("keygen.recipient")}</h3>
            <p class="hint">{t("keygen.recipientNote")}</p>
            {/* 後量子的公鑰約 1,960 個字元，限制高度、可以捲動（鍵盤也捲得到），私鑰與下載金鑰檔不會被推到很下面 */}
            <output class={pq ? "secret key long" : "secret key"} data-testid="recipient" tabIndex={pq ? 0 : undefined}>
              {pair.recipient}
            </output>
            <div class="buttons">
              <CopyButton text={pair.recipient} label={t("keygen.copyRecipient")} />
              {pq ? null : (
                <button type="button" aria-expanded={qr} onClick={() => setQr((v) => !v)}>
                  {qr ? t("keygen.hideQr") : t("keygen.toQr")}
                </button>
              )}
            </div>
            {pq ? <p class="hint">{t("keygen.noQr")}</p> : null}
            {qr && !pq ? <RecipientQr recipient={pair.recipient} /> : null}
          </section>

          <section aria-labelledby="identity-title">
            <h3 id="identity-title">{t("keygen.identity")}</h3>
            <p class="callout warn">{t("keygen.identityNote")}</p>
            <output class="secret key" data-testid="identity">
              {shown ? pair.identity : maskIdentity(pair.identity)}
            </output>
            <div class="buttons">
              <button type="button" onClick={() => setShown((v) => !v)}>
                {shown ? t("keygen.hide") : t("keygen.show")}
              </button>
              <CopyButton text={pair.identity} label={t("keygen.copyIdentity")} primary={false} onCopied={keygenSession.markSaved} />
            </div>
            <div class="buttons">
              <button
                type="button"
                class="primary"
                onClick={() => {
                  saveBlob(keyFile(), KEY_FILE);
                  keygenSession.markSaved();
                }}
              >
                {t("keygen.download")}
              </button>
              <button
                type="button"
                onClick={() => {
                  keygenSession.markSaved();
                  onCreate(keyFile());
                }}
              >
                {t("keygen.toTray")}
              </button>
            </div>
            <p class="hint">{t("keygen.saveNote")}</p>
          </section>
        </>
      ) : null}
    </div>
  );
}

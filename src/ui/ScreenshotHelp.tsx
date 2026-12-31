import { t, tDynamic } from "../i18n/index.ts";
import { navigate } from "../router.ts";
import { callout } from "./callout.ts";

// 影片的關鍵影格，還沒選檔案時的說明：手邊只有截圖、沒有影片檔的讀者怎麼找出處。從搜尋引擎進來的人多半搜
// 「以图搜视频」，用手機、只有一張截圖，而這個工具要先有影片檔。只寫做法，不連到任何搜尋服務，用哪一個由讀者決定。
// 建置時寫進 HTML 的內容也有這一段（src/static-content.ts）
//
// 在這一頁選了圖片時，檔案畫面上方也放這一段（src/ui/FileView.tsx），開頭改成說明這是圖片、挑畫面要有影片檔。
// onRedact 直接用選好的那張圖打開遮蔽，遮蔽不支援的格式不傳，就不顯示按鈕
export const SCREENSHOT_STEPS = [1, 2, 3] as const;

export function ScreenshotHelp({ picked = false, onRedact }: { picked?: boolean; onRedact?(): void }) {
  const redact = picked ? onRedact : () => navigate("redact");
  return (
    <section class={picked ? `${callout()} file-help` : callout()} aria-labelledby="screenshot-help" data-testid="screenshot-help">
      <h2 id="screenshot-help">{t(picked ? "frames.shot.picked.title" : "frames.shot.title")}</h2>
      <p>{t(picked ? "frames.shot.picked.intro" : "frames.shot.intro")}</p>
      <ol>
        {SCREENSHOT_STEPS.map((n) => (
          <li key={n}>{tDynamic(`frames.shot.${n}`)}</li>
        ))}
      </ol>
      <p>{t("frames.shot.note")}</p>
      {redact ? (
        <div class="buttons">
          <button type="button" onClick={redact}>
            {t("frames.shot.redact")}
          </button>
        </div>
      ) : null}
    </section>
  );
}

import { t, tDynamic } from "../i18n/index.ts";
import { navigate } from "../router.ts";
import { callout } from "./callout.ts";

// 影片的關鍵影格，還沒選檔案時的說明：手邊只有截圖、沒有影片檔的讀者怎麼找出處。從搜尋引擎進來的人多半搜
// 「以图搜视频」，用手機、只有一張截圖，而這個工具要先有影片檔。只寫做法，不連到任何搜尋服務，用哪一個由讀者決定。
// 建置時寫進 HTML 的內容也有這一段（src/static-content.ts）
export const SCREENSHOT_STEPS = [1, 2, 3] as const;

export function ScreenshotHelp() {
  return (
    <section class={callout()} aria-labelledby="screenshot-help" data-testid="screenshot-help">
      <h2 id="screenshot-help">{t("frames.shot.title")}</h2>
      <p>{t("frames.shot.intro")}</p>
      <ol>
        {SCREENSHOT_STEPS.map((n) => (
          <li key={n}>{tDynamic(`frames.shot.${n}`)}</li>
        ))}
      </ol>
      <p>{t("frames.shot.note")}</p>
      <div class="buttons">
        <button type="button" onClick={() => navigate("redact")}>
          {t("frames.shot.redact")}
        </button>
      </div>
    </section>
  );
}

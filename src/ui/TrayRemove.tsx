import type { ComponentChildren } from "preact";
import type { TrayFile } from "../core/tray.ts";
import { t } from "../i18n/index.ts";
import { tray } from "../state.ts";
import { useArmed } from "./hooks.ts";

// 暫存區每個檔案的移除按鈕（原本的暫存區與視窗式外殼的側邊欄共用）。移除之後沒有辦法復原，
// 檔案只在記憶體裡，跟清空暫存區一樣：第一次按下變成紅底的「再按一次移除」，4 秒內再按才移除。
// 名稱用 aria-label 帶著檔名，讀螢幕軟體分得出是哪一個。檔名不放進文字節點，
// 其他地方照檔名找暫存區的項目時才不會多找到一個。確認的提示另外放在按鈕旁的 aria-live 裡，按下之後唸得到
export function TrayRemove({ file, class: cls, children }: { file: TrayFile; class: string; children: ComponentChildren }) {
  const [armed, setArmed] = useArmed();
  return (
    <>
      <button
        type="button"
        class={armed ? `${cls} armed` : cls}
        aria-label={`${t(armed ? "tray.removeConfirm" : "tray.remove")}：${file.name}`}
        onClick={() => {
          if (!armed) return setArmed(true);
          setArmed(false);
          tray.remove(file.id);
        }}
        onBlur={() => setArmed(false)}
      >
        <span aria-hidden="true">{armed ? t("tray.removeConfirm") : children}</span>
      </button>
      <span class="visually-hidden" aria-live="polite">
        {armed ? t("tray.removeConfirm") : ""}
      </span>
    </>
  );
}

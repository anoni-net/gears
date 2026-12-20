import { useEffect, useLayoutEffect, useMemo, useState } from "preact/hooks";
import type { TrayState } from "../core/tray.ts";
import { tray } from "../state.ts";

// 畫面畫好的當下就訂閱（useLayoutEffect）。原本用 useEffect，Preact 在畫面更新之後才由計時器執行它，
// 電腦忙的時候讀者已經選好檔案、暫存區有了變動，這個元件卻還沒訂閱，畫面一直停在空的暫存區。
// 訂閱之前狀態已經換過的話（畫面用的是換之前的那一份），補畫一次
export function useTray(): TrayState {
  const [, setTick] = useState(0);
  const state = tray.get();
  useLayoutEffect(() => {
    const update = () => setTick((n) => n + 1);
    const off = tray.subscribe(update);
    if (tray.get() !== state) update();
    return off;
  }, []);
  return state;
}

// 預覽用的 blob: 網址，元件卸下或檔案換掉時立刻收回。
//
// SVG 改用 data: 網址。blob: 網址的文件屬於這個網站，讀者對預覽圖按右鍵「在新分頁開啟圖片」時，
// SVG 會被當成 anoni.net 的文件打開。data: 網址打開時沒有自己的網站，碰不到這裡的任何資料
export function useObjectUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) {
      setUrl(undefined);
      return;
    }
    if (blob.type === "image/svg+xml") {
      let live = true;
      setUrl(undefined);
      const reader = new FileReader();
      reader.onload = () => {
        if (live && typeof reader.result === "string") setUrl(reader.result);
      };
      reader.readAsDataURL(blob);
      return () => {
        live = false;
        reader.abort();
      };
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

// 下載連結的 blob: 網址一律是 application/octet-stream。連結留在畫面上，讀者可能按中鍵或右鍵
// 另開分頁，HTML 與 SVG 帶著原本的類型時會被當成這個網站的網頁打開
export function useDownloadUrl(blob: Blob | undefined): string | undefined {
  const download = useMemo(() => (blob ? new Blob([blob], { type: "application/octet-stream" }) : undefined), [blob]);
  return useObjectUrl(download);
}

// 寬螢幕：工作台分成左右兩欄的寬度，跟 styles.css 的 @media (min-width: 52rem) 同一個數字。
// 工具以外的頁面只在寬螢幕顯示左欄（src/ui/PageAside.tsx），已下載的模型的儲存空間依這個決定放在左欄
// 還是頁面本身，同一段文字只出現在一個地方
export const WIDE = "(min-width: 52rem)";

export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof matchMedia !== "undefined" && matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

// 會放掉檔案、沒有辦法復原的按鈕（清空暫存區、移除暫存區的一個檔案）：第一次按下只是確認，
// 4 秒內再按一次才執行，時間到或焦點離開時取消
export function useArmed(ms = 4000): [boolean, (on: boolean) => void] {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), ms);
    return () => clearTimeout(id);
  }, [armed, ms]);
  return [armed, setArmed];
}

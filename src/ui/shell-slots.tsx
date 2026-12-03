import { type ComponentChildren, createContext, createPortal } from "preact";
import { useContext } from "preact/hooks";

// 視窗式外殼的版位（試做，src/ui/shell/）。工具只負責填內容、不決定版面：
// 外殼開著時，內容用 portal 送到外殼的工具列或檢閱器，沒有外殼時照原本的位置排出來，
// 手機與窄螢幕的版面不受影響。同一個版位一次只交給一個元件
// "none" 不送到任何地方，照原位排出，讓呼叫端依條件切換版位時不必拆成兩段 JSX
export type SlotName = "head" | "inspectorTitle" | "inspector" | "none";

export const ShellSlots = createContext<Partial<Record<SlotName, HTMLElement>> | null>(null);

export const useShellSlots = () => useContext(ShellSlots);

export function Slot({ name, children }: { name: SlotName; children: ComponentChildren }) {
  const slots = useContext(ShellSlots);
  const target = name === "none" ? undefined : slots?.[name];
  return target ? createPortal(<>{children}</>, target) : <>{children}</>;
}

// 編輯畫面在外殼裡分成兩塊：stage 是中間要操作的畫布（圖、頁面、影格），before 與 side 一起放進
// 檢閱器（說明、選項、動作列）。沒有外殼時照 before、stage、side 的順序排出來，跟原本的版面相同。
// doc 是中間要讀的文字（逐字稿、檢查結果），排成一頁文件，不用看圖的灰底。sideFirst 讓檢閱器先排 side：
// 逐字稿轉完之後，下載與整理排在一長串語言與模型的選項前面
type SplitProps = { name: string; stage: ComponentChildren; side: ComponentChildren; before?: ComponentChildren; doc?: boolean; sideFirst?: boolean };
export function ShellSplit({ name, stage, side, before, doc, sideFirst }: SplitProps) {
  const inShell = !!useContext(ShellSlots);
  if (!inShell)
    return (
      <div class={name}>
        {before}
        {stage}
        {side}
      </div>
    );
  return (
    <div class={`${name} in-shell sh-split${doc ? " sh-doc" : ""}`}>
      <div class="sh-stage">{stage}</div>
      <Slot name="inspector">
        <div class="sh-side">
          {sideFirst ? side : before}
          {sideFirst ? before : side}
        </div>
      </Slot>
    </div>
  );
}

// 開關：網址帶 ?shell=app 打開、?shell=off 關掉，記在這個分頁的 sessionStorage，換頁與重新整理之後還在
const KEY = "gears-shell";
export const shellEnabled = (() => {
  try {
    const value = new URLSearchParams(location.search).get("shell");
    if (value === "app") sessionStorage.setItem(KEY, "1");
    if (value === "off") sessionStorage.removeItem(KEY);
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return new URLSearchParams(location.search).get("shell") === "app";
  }
})();

// 外殼從這個寬度起用，窄於它照原本的版面。Tor Browser 的視窗寬度常取整成 1000
export const SHELL_WIDE = "(min-width: 60rem)";

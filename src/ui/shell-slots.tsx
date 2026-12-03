import { type ComponentChildren, createContext, createPortal } from "preact";
import { useContext } from "preact/hooks";

// 視窗式外殼的版位（試做，src/ui/shell/）。工具只負責填內容、不決定版面：
// 外殼開著時，內容用 portal 送到外殼的工具列或檢閱器，沒有外殼時照原本的位置排出來，
// 手機與窄螢幕的版面不受影響。同一個版位一次只交給一個元件
export type SlotName = "head" | "inspectorTitle" | "inspector";

export const ShellSlots = createContext<Partial<Record<SlotName, HTMLElement>> | null>(null);

export const useShellSlots = () => useContext(ShellSlots);

export function Slot({ name, children }: { name: SlotName; children: ComponentChildren }) {
  const target = useContext(ShellSlots)?.[name];
  return target ? createPortal(<>{children}</>, target) : <>{children}</>;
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

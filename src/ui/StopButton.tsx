import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { tray } from "../state.ts";
import { t } from "../i18n/index.ts";
import { useTray } from "./hooks.ts";

// 清除在 Worker 裡執行時的「停止」（src/core/tray.ts 的 stop）。active 是這個位置發起的處理，
// 同一個畫面上只有發起的那一處出現。處理超過一秒半才出現，很快就做完的不會閃一下。
// 停下來之後按鈕消失，焦點移到 focus（通常是原本的動作按鈕，停下來之後才能再按）
const DELAY = 1500;

export function StopButton({ active, focus }: { active: boolean; focus?: RefObject<HTMLElement | null> }) {
  const { stoppable, busy } = useTray();
  const on = active && stoppable;
  const [shown, setShown] = useState(false);
  const pressed = useRef(false);
  useEffect(() => {
    if (!on) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), DELAY);
    return () => clearTimeout(timer);
  }, [on]);
  useEffect(() => {
    if (busy || !pressed.current) return;
    pressed.current = false;
    focus?.current?.focus();
  }, [busy]);
  if (!shown) return null;
  return (
    <button
      type="button"
      data-testid="stop"
      onClick={() => {
        pressed.current = true;
        tray.stop();
      }}
    >
      {t("common.stop")}
    </button>
  );
}

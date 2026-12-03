import { useEffect, useState } from "preact/hooks";

// 練習頁（src/ui/PracticePage.tsx）的狀態：哪幾項練習勾了做完，以及讀者有沒有從練習頁開始練習。
// 按「開始」會換到工具頁，練習頁的元件跟著卸載，所以狀態放在模組裡，不放在元件的 state。
//
// 同步一份到 sessionStorage（gears-practice）：換版本時頁面會重新載入，暫存區會帶過去，
// 只放在記憶體的話練習的記號會不見，之後處理、下載練習用的檔案又會被記進使用統計。
// sessionStorage 關掉分頁就清空，不用 localStorage：裝置上留著一份完成紀錄，裝置被檢查時本身就需要解釋（#259）。
// 私密瀏覽存不進去時只放在記憶體

const KEY = "gears-practice";

export interface Saved {
  active: boolean; // 從練習頁按過「開始」或「改用範例」，之後到關掉分頁都不記使用統計
  done: string[]; // 勾了做完的練習
}

// sessionStorage 裡存的內容，格式不對或讀不到時當成沒有練習過
export function parseSaved(raw: string | null): Saved {
  try {
    if (raw) {
      const value = JSON.parse(raw) as Partial<Saved>;
      return {
        active: value.active === true,
        done: Array.isArray(value.done) ? value.done.filter((id): id is string => typeof id === "string") : [],
      };
    }
  } catch {
    // 讀不到就當成沒有練習過
  }
  return { active: false, done: [] };
}

function load(): Saved {
  try {
    return parseSaved(typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(KEY));
  } catch {
    return parseSaved(null);
  }
}

let state: Saved = load();
const listeners = new Set<() => void>();

function update(next: Saved) {
  state = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // 私密瀏覽或關掉儲存空間時只留在記憶體
  }
  for (const listener of listeners) listener();
}

export const practicing = () => state.active;
export const doneTasks = (): readonly string[] => state.done;

export function startPractice() {
  if (!state.active) update({ ...state, active: true });
}

export function setDone(id: string, done: boolean) {
  const rest = state.done.filter((d) => d !== id);
  update({ ...state, done: done ? [...rest, id] : rest });
}

export function subscribePractice(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePracticeDone(): readonly string[] {
  const [done, setDoneState] = useState(doneTasks);
  useEffect(() => subscribePractice(() => setDoneState(doneTasks())), []);
  return done;
}

// 使用統計要不要先停下來（src/state.ts 的 setSampleGate）：暫存區有範例檔，或讀者正在練習。
// 練習用的是讀者當場拍的照片與截圖，照片是真的，但不是在處理要交出去的檔案，比照範例不記（#259）
export const statsPaused = (files: readonly { sample?: boolean }[], practice: boolean) => practice || files.some((f) => f.sample);

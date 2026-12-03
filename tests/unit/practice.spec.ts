import { expect, test } from "@playwright/test";
import { doneTasks, parseSaved, practicing, setDone, startPractice, statsPaused } from "../../src/ui/practice-state.ts";

// 練習頁（src/ui/PracticePage.tsx，#259）：從練習頁開始之後不記使用統計，勾選的進度只留在這個分頁

test("暫存區有範例檔，或讀者從練習頁開始練習時，使用統計先停下來", () => {
  expect(statsPaused([], false)).toBe(false);
  expect(statsPaused([{}, { sample: false }], false)).toBe(false);
  expect(statsPaused([{}, { sample: true }], false)).toBe(true);
  // 練習用的是讀者自己當場拍的照片，檔案沒有標成範例，照樣不記
  expect(statsPaused([{}], true)).toBe(true);
  expect(statsPaused([], true)).toBe(true);
});

test("按下開始之後一直算在練習中，勾選可以取消", () => {
  expect(practicing()).toBe(false);
  startPractice();
  expect(practicing()).toBe(true);
  setDone("photo", true);
  setDone("screenshot", true);
  setDone("photo", true);
  expect(doneTasks()).toEqual(["screenshot", "photo"]);
  setDone("screenshot", false);
  expect(doneTasks()).toEqual(["photo"]);
  // 取消勾選不會結束練習，關掉分頁才結束
  expect(practicing()).toBe(true);
});

test("重新載入之後從 sessionStorage 讀回，格式不對時當成沒有練習過", () => {
  expect(parseSaved(JSON.stringify({ active: true, done: ["photo"] }))).toEqual({ active: true, done: ["photo"] });
  expect(parseSaved(JSON.stringify({ active: "yes", done: ["photo", 3, null] }))).toEqual({ active: false, done: ["photo"] });
  expect(parseSaved("{")).toEqual({ active: false, done: [] });
  expect(parseSaved(null)).toEqual({ active: false, done: [] });
  expect(parseSaved(JSON.stringify({ done: "photo" }))).toEqual({ active: false, done: [] });
});

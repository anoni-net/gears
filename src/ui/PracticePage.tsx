import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { getLocale, t, tDynamic } from "../i18n/index.ts";
import { onRouteClick, routeUrl } from "../router.ts";
import { callout } from "./callout.ts";
import { IconCircle } from "./Icon.tsx";
import { startPractice, setDone, usePracticeDone } from "./practice-state.ts";
import { type PracticeTask, TASKS } from "./practice-tasks.ts";
import { FILE_SAMPLES, type FileSample } from "./samples.ts";
import { PAGE_META } from "./tool-meta.ts";

// 練習（/gears/practice/，#259）：把幾個工具串成三項練習，工作坊照著做，課後也能自己重做。
// 每一項寫出要做什麼與步驟，「打開…」換到工具頁（不打開選檔案的視窗，也不記 task 事件），
// 沒有手機或不想用自己的裝置時「改用範例…」放進範例檔。
//
// 讀者用的是當場拍的照片與截圖，按下「打開…」或「改用範例…」之後，到關掉分頁都不記使用統計
// （src/ui/practice-state.ts）。勾選的進度也只留在這個分頁。想留下完成感的話，印出紙本的勾選卡。
//
// 練習的清單在 src/ui/practice-tasks.ts

const sampleOf = (id: string) => FILE_SAMPLES.find((s) => s.id === id)!;
const steps = (task: PracticeTask) => Array.from({ length: task.steps }, (_, i) => tDynamic(`practice.${task.id}.step.${i + 1}`));

interface Props {
  onOpenSample(sample: FileSample, tool: string): Promise<void>;
  // 換到工具頁，先取消暫存區裡選取的檔案（src/app.tsx 的 openTool）。做完第一項按上一頁回來時，
  // 第一項的照片還選著，直接換頁的話會打開那張照片的檔案畫面，看不到工具頁的「選擇檔案」
  onOpenTool(tool: string): void;
}

export function PracticePage({ onOpenSample, onOpenTool }: Props) {
  const done = usePracticeDone();
  const [opening, setOpening] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const openSample = async (task: PracticeTask) => {
    startPractice();
    setOpening(task.id);
    setFailed(false);
    try {
      await onOpenSample(sampleOf(task.sample), task.tool);
    } catch {
      setFailed(true);
      setOpening(null);
    }
  };

  return (
    <section class="practice" aria-labelledby="practice-title" data-testid="practice">
      <h1 id="practice-title" class="tool-title">
        <IconCircle name={PAGE_META.practice.icon} cat={PAGE_META.practice.cat} />
        {t("practice.title")}
      </h1>
      <p>{t("practice.intro")}</p>
      <p class={callout("warn")}>{t("practice.ownFiles")}</p>
      <p class="hint">{t("practice.progressNote")}</p>
      <p class="hint" role="status" data-testid="practice-progress">
        {t("practice.progress", { n: done.length, total: TASKS.length })}
      </p>
      {failed ? (
        <p class="error" role="alert">
          {t("practice.failed")}
        </p>
      ) : null}

      {TASKS.map((task) => (
        <section key={task.id} class="practice-task" aria-labelledby={`practice-${task.id}`} data-testid={`practice-${task.id}`}>
          <h2 id={`practice-${task.id}`}>{tDynamic(`practice.${task.id}.title`)}</h2>
          <p class="hint">{tDynamic(`practice.${task.id}.meta`)}</p>
          <p>{tDynamic(`practice.${task.id}.why`)}</p>
          <ol>
            {steps(task).map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
          <p class={callout()}>{tDynamic(`practice.${task.id}.note`)}</p>
          <div class="buttons">
            <a class="button primary" href={routeUrl(task.tool)} onClick={(e) => onRouteClick(e, () => (startPractice(), onOpenTool(task.tool)))}>
              {t("practice.open", { tool: tDynamic(`tool.${task.tool}`) })}
            </a>
            <button type="button" onClick={() => void openSample(task)} disabled={opening !== null} data-sample={task.sample}>
              {opening === task.id ? t("app.loading") : tDynamic(`practice.${task.id}.sample`)}
            </button>
          </div>
          <label class="check">
            <input type="checkbox" checked={done.includes(task.id)} onChange={(e) => setDone(task.id, (e.currentTarget as HTMLInputElement).checked)} />
            <span>{t("practice.done", { title: tDynamic(`practice.${task.id}.title`) })}</span>
          </label>
        </section>
      ))}

      <section class="practice-task" aria-labelledby="practice-print">
        <h2 id="practice-print">{t("practice.print.title")}</h2>
        <p>{t("practice.print.body")}</p>
        <div class="buttons">
          <button type="button" onClick={() => print()} data-testid="practice-print-button">
            {t("practice.print.button")}
          </button>
        </div>
      </section>
      <PrintCard />
    </section>
  );
}

// 紙本的勾選卡：畫在 <body> 底下自己的容器裡，螢幕上不顯示，列印時只印它（styles.css 的 @media print）。
// 放在頁面的區塊裡的話，列印時要逐一藏掉頁首、暫存區、左欄與頁尾。卡片只有練習的名稱、步驟與空白的方框，
// 不印網址，onion 版也一樣。在頁尾換語系時重畫一次
function PrintCard() {
  const locale = getLocale();
  useEffect(() => {
    const host = document.createElement("div");
    host.className = "practice-card";
    host.dataset.testid = "practice-card";
    document.body.append(host);
    render(
      <>
        <p class="practice-card-title">{t("practice.card.title")}</p>
        <p>{t("practice.card.note")}</p>
        {TASKS.map((task) => (
          <div key={task.id} class="practice-card-task">
            <p class="practice-card-name">
              <span class="practice-box" aria-hidden="true" />
              {tDynamic(`practice.${task.id}.title`)}
            </p>
            <p class="practice-card-meta">{tDynamic(`practice.${task.id}.meta`)}</p>
            <ol>
              {steps(task).map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
          </div>
        ))}
      </>,
      host,
    );
    return () => {
      render(null, host);
      host.remove();
    };
  }, [locale]);
  return null;
}

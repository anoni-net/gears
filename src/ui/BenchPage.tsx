import { useEffect, useState } from "preact/hooks";
import { t } from "../i18n/index.ts";
import { IS_ONION } from "../site.ts";
import { COMMIT, VERSION } from "../version.ts";
import { type BenchEnv, probeEnv } from "./bench-env.ts";
import { type AsrRun, AsrBench, asrReport } from "./AsrBench.tsx";
import { BenchSubmit } from "./BenchSubmit.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { type LlmRun, LlmBench, llmReport } from "./LlmBench.tsx";
import { LocalLlmBench } from "./LocalLlmBench.tsx";
import { type OcrRun, OcrBench, ocrReport } from "./OcrBench.tsx";
import { type PiiRun, PiiBench, piiReport } from "./PiiBench.tsx";
import { useWorking } from "./working.ts";

// 裝置量測（實驗頁，/gears/bench/，#157）：在這台裝置的瀏覽器裡量 Gears 用到的模型要多久，
// 給社群收集手機、平板與舊電腦的數字（#144）。區塊各自執行，結果合成一份 JSON，參加的人確認過內容之後
// 送到社群的表單伺服器（src/ui/BenchSubmit.tsx），或複製下來。
// 原本只量語言模型，網址是 /gears/llm-bench/，舊網址不轉址。
// 入口在桌面最下面的使用者區，不進 sitemap。

// 結果的格式有變時加一，整理數字的人才分得出新舊。2 起多了個資辨識（pii），3 起多了逐字稿（asr）
const SCHEMA = 3;

export function BenchPage() {
  const [env, setEnv] = useState<BenchEnv | null>(null);
  const [busy, setBusy] = useState(false);
  const [ocr, setOcr] = useState<OcrRun[]>([]);
  const [llm, setLlm] = useState<LlmRun[]>([]);
  const [pii, setPii] = useState<PiiRun[]>([]);
  const [asr, setAsr] = useState<AsrRun[]>([]);
  useWorking(busy);

  useEffect(() => {
    void probeEnv().then(setEnv);
  }, []);

  const report = JSON.stringify(
    { schema: SCHEMA, version: VERSION, commit: COMMIT, env, userAgent: navigator.userAgent, ocr: ocrReport(ocr), pii: piiReport(pii), asr: asrReport(asr), llm: llmReport(llm) },
    null,
    2,
  );

  return (
    <section aria-labelledby="bench-title">
      <h1 id="bench-title" class="tool-title">
        {t("bench.title")}
      </h1>
      <p class="hint">{t("bench.pageIntro")}</p>
      <p class="hint" data-testid="bench-env">
        {env
          ? t("bench.env", {
              cores: env.cores,
              threads: env.isolated ? t("bench.isolated") : t("bench.notIsolated"),
              gpu: env.gpu ? `${env.gpu.vendor ?? ""} ${env.gpu.architecture ?? ""}`.trim() + (env.gpu.f16 ? " · f16" : "") + (env.gpu.fallback ? ` · ${t("bench.fallback")}` : "") : t("bench.noGpuShort"),
            }) + (env.memory ? t("bench.memory", { gb: env.memory }) : "")
          : t("bench.probing")}
      </p>
      {env && !env.secure ? (
        <p class="callout" data-testid="bench-insecure">
          {t("bench.insecure")}
        </p>
      ) : null}

      <OcrBench env={env} runs={ocr} setRuns={setOcr} busy={busy} setBusy={setBusy} />
      <PiiBench env={env} runs={pii} setRuns={setPii} busy={busy} setBusy={setBusy} />
      <AsrBench env={env} runs={asr} setRuns={setAsr} busy={busy} setBusy={setBusy} />
      <LlmBench env={env} runs={llm} setRuns={setLlm} busy={busy} setBusy={setBusy} />
      {/* 本機的語言模型（實驗）：連到這台電腦上的 LM Studio 這類程式，結果不放進下面的 JSON。
          onion 版不顯示：Tor Browser 不讓網頁連到本機，onion 版的 CSP 也沒有開 */}
      {IS_ONION ? null : <LocalLlmBench busy={busy} setBusy={setBusy} />}

      <section class="bench-section" aria-labelledby="bench-report-title">
        <h3 id="bench-report-title">{t("bench.report.title")}</h3>
        <p class="hint">{t("bench.report.hint")}</p>
        <div class="buttons">
          <CopyButton primary text={ocr.length || pii.length || asr.length || llm.length ? report : ""} label={t("bench.copy")} />
        </div>
        {ocr.length || pii.length || asr.length || llm.length ? (
          <details>
            <summary>{t("bench.report.show")}</summary>
            <pre class="bench-text" data-testid="bench-report">
              {report}
            </pre>
          </details>
        ) : null}
      </section>

      <BenchSubmit report={ocr.length || pii.length || asr.length || llm.length ? report : ""} disabled={busy} />
    </section>
  );
}

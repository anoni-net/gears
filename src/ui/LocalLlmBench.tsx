import { useEffect, useRef, useState } from "preact/hooks";
import { t, tDynamic } from "../i18n/index.ts";
import { SAMPLES } from "../tools/llm-bench/samples.ts";
import { DEFAULT_ENDPOINT, LOCAL_PORTS } from "../tools/local-llm/index.ts";
import { addedNumbers, missingFacts } from "../tools/writing-style/facts.ts";
import { FIXABLE, findHabits, fixHabits } from "../tools/writing-style/index.ts";
import type { LocalError, LocalReply, LocalRequest } from "./local-llm.worker.ts";
import workerUrl from "./local-llm.worker.ts?worker&url";
import { PrivacyLink } from "./PrivacyLink.tsx";

// 裝置量測（src/ui/BenchPage.tsx）的本機語言模型（實驗）：連到這台電腦上的 LM Studio、Ollama 或
// llama-server，用讀者自己載入的模型改寫範例文字，量測速度，也用寫作習慣檢查的規則看改寫有沒有
// 少了數字或引述。瀏覽器裡的語言模型受分頁的記憶體限制（research/gears-llm/），這裡看本機的程式
// 能不能補上。模型名稱是讀者自己的設定，結果不放進複製與送出的 JSON。onion 版不顯示（BenchPage）。

interface TextResult {
  index: number;
  input: string;
  firstToken: number;
  tokensPerSecond: number;
  total: number;
  tokens: number;
  usage: boolean;
  reasoning: number;
  output: string;
  missing: string[];
  added: string[];
  habitsLeft: number;
}

interface Run {
  id: number;
  model: string;
  texts: TextResult[];
  error?: string;
}

const manualHabits = (text: string) => findHabits(text).filter((h) => !FIXABLE.includes(h.code) && h.code !== "pii").length;
let workers = 0;
let runIds = 0;

function errorText(reason: LocalError, message: string, endpoint: string) {
  if (reason === "invalid" || reason === "remote") return tDynamic(`bench.local.error.${reason}`);
  if (reason === "port") return t("bench.local.error.port", { ports: LOCAL_PORTS.join(tDynamic("bench.sep")) });
  if (reason === "unreachable") return t("bench.local.error.unreachable", { endpoint });
  if (reason === "empty") return t("bench.local.error.empty");
  return t("bench.local.error.other", { message });
}

interface Props {
  busy: boolean;
  setBusy: (busy: boolean) => void;
}

export function LocalLlmBench({ busy, setBusy }: Props) {
  const [endpoint, setEndpoint] = useState(DEFAULT_ENDPOINT);
  const [models, setModels] = useState<string[] | null>(null);
  const [model, setModel] = useState("");
  const [custom, setCustom] = useState("");
  const [prefix, setPrefix] = useState(true);
  const [status, setStatus] = useState("");
  const [running, setRunning] = useState(false);
  const [runs, setRuns] = useState<Run[]>([]);
  const worker = useRef<Worker | null>(null);

  useEffect(() => () => worker.current?.terminate(), []);

  const open = (request: LocalRequest, onReply: (reply: LocalReply, finish: () => void) => void) => {
    const w = new Worker(`${workerUrl}?n=${++workers}`, { type: "module" });
    worker.current = w;
    setRunning(true);
    setBusy(true);
    const finish = () => {
      w.terminate();
      if (worker.current === w) worker.current = null;
      setRunning(false);
      setBusy(false);
    };
    w.onmessage = ({ data }: MessageEvent<LocalReply>) => onReply(data, finish);
    w.onerror = () => {
      setStatus(t("bench.local.error.other", { message: "worker" }));
      finish();
    };
    w.postMessage(request);
  };

  const connect = () => {
    setStatus(t("bench.local.connecting"));
    setModels(null);
    open({ type: "models", endpoint }, (data, finish) => {
      if (data.type === "models") {
        setModels(data.ids);
        setModel((current) => (data.ids.includes(current) ? current : (data.ids[0] ?? "")));
        setStatus(data.ids.length ? t("bench.local.connected", { n: data.ids.length }) : t("bench.local.noModels"));
        finish();
      } else if (data.type === "error") {
        setStatus(errorText(data.reason, data.message, endpoint));
        finish();
      }
    });
  };

  const start = () => {
    const originals = custom.trim() ? [custom.trim()] : SAMPLES;
    const texts = originals.map((text) => (prefix ? fixHabits(text) : text));
    const id = ++runIds;
    setRuns((all) => [...all, { id, model, texts: [] }]);
    const update = (change: (run: Run) => Partial<Run>) => setRuns((all) => all.map((r) => (r.id === id ? { ...r, ...change(r) } : r)));
    setStatus(t("bench.local.running", { i: 1, n: texts.length }));
    open({ type: "run", endpoint, model, texts }, (data, finish) => {
      if (data.type === "progress") setStatus(t("bench.local.progress", { i: data.index + 1, n: texts.length, chars: data.chars }));
      else if (data.type === "text") {
        const input = originals[data.index]!;
        const { type: _, ...rest } = data;
        update((r) => ({
          texts: [
            ...r.texts,
            {
              ...rest,
              input: texts[data.index]!,
              missing: missingFacts(input, data.output).map((f) => f.text),
              added: addedNumbers(input, data.output).map((f) => f.text),
              habitsLeft: manualHabits(data.output),
            },
          ],
        }));
      } else if (data.type === "done") {
        setStatus(t("bench.local.done"));
        finish();
      } else if (data.type === "error") {
        const message = errorText(data.reason, data.message, endpoint);
        update(() => ({ error: message }));
        setStatus(message);
        finish();
      }
    });
  };

  const stop = () => {
    worker.current?.terminate();
    worker.current = null;
    setRunning(false);
    setBusy(false);
    setStatus(t("bench.stopped"));
  };

  return (
    <section class="bench-section" aria-labelledby="bench-local-title" data-testid="bench-local">
      <h3 id="bench-local-title">{t("bench.local.title")}</h3>
      <p class="hint">{t("bench.local.intro")}</p>
      <p class="callout">{t("bench.local.setup")}</p>
      <p class="hint" data-testid="bench-local-privacy">
        {t("bench.local.privacy")} <PrivacyLink section="local" />
      </p>
      <label class="field">
        {t("bench.local.endpoint")}
        <input type="text" inputMode="url" spellcheck={false} autocomplete="off" value={endpoint} disabled={busy} onInput={(e) => setEndpoint(e.currentTarget.value)} />
      </label>
      <p class="hint">{t("bench.local.endpointHint", { endpoint: DEFAULT_ENDPOINT })}</p>
      <div class="buttons">
        <button type="button" disabled={busy || !endpoint.trim()} onClick={connect}>
          {t("bench.local.connect")}
        </button>
      </div>
      {models?.length ? (
        <fieldset class="choices" disabled={busy}>
          <legend>{t("bench.model")}</legend>
          {models.map((id) => (
            <label class="check" key={id}>
              <input type="radio" name="bench-local-model" checked={model === id} onChange={() => setModel(id)} />
              <span>{id}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {models?.length ? (
        <>
          <label class="field">
            {t("bench.custom")}
            <textarea rows={3} value={custom} disabled={busy} onInput={(e) => setCustom(e.currentTarget.value)} />
          </label>
          <p class="hint">{t("bench.local.customHint")}</p>
          <label class="check">
            <input type="checkbox" checked={prefix} disabled={busy} onChange={(e) => setPrefix(e.currentTarget.checked)} />
            <span>{t("bench.prefix")}</span>
          </label>
          <div class="buttons">
            {running ? (
              <button type="button" onClick={stop}>
                {t("bench.stop")}
              </button>
            ) : (
              <button type="button" class="primary" disabled={busy || !model} onClick={start}>
                {t("bench.local.start")}
              </button>
            )}
          </div>
        </>
      ) : running ? (
        <div class="buttons">
          <button type="button" onClick={stop}>
            {t("bench.stop")}
          </button>
        </div>
      ) : null}
      <p role="status" data-testid="bench-local-status">
        {status}
      </p>

      {runs.length ? (
        <div class="bench-results">
          <table data-testid="bench-local-table">
            <thead>
              <tr>
                <th>{t("bench.col.model")}</th>
                <th>{t("bench.col.text")}</th>
                <th>{t("bench.col.first")}</th>
                <th>{t("bench.col.speed")}</th>
                <th>{t("bench.col.total")}</th>
                <th>{t("bench.col.facts")}</th>
              </tr>
            </thead>
            <tbody>
              {runs.flatMap((run) =>
                !run.texts.length && run.error
                  ? [
                      <tr key={run.id}>
                        <td>{run.model}</td>
                        <td colSpan={5}>{run.error}</td>
                      </tr>,
                    ]
                  : run.texts.map((x) => (
                      <tr key={`${run.id}-${x.index}`}>
                        <td>
                          {run.model}
                          {x.reasoning ? <small>{t("bench.local.reasoning", { n: x.reasoning })}</small> : null}
                        </td>
                        <td>{x.index + 1}</td>
                        <td>{x.firstToken.toFixed(1)} s</td>
                        <td>
                          {x.tokensPerSecond ? x.tokensPerSecond.toFixed(1) : "—"}
                          {x.usage || !x.tokensPerSecond ? null : <small>{t("bench.local.chunks")}</small>}
                        </td>
                        <td>{x.total.toFixed(1)} s</td>
                        <td>
                          {x.missing.length || x.added.length
                            ? [
                                x.missing.length ? t("bench.missing", { items: x.missing.join(tDynamic("bench.sep")) }) : "",
                                x.added.length ? t("bench.added", { items: x.added.join(tDynamic("bench.sep")) }) : "",
                              ]
                                .filter(Boolean)
                                .join(tDynamic("bench.sep"))
                            : t("bench.factsOk")}
                        </td>
                      </tr>
                    )),
              )}
            </tbody>
          </table>
          {runs.map((run) =>
            run.texts.map((x) => (
              <details key={`${run.id}-${x.index}`}>
                <summary>{t("bench.outputTitle", { model: run.model, i: x.index + 1, left: x.habitsLeft })}</summary>
                <p class="hint">{t("bench.before")}</p>
                <p class="bench-text">{x.input}</p>
                <p class="hint">{t("bench.after")}</p>
                <p class="bench-text">{x.output}</p>
              </details>
            )),
          )}
        </div>
      ) : null}
    </section>
  );
}

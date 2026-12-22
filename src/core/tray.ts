import { type Format, MIME, sniff } from "./bytes.ts";
import { safeName } from "./filename.ts";
import { refineOoxml } from "./ooxml-macro.ts";
import { type Finding, InspectFailed, LARGE_FILE, type Report, type RunOptions, type Tool, ToolError } from "./tool.ts";

// 檔案暫存區。所有工具共用，每次處理產生一個新版本、原檔保留，可以退回上一步。
//
// 只放在這個分頁的記憶體裡，不寫進 localStorage、IndexedDB 或任何儲存空間。
// 關掉分頁就消失，「清空」把所有參照放掉，交給瀏覽器回收。換上新版本時由 service worker
// 在記憶體裡暫放一下，重新載入之後拿回來（snapshot、restore，見 src/ui/offline.ts）。

export interface Version {
  id: number;
  tool: string | null; // 產生這個版本的工具，null 是讀者加入的原檔
  blob: Blob;
  format: Format;
  findings: Finding[];
  report?: Report;
  large: boolean; // 太大、沒有整個讀進記憶體，只能交給支援大檔案的工具（見 LARGE_FILE）
  // 檢查沒有完成，findings 不完整，不代表沒有中繼資料：timeout 是解析太久被停下（見 Inspector），
  // error 是結構有問題讀不下去，unsupported 是用了不支援的寫法（加密）或超過能處理的大小
  unchecked?: Unchecked;
}

export type Unchecked = "timeout" | "error" | "unsupported";

export type Intent = "handover" | "send" | "check";

export interface TrayFile {
  id: number;
  name: string;
  addedAt: number; // 加入暫存區的時間（裝置的時鐘），查證紀錄裡記下來
  // 讀者加入檔案時在做的事：從哪一組的任務或工具加入（交出去之前、安全地傳送、檢查收到的），
  // 檔案畫面的工具列表把那一組排在前面。從桌面直接加入的沒有
  intent?: Intent;
  // 範例頁放進來的檔案（src/ui/SamplesPage.tsx），內容是假的，畫面上標出來，也不記使用統計
  sample?: boolean;

  versions: Version[];
}

// 換版本時交給 service worker 暫放的內容，只有資料與 Blob，可以用 postMessage 傳送
export interface TraySnapshot {
  files: TrayFile[];
  selected: number | null;
}

export interface TrayState {
  files: TrayFile[];
  selected: number | null;
  busy: boolean;
  stoppable: boolean; // 清除正在 Worker 裡執行，可以按「停止」
  failed: string[]; // 沒有辦法讀取的檔名，例如超過瀏覽器記憶體上限的檔案
}

// 處理完的檔案交出去之前先實際解碼一次，改壞的檔案不會出現在暫存區。
export type Verifier = (blob: Blob, format: Format) => Promise<void>;

type Listener = () => void;

export interface ReadResult {
  format: Format;
  findings: Finding[];
  large: boolean;
  unchecked?: Unchecked;
}

// 判斷格式並檢查找到的資訊。介面層傳入的版本在 Worker 裡執行（src/ui/parse-client.ts），
// 卡住時可以結束那個 Worker，不占住頁面。檢查沒有完成時丟出 InspectIncomplete，
// 其他錯誤代表 Worker 用不了（舊瀏覽器、腳本載入失敗），改在這裡檢查。
// 清空暫存區時 signal 中斷，結束那個 Worker、丟出 Stopped，不必等到逾時
export type Inspector = (blob: Blob, signal: AbortSignal) => Promise<ReadResult>;

// 清除交給 Worker 執行（src/ui/parse-client.ts）。讀者按「停止」時 signal 中斷，丟出 Stopped。
// Worker 用不了時丟出 WorkerUnavailable，改在頁面裡執行
export interface RunRequest {
  tool: string;
  blob: Blob;
  format: Format;
  large: boolean;
  options?: RunOptions;
}

export interface RunOutput {
  blob: Blob;
  report: Report;
}

export type Runner = (request: RunRequest, signal: AbortSignal) => Promise<RunOutput>;

export class WorkerUnavailable extends Error {
  constructor() {
    super("worker unavailable");
    this.name = "WorkerUnavailable";
  }
}

// 讀者按了「停止」。不算失敗：不記使用統計，畫面也不顯示錯誤
export class Stopped extends Error {
  constructor() {
    super("stopped");
    this.name = "Stopped";
  }
}

export class InspectIncomplete extends Error {
  constructor(readonly reason: Unchecked = "timeout") {
    super("inspect incomplete");
    this.name = "InspectIncomplete";
  }
}

const uncheckedOf = (error: unknown): Unchecked => (error instanceof ToolError && error.reason === "unsupported" ? "unsupported" : "error");

// 只讀開頭判斷格式，大檔案只讀前 64 KB
async function sniffBlob(blob: Blob): Promise<Format> {
  return sniff(new Uint8Array(await (blob.size > LARGE_FILE ? blob.slice(0, 65536) : blob).arrayBuffer()));
}

// 大檔案只讀開頭判斷格式，交給支援大檔案的工具檢查。Worker 裡也用這一份（src/ui/parse-read.ts）
export async function readBlob(tools: Tool[], blob: Blob): Promise<ReadResult> {
  let unchecked: Unchecked | undefined;
  if (blob.size > LARGE_FILE) {
    const format = await sniffBlob(blob);
    const findings: Finding[] = [];
    for (const tool of tools) {
      if (!tool.acceptsLarge?.(format) || !tool.inspectLarge) continue;
      try {
        findings.push(...(await tool.inspectLarge(blob, format)));
      } catch (error) {
        // 檢查失敗不影響加入暫存區，留下出錯之前找到的部分，標成沒有完成檢查。清除時多半會再遇到同樣的問題並停下來
        if (error instanceof InspectFailed) findings.push(...error.findings);
        unchecked = uncheckedOf(error);
      }
    }
    return { format, findings, large: true, ...(unchecked ? { unchecked } : {}) };
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const format = await refineOoxml(bytes, sniff(bytes));
  const findings: Finding[] = [];
  for (const tool of tools) {
    if (!tool.accepts(format)) continue;
    try {
      findings.push(...(await tool.inspect(bytes, format)));
    } catch (error) {
      // 同上
      if (error instanceof InspectFailed) findings.push(...error.findings);
      unchecked = uncheckedOf(error);
    }
  }
  return { format, findings, large: false, ...(unchecked ? { unchecked } : {}) };
}

// 暫存區發生的事，介面層用來記錄使用統計（src/ui/analytics.ts）。只有工具 id、格式與失敗的原因，
// 不含檔名與內容
export interface TrayHooks {
  added?(formats: Format[], origin: string | null): void; // 加入暫存區的檔案，origin 同 add()
  unreadable?(count: number): void; // 加入時就讀不了的檔案
  versioned?(toolId: string): void; // 處理完成，產生了新版本
  failed?(toolId: string, error: unknown, large: boolean): void; // 處理失敗
  unchecked?(reason: Unchecked): void; // 檢查沒有完成
}

export function createTray(tools: Tool[], verify?: Verifier, hooks: TrayHooks = {}, inspector?: Inspector, runner?: Runner) {
  let state: TrayState = { files: [], selected: null, busy: false, stoppable: false, failed: [] };
  let running: AbortController | null = null;
  // 清除在 Worker 裡執行時頁面還能操作，暫存區的狀態要承受同時進行的事：
  // - work：進行中的加入與清除的數量，busy 是 work > 0，一件做完不會把另一件的 busy 拿掉
  // - lock：清除一次只做一件，後到的排在後面（running 只有一格，第二件會蓋掉第一件，第一件就停不下來）
  // - epoch：清空暫存區時加一，清空之前開始的加入，做完時直接丟掉
  // - runningFile：正在清除的檔案，被移除時結束那個 Worker
  // - checks：進行中的檢查，清空暫存區時全部結束，busy 馬上變回 false（原本要等到逾時，最多 120 秒）
  // - halt：讀者按了「停止」，一次清除全部時每個檔案開始之前看一次，頁面裡清除（Worker 用不了）時也停得下來
  let work = 0;
  let lock: Promise<void> = Promise.resolve();
  let epoch = 0;
  let runningFile: number | null = null;
  let halt = false;
  const checks = new Set<AbortController>();

  // Worker 用不了時，或沒有傳入 runner 時（單元測試），在頁面裡執行
  const runHere = async (tool: Tool, version: Version, options?: RunOptions): Promise<RunOutput> => {
    if (version.large) return tool.runLarge!(version.blob, version.format);
    const { data, report } = await tool.run(new Uint8Array(await version.blob.arrayBuffer()), version.format, options);
    return { blob: new Blob([data as Uint8Array<ArrayBuffer>]), report };
  };

  const runTool = async (tool: Tool, version: Version, options?: RunOptions): Promise<RunOutput> => {
    if (!runner) return runHere(tool, version, options);
    running = new AbortController();
    set({ stoppable: true });
    try {
      return await runner({ tool: tool.id, blob: version.blob, format: version.format, large: version.large, ...(options ? { options } : {}) }, running.signal);
    } catch (error) {
      if (!(error instanceof WorkerUnavailable)) throw error;
    } finally {
      running = null;
      set({ stoppable: false });
    }
    return runHere(tool, version, options);
  };
  const listeners = new Set<Listener>();
  let nextId = 1;

  const set = (patch: Partial<TrayState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const begin = (patch: Partial<TrayState> = {}) => set({ ...patch, busy: ++work > 0 });
  const end = (patch: Partial<TrayState> = {}) => set({ ...patch, busy: --work > 0 });

  // 檢查沒有完成時仍然放進暫存區，只判斷格式，標成 unchecked。檔案讀不出來（被移動、刪除）時 sniffBlob 會丟出錯誤
  // 清空暫存區時丟出 Stopped
  const read = async (blob: Blob): Promise<ReadResult> => {
    const control = new AbortController();
    checks.add(control);
    let result: ReadResult;
    try {
      result = await inspect(blob, control.signal);
    } finally {
      checks.delete(control);
    }
    if (result.unchecked) hooks.unchecked?.(result.unchecked);
    return result;
  };

  const inspect = async (blob: Blob, signal: AbortSignal): Promise<ReadResult> => {
    if (!inspector) return readBlob(tools, blob);
    try {
      return await inspector(blob, signal);
    } catch (error) {
      if (error instanceof Stopped) throw error;
      if (!(error instanceof InspectIncomplete)) return readBlob(tools, blob);
      const format = await sniffBlob(blob);
      return { format, findings: [], large: blob.size > LARGE_FILE, unchecked: error.reason };
    }
  };

  const updateFile = (id: number, update: (file: TrayFile) => TrayFile) => {
    set({ files: state.files.map((f) => (f.id === id ? update(f) : f)) });
  };

  const addVersion = async (fileId: number, input: Blob, toolId: string, report?: Report) => {
    const { format, findings, large, unchecked } = await read(input);
    const blob = new Blob([input], { type: MIME[format] });
    if (verify && !large) await verify(blob, format);
    const version: Version = { id: nextId++, tool: toolId, blob, format, findings, report, large, ...(unchecked ? { unchecked } : {}) };
    updateFile(fileId, (f) => ({ ...f, versions: [...f.versions, version] }));
  };

  return {
    get: () => state,

    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    // origin 是產生這些檔案的工具（例如 QR code 產生器），讀者自己加入的檔案不帶。
    // intent 見 TrayFile.intent，sample 見 TrayFile.sample
    async add(files: File[], origin: string | null = null, intent?: Intent, sample = false) {
      const added: TrayFile[] = [];
      const failed: string[] = [];
      const started = epoch;
      begin({ failed: [] });
      try {
        for (const file of files) {
          try {
            const { format, findings, large, unchecked } = await read(file);
            added.push({
              id: nextId++,
              name: safeName(file.name),
              addedAt: Date.now(),
              ...(intent ? { intent } : {}),
              ...(sample ? { sample } : {}),
              // 類型照自己判斷的格式，不用檔案或傳送的對方宣告的類型。宣告成 text/html 的 JPEG
              // 用 blob: 網址另開分頁時，會被當成這個網站的網頁打開
              versions: [
                {
                  id: nextId++,
                  tool: origin,
                  blob: new Blob([file], { type: MIME[format] }),
                  format,
                  findings,
                  large,
                  ...(unchecked ? { unchecked } : {}),
                },
              ],
            });
          } catch (error) {
            // 清空暫存區時其他的檔案也不必檢查了
            if (error instanceof Stopped || started !== epoch) break;
            failed.push(safeName(file.name));
          }
        }
      } finally {
        end(started === epoch ? { failed } : {});
      }
      // 檢查途中讀者清空了暫存區，這一批不放進去
      if (started !== epoch) return;
      if (failed.length) hooks.unreadable?.(failed.length);
      if (!added.length) return;
      set({ files: [...state.files, ...added], selected: added[0]!.id });
      hooks.added?.(
        added.map((f) => f.versions[0]!.format),
        origin,
      );
    },

    select(id: number | null) {
      set({ selected: id });
    },

    remove(id: number) {
      if (runningFile === id) running?.abort();
      const files = state.files.filter((f) => f.id !== id);
      set({ files, selected: state.selected === id ? (files[0]?.id ?? null) : state.selected });
    },

    clear() {
      epoch++;
      halt = true;
      running?.abort();
      for (const check of checks) check.abort();
      set({ files: [], selected: null, failed: [] });
    },

    async apply(fileId: number, tool: Tool, options?: RunOptions) {
      const previous = lock;
      let release!: () => void;
      lock = new Promise((resolve) => (release = resolve));
      try {
        await previous;
        await this.applyNow(fileId, tool, options);
      } finally {
        release();
      }
    },

    // apply 排到之後才執行這裡。等待的時候檔案可能已經換了版本或被移除，所以到這時才讀目前的版本
    async applyNow(fileId: number, tool: Tool, options?: RunOptions) {
      const current = state.files.find((f) => f.id === fileId)?.versions.at(-1);
      if (!current) return;
      const large = current.large;
      if (large ? !tool.acceptsLarge?.(current.format) || !tool.runLarge : !tool.accepts(current.format)) {
        const error = new ToolError("unsupported");
        hooks.failed?.(tool.id, error, large);
        throw error;
      }
      begin();
      runningFile = fileId;
      try {
        const { blob, report } = await runTool(tool, current, options);
        runningFile = null;
        // 清除途中檔案被移除或暫存區被清空：結果不放回去
        if (!state.files.some((f) => f.id === fileId)) return;
        await addVersion(fileId, blob, tool.id, report);
        hooks.versioned?.(tool.id);
      } catch (error) {
        if (!(error instanceof Stopped)) hooks.failed?.(tool.id, error, large);
        throw error;
      } finally {
        runningFile = null;
        end();
      }
    },

    // 讀者按「停止」：結束正在 Worker 裡執行的清除。一次清除全部時，後面的檔案也不處理
    stop() {
      halt = true;
      running?.abort();
    },

    // 這個工具能處理目前這個版本，而且檔案裡有它能處理的資訊。檢查太久停下來、什麼都沒找到的不算：
    // 一次清除全部時不把可能卡住的檔案排進去，讀者可以單獨按清除
    needs(tool: Tool, version: Version): boolean {
      const usable = version.large ? !!tool.acceptsLarge?.(version.format) : tool.accepts(version.format);
      return usable && version.findings.some((f) => tool.resolves.includes(f.code));
    },

    // 一次處理暫存區裡所有需要處理的檔案。逐一處理，一個失敗不影響其他的
    async applyAll(tool: Tool, onProgress?: (done: number, total: number) => void): Promise<{ done: number; failed: string[]; stopped: boolean }> {
      const targets = state.files.filter((f) => this.needs(tool, f.versions.at(-1)!));
      const failed: string[] = [];
      let done = 0;
      halt = false;
      for (const [i, file] of targets.entries()) {
        if (halt) return { done, failed, stopped: true };
        onProgress?.(i, targets.length);
        try {
          await this.apply(file.id, tool);
          if (state.files.some((f) => f.id === file.id)) done++;
        } catch (error) {
          if (error instanceof Stopped) {
            // 讀者按了停止或清空暫存區就結束整批，只是這個檔案被移除的話接著處理下一個
            if (halt) return { done, failed, stopped: true };
            continue;
          }
          failed.push(file.name);
        }
      }
      onProgress?.(targets.length, targets.length);
      return { done, failed, stopped: false };
    },

    // 編輯畫面產生的結果也走這裡：先實際解碼一次，再當成新版本加在檔案底下
    async addVersion(fileId: number, blob: Blob, toolId: string, report?: Report) {
      try {
        await addVersion(fileId, blob, toolId, report);
      } catch (error) {
        // 清空暫存區時中斷的檢查不算失敗
        if (!(error instanceof Stopped)) hooks.failed?.(toolId, error, false);
        throw error;
      }
      hooks.versioned?.(toolId);
    },

    // 暫存區是空的時候回傳 null，沒有東西需要帶到新版本
    snapshot(): TraySnapshot | null {
      return state.files.length ? { files: state.files, selected: state.selected } : null;
    },

    // 重新載入之後放回來。編號接著最大的繼續，之後加入的檔案與版本不會撞號
    restore(snapshot: TraySnapshot) {
      const ids = snapshot.files.flatMap((f) => [f.id, ...f.versions.map((v) => v.id)]);
      nextId = Math.max(nextId, ...ids.map((id) => id + 1));
      set({ files: [...snapshot.files, ...state.files], selected: snapshot.selected ?? state.selected });
    },

    undo(fileId: number) {
      updateFile(fileId, (f) => (f.versions.length > 1 ? { ...f, versions: f.versions.slice(0, -1) } : f));
    },
  };
}

export type Tray = ReturnType<typeof createTray>;

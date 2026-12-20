// Worker（parse.worker.ts）用到時才載入的部分：照暫存區原本的做法判斷格式、檢查找到的資訊，以及清除
import { ToolError } from "../core/tool.ts";
import { type RunRequest, type RunOutput, readBlob } from "../core/tray.ts";
import { fileTools } from "../tools/index.ts";

export const read = (blob: Blob) => readBlob(fileTools, blob);

export async function run({ tool: id, blob, format, large, options }: RunRequest): Promise<RunOutput> {
  const tool = fileTools.find((t) => t.id === id);
  if (!tool) throw new ToolError("unsupported");
  if (large) {
    if (!tool.runLarge) throw new ToolError("unsupported");
    return tool.runLarge(blob, format);
  }
  const { data, report } = await tool.run(new Uint8Array(await blob.arrayBuffer()), format, options);
  // 交回 Blob：data 可能只是一段更大的緩衝區，Blob 只帶這一段
  return { blob: new Blob([data as Uint8Array<ArrayBuffer>]), report };
}

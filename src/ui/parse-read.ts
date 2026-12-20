// Worker（parse.worker.ts）用到時才載入的部分：照暫存區原本的做法判斷格式、檢查找到的資訊
import { readBlob } from "../core/tray.ts";
import { fileTools } from "../tools/index.ts";

export const read = (blob: Blob) => readBlob(fileTools, blob);

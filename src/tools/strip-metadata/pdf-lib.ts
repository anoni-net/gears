// 透過這個檔案動態載入 pdf-lib，建置出來的檔名才會是 pdf-lib-*.js，不是看不出用途的 es-*.js。
// 這裡另外替它的解析加上上限，讀 PDF 的地方都要經過這個檔案，不直接 import "pdf-lib"。
//
// pdf-lib 照檔案宣告的數字配置、解壓縮時沒有上限，找不到結構時會從每個位置重新往後找。內容異常的 PDF
// 會把分頁的記憶體用完，暫存區跟著清空，移到 Worker 也擋不住。上限都對照檔案實際的長度，超過時整份檔案當成壞的
import { PDFContext, PDFName, PDFObjectStreamParser, PDFParser, PDFRawStream, PDFRef, PDFXRefStreamParser, decodePDFRawStream } from "pdf-lib";

export * from "pdf-lib";

const MB = 1024 * 1024;

// 每個位元組平均可以讀幾次。正常的檔案不到 10 次，沒有寫長度、要自行找結尾的串流也在 10 次左右
const READS_PER_BYTE = 32;
// 物件串流（ObjStm）解開之後合計的上限，正常的檔案是檔案長度的幾倍。解開的內容會變成一個一個的物件，佔用的記憶體又是好幾倍
const OBJECTS_BASE = 8 * MB;
const OBJECTS_RATIO = 20;
// 其他串流（頁面內容、XMP）解開之後單一個的上限
const STREAM_LIMIT = 128 * MB;

export class PdfLimitError extends Error {
  constructor() {
    super("pdf limit");
    this.name = "PdfLimitError";
  }
}

// 下面用到的都是 pdf-lib 沒有公開型別的部分，版本在 package.json 鎖定，tests/unit/pdf-limits.spec.ts 會檢查還在不在
interface Bytes {
  next(): number;
  slice(start: number, end: number): Uint8Array;
  moveTo(offset: number): void;
  offset(): number;
}
interface Parser {
  bytes: Bytes;
  context: PDFContext;
}
interface ObjectStreamParser extends Parser {
  firstOffset: number;
  shouldWaitForTick(): boolean;
  parseOffsetsAndObjectNumbers(): { objectNumber: number; offset: number }[];
  parseObject(): Parameters<PDFContext["assign"]>[1];
  parseIntoContext(): Promise<void>;
}
interface Decoder {
  ensureBuffer(size: number): Uint8Array;
}

// 一份檔案剩下多少可以用。用完之後每次讀取都會出錯，pdf-lib 接住錯誤、想從別的位置繼續時也讀不下去
interface Budget {
  reads: number;
  objects: number;
}
const budgets = new WeakMap<PDFContext, Budget>();

function limitReads(bytes: Bytes, budget: Budget) {
  const next = bytes.next.bind(bytes);
  const slice = bytes.slice.bind(bytes);
  bytes.next = () => {
    if (--budget.reads < 0) throw new PdfLimitError();
    return next();
  };
  bytes.slice = (start, end) => {
    budget.reads -= Math.max(0, end - start);
    if (budget.reads < 0) throw new PdfLimitError();
    return slice(start, end);
  };
}

const forBytes = PDFParser.forBytesWithOptions;
PDFParser.forBytesWithOptions = (bytes, ...options) => {
  const parser = forBytes(bytes, ...options);
  const { bytes: stream, context } = parser as unknown as Parser;
  const budget = { reads: MB + bytes.length * READS_PER_BYTE, objects: OBJECTS_BASE + bytes.length * OBJECTS_RATIO };
  budgets.set(context, budget);
  limitReads(stream, budget);
  return parser;
};

// 交互參照串流裡每個物件的位置 pdf-lib 讀完就丟掉（它照檔案的順序找物件），只有文件目錄這幾項會用到，
// 所以不解開內容，也不看宣告了幾筆
PDFXRefStreamParser.forStream = (stream) => {
  const { dict } = stream;
  const parser = {
    parseIntoContext() {
      const get = (key: string) => dict.get(PDFName.of(key));
      dict.context.trailerInfo = { Root: get("Root"), Encrypt: get("Encrypt"), Info: get("Info"), ID: get("ID") };
      return [];
    },
  };
  return parser as unknown as PDFXRefStreamParser;
};

// 單一個解碼器的上限，limit 只在解物件串流時調低
let limit = STREAM_LIMIT;

const forObjects = PDFObjectStreamParser.forStream;
PDFObjectStreamParser.forStream = (stream, shouldWaitForTick) => {
  const { context } = stream.dict;
  const budget = budgets.get(context);
  if (!budget) return forObjects(stream, shouldWaitForTick);
  let created: PDFObjectStreamParser;
  let size: number;
  try {
    // 先解開再交給 pdf-lib，才知道實際的長度
    limit = Math.min(STREAM_LIMIT, Math.max(0, budget.objects));
    const plain = decodePDFRawStream(stream).decode();
    size = plain.length;
    const dict = stream.dict.clone(context);
    dict.delete(PDFName.of("Filter"));
    created = forObjects(PDFRawStream.of(dict, plain), shouldWaitForTick);
  } catch (e) {
    // 解到一半超過上限時整份檔案都不再往下讀，不當成少了一個物件的檔案
    if (e instanceof PdfLimitError) budget.reads = 0;
    throw e;
  } finally {
    limit = STREAM_LIMIT;
  }
  budget.objects -= size;
  budget.reads += size * READS_PER_BYTE;
  const parser = created as unknown as ObjectStreamParser;
  limitReads(parser.bytes, budget);
  // 跟 pdf-lib 的作法相同，另外檢查物件的範圍有沒有重疊：好幾個物件指到同一段時，記憶體會是內容的好幾倍
  parser.parseIntoContext = async () => {
    let used = 0;
    for (const { objectNumber, offset } of parser.parseOffsetsAndObjectNumbers()) {
      const start = parser.firstOffset + offset;
      parser.bytes.moveTo(start);
      const object = parser.parseObject();
      used += parser.bytes.offset() - start;
      if (used > size * 2) {
        budget.reads = 0;
        throw new PdfLimitError();
      }
      context.assign(PDFRef.of(objectNumber, 0), object);
      if (parser.shouldWaitForTick()) await new Promise((done) => setTimeout(done, 0));
    }
  };
  return created;
};

// 所有解壓縮的類別都從同一個類別延伸，緩衝區在那裡放大。那個類別沒有匯出，從一個空的串流往上找
const sample = decodePDFRawStream(PDFRawStream.of(PDFContext.create().obj({ Filter: "ASCIIHexDecode" }), new Uint8Array()));
const decoder = Object.getPrototypeOf(Object.getPrototypeOf(sample)) as Decoder;
const { ensureBuffer } = decoder;
decoder.ensureBuffer = function (size) {
  if (size > limit) throw new PdfLimitError();
  return ensureBuffer.call(this, size);
};

import { type Format, sniff } from "../../core/bytes.ts";
import { refineOoxml } from "../../core/ooxml-macro.ts";
import { CONTENT_FINDINGS, FINDING_CODES, type Finding, InspectFailed, type RunOptions, type RunResult, type Tool, ToolError, mergeFindings } from "../../core/tool.ts";
import { inspectBmp, stripBmp } from "./bmp.ts";
import { inspectGif, stripGif } from "./gif.ts";
import { inspectHeif, stripHeif } from "./heif.ts";
import { inspectJpeg, stripJpeg } from "./jpeg.ts";
import { inspectJxl, stripJxl } from "./jxl.ts";
import { inspectOdf, stripOdf } from "./odf.ts";
import { inspectOoxml, stripOoxml } from "./ooxml.ts";
import type { Inner } from "./package.ts";
import { inspectPdf, stripPdf } from "./pdf.ts";
import { inspectEbml, stripEbml } from "./ebml.ts";
import { inspectFlac, stripFlac } from "./flac.ts";
import { inspectMp3, stripMp3 } from "./mp3.ts";
import { inspectMp4, inspectMp4Blob, stripMp4, stripMp4Blob } from "./mp4.ts";
import { inspectOgg, stripOgg } from "./ogg.ts";
import { inspectRiff, stripRiff } from "./riff.ts";
import { inspectZipArchive, stripZipArchive } from "./archive.ts";
import { inspectEpub, stripEpub } from "./epub.ts";
import { inspectGzip, stripGzip } from "./gzip.ts";
import { inspectHtml, stripHtml } from "./html.ts";
import { inspectTar, stripTar } from "./tar.ts";
import { inspectTorrent, stripTorrent } from "./torrent.ts";
import { inspectPng, stripPng } from "./png.ts";
import { inspectPnm, stripPnm } from "./pnm.ts";
import { inspectSvg, stripSvg } from "./svg.ts";
import { inspectTiff, stripTiff } from "./tiff.ts";
import { inspectWebp, stripWebp } from "./webp.ts";

// 各格式的檢查與清除。格式的範圍參考 mat2（Tails 的 Metadata Cleaner 背後的工具）
type Handler = {
  inspect(data: Uint8Array, inner: Inner): Finding[] | Promise<Finding[]>;
  strip(data: Uint8Array, inner: Inner): RunResult | Promise<RunResult>;
};

const OOXML: Handler = { inspect: inspectOoxml, strip: stripOoxml };
const ODF: Handler = { inspect: inspectOdf, strip: stripOdf };
const MP4: Handler = { inspect: inspectMp4, strip: stripMp4 };
const RIFF: Handler = { inspect: inspectRiff, strip: stripRiff };
const OGG: Handler = { inspect: inspectOgg, strip: stripOgg };
const EBML: Handler = { inspect: inspectEbml, strip: stripEbml };

const HANDLERS: Partial<Record<Format, Handler>> = {
  jpeg: { inspect: inspectJpeg, strip: stripJpeg },
  png: { inspect: inspectPng, strip: stripPng },
  heic: { inspect: inspectHeif, strip: stripHeif },
  avif: { inspect: inspectHeif, strip: stripHeif },
  gif: { inspect: inspectGif, strip: stripGif },
  webp: { inspect: inspectWebp, strip: stripWebp },
  tiff: { inspect: inspectTiff, strip: stripTiff },
  bmp: { inspect: inspectBmp, strip: stripBmp },
  pnm: { inspect: inspectPnm, strip: stripPnm },
  svg: { inspect: inspectSvg, strip: stripSvg },
  jxl: { inspect: inspectJxl, strip: stripJxl },
  docx: OOXML,
  xlsx: OOXML,
  pptx: OOXML,
  odt: ODF,
  ods: ODF,
  odp: ODF,
  odg: ODF,
  pdf: { inspect: inspectPdf, strip: stripPdf },
  mp3: { inspect: inspectMp3, strip: stripMp3 },
  m4a: MP4,
  mp4: MP4,
  mov: MP4,
  wav: RIFF,
  avi: RIFF,
  flac: { inspect: inspectFlac, strip: stripFlac },
  ogg: OGG,
  opus: OGG,
  mkv: EBML,
  webm: EBML,
  epub: { inspect: inspectEpub, strip: stripEpub },
  zip: { inspect: inspectZipArchive, strip: stripZipArchive },
  tar: { inspect: inspectTar, strip: stripTar },
  gz: { inspect: inspectGzip, strip: stripGzip },
  torrent: { inspect: inspectTorrent, strip: stripTorrent },
  html: { inspect: inspectHtml, strip: stripHtml },
};

// 文件裡的圖片與內嵌的文件交回這裡處理。內嵌的層數有上限，避免刻意做成的檔案無限遞迴
const MAX_DEPTH = 3;

function inner(depth: number, options: RunOptions = {}): Inner {
  const handler = async (data: Uint8Array) => {
    if (depth >= MAX_DEPTH) throw new ToolError("unsupported");
    const format = await refineOoxml(data, sniff(data));
    return HANDLERS[format] ? { handler: HANDLERS[format], format } : null;
  };
  return {
    options,
    // 內嵌的檔案讀不下去時取出錯之前找到的部分，不讓整份文件或壓縮檔標成沒有完成檢查（跟原本相同）
    async inspect(data) {
      const found = await handler(data);
      if (!found) return null;
      try {
        return await found.handler.inspect(data, inner(depth + 1, options));
      } catch (error) {
        if (error instanceof InspectFailed) return error.findings;
        throw error;
      }
    },
    async strip(data) {
      const found = await handler(data);
      return found ? found.handler.strip(data, inner(depth + 1, options)) : null;
    },
  };
}

// 大檔案只處理 MP4、MOV、M4A：中繼資料都在 mdat 以外，可以只讀那幾段
const LARGE_FORMATS: Format[] = ["mp4", "mov", "m4a"];

export const STRIP_FORMATS = Object.keys(HANDLERS) as Format[];

export const stripMetadata: Tool = {
  id: "strip-metadata",
  resolves: FINDING_CODES.filter((code) => !CONTENT_FINDINGS.includes(code)),

  accepts(format: Format) {
    return format in HANDLERS;
  },

  // 讀不下去時丟出 InspectFailed，帶著合併過的部分結果
  async inspect(data: Uint8Array, format: Format): Promise<Finding[]> {
    const handler = HANDLERS[format];
    if (!handler) return [];
    try {
      return mergeFindings(await handler.inspect(data, inner(0)));
    } catch (error) {
      throw error instanceof InspectFailed ? new InspectFailed(mergeFindings(error.findings)) : error;
    }
  },

  acceptsLarge(format: Format) {
    return LARGE_FORMATS.includes(format);
  },

  async inspectLarge(blob: Blob, format: Format) {
    if (!LARGE_FORMATS.includes(format)) return [];
    try {
      return mergeFindings(await inspectMp4Blob(blob));
    } catch (error) {
      throw error instanceof InspectFailed ? new InspectFailed(mergeFindings(error.findings)) : error;
    }
  },

  async runLarge(blob: Blob, format: Format) {
    if (!LARGE_FORMATS.includes(format)) throw new ToolError("unsupported");
    return stripMp4Blob(blob);
  },

  async run(data: Uint8Array, format: Format, options?: RunOptions): Promise<RunResult> {
    const handler = HANDLERS[format];
    if (!handler) throw new ToolError("unsupported");
    return handler.strip(data, inner(0, options));
  },
};

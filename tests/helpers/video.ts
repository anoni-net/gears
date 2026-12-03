import type { Page } from "@playwright/test";

// 影片不進 repo。在頁面裡用 MediaRecorder 錄一段三個場景的影片：紅底白方塊、綠底白圓、
// 藍底白條紋，各約 1.2 秒。MediaRecorder 錄的 WebM 沒有寫長度，也順便測到這種情況
export async function recordVideo(page: Page): Promise<{ data: Buffer; mime: string } | null> {
  const result = await page.evaluate(async () => {
    if (typeof MediaRecorder === "undefined") return null;
    const mime = ["video/webm;codecs=vp8", "video/webm", "video/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
    if (!mime) return null;
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const g = canvas.getContext("2d")!;
    const draw = (scene: number) => {
      g.fillStyle = ["#c62828", "#2e7d32", "#1565c0"][scene]!;
      g.fillRect(0, 0, 320, 240);
      g.fillStyle = "#fff";
      if (scene === 0) g.fillRect(40, 40, 120, 120);
      if (scene === 1) {
        g.beginPath();
        g.arc(220, 140, 70, 0, Math.PI * 2);
        g.fill();
      }
      if (scene === 2) for (let x = 0; x < 320; x += 40) g.fillRect(x, 0, 20, 240);
    };
    draw(0);
    const stream = canvas.captureStream(15);
    const recorder = new MediaRecorder(stream, { mimeType: mime });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    const stopped = new Promise((r) => (recorder.onstop = r));
    recorder.start(200);
    const start = performance.now();
    await new Promise<void>((resolve) => {
      const tick = () => {
        const elapsed = performance.now() - start;
        if (elapsed > 3600) return resolve();
        draw(Math.min(2, Math.floor(elapsed / 1200)));
        requestAnimationFrame(tick);
      };
      tick();
    });
    recorder.stop();
    await stopped;
    const blob = new Blob(chunks, { type: mime });
    return { data: Array.from(new Uint8Array(await blob.arrayBuffer())), mime: mime.split(";")[0]! };
  });
  return result ? { data: Buffer.from(result.data), mime: result.mime } : null;
}

"use client";

import * as Comlink from "comlink";
import type { AnalyticsWorkerApi } from "@/workers/analytics.worker";

let wrappedWorker: Comlink.Remote<AnalyticsWorkerApi> | null = null;

export function getAnalyticsWorker(): Comlink.Remote<AnalyticsWorkerApi> {
  if (typeof window === "undefined") {
    throw new Error("Analytics Web Worker can only be instantiated in the browser");
  }
  if (!wrappedWorker) {
    const rawWorker = new Worker(
      new URL("../workers/analytics.worker.ts", import.meta.url),
      { type: "module" },
    );
    wrappedWorker = Comlink.wrap<AnalyticsWorkerApi>(rawWorker);
  }
  return wrappedWorker;
}

export function triggerBlobDownload(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

"use client";

import { appMemoryCache, type MemoryCacheStats } from "./memory-cache";

/**
 * Lightweight, PII-free client memory and performance telemetry helper.
 * Reads `performance.memory` where supported (Chromium) without throwing elsewhere.
 */
interface ChromiumPerformanceMemory {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
}

export interface ClientPerfSnapshot {
  jsHeapUsedMb: number | null;
  jsHeapTotalMb: number | null;
  jsHeapLimitMb: number | null;
  longTaskCount: number;
  cache: MemoryCacheStats;
}

let observedLongTasks = 0;
let longTaskObserverStarted = false;

export function startLongTaskMonitor(): () => void {
  if (
    typeof window === "undefined" ||
    typeof PerformanceObserver === "undefined" ||
    longTaskObserverStarted
  ) {
    return () => undefined;
  }

  try {
    const observer = new PerformanceObserver((list) => {
      observedLongTasks += list.getEntries().length;
    });
    observer.observe({ type: "longtask", buffered: false });
    longTaskObserverStarted = true;
    return () => {
      observer.disconnect();
      longTaskObserverStarted = false;
    };
  } catch {
    return () => undefined;
  }
}

export function getClientPerfSnapshot(): ClientPerfSnapshot {
  let jsHeapUsedMb: number | null = null;
  let jsHeapTotalMb: number | null = null;
  let jsHeapLimitMb: number | null = null;

  if (typeof performance !== "undefined") {
    const perfWithMem = performance as Performance & {
      memory?: ChromiumPerformanceMemory;
    };
    if (perfWithMem.memory) {
      jsHeapUsedMb = Math.round((perfWithMem.memory.usedJSHeapSize / (1024 * 1024)) * 10) / 10;
      jsHeapTotalMb = Math.round((perfWithMem.memory.totalJSHeapSize / (1024 * 1024)) * 10) / 10;
      jsHeapLimitMb = Math.round((perfWithMem.memory.jsHeapSizeLimit / (1024 * 1024)) * 10) / 10;
    }
  }

  return {
    jsHeapUsedMb,
    jsHeapTotalMb,
    jsHeapLimitMb,
    longTaskCount: observedLongTasks,
    cache: appMemoryCache.getStats(),
  };
}

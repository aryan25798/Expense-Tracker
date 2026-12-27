"""Process-level resource budgets, concurrency bounds, and PII-free runtime telemetry."""

from __future__ import annotations

import asyncio
import gc
import sys
from typing import Any

# Explicit resource budgets
MAX_CONCURRENT_AGENT_TURNS = 8
MAX_CONCURRENT_DOC_EXTRACTIONS = 4
MAX_TOOL_OUTPUT_CHARS = 8_000
MAX_HISTORY_MSG_CHARS = 2_000
MAX_DOCUMENT_BYTES = 15 * 1024 * 1024  # 15 MiB
AGENT_ACQUIRE_TIMEOUT_SECONDS = 15.0
DOC_ACQUIRE_TIMEOUT_SECONDS = 20.0

AGENT_CONCURRENCY_SEMAPHORE = asyncio.Semaphore(MAX_CONCURRENT_AGENT_TURNS)
DOCUMENT_CONCURRENCY_SEMAPHORE = asyncio.Semaphore(MAX_CONCURRENT_DOC_EXTRACTIONS)


def truncate_for_llm(text: str, max_chars: int) -> str:
    """Safely truncate text for LLM context without breaking UTF-8 code points."""
    if max_chars <= 0:
        return ""
    if len(text) <= max_chars:
        return text
    marker = " ...[truncated]"
    keep = max(0, max_chars - len(marker))
    return f"{text[:keep]}{marker}"


def _read_rss_mb() -> float | None:
    """Return current process RSS memory in MiB (cross-platform, zero external deps)."""
    try:
        if sys.platform == "win32":
            import ctypes
            from ctypes import wintypes

            class _ProcessMemoryCounters(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            counters = _ProcessMemoryCounters()
            counters.cb = ctypes.sizeof(_ProcessMemoryCounters)
            kernel32 = ctypes.windll.kernel32
            psapi = ctypes.windll.psapi
            kernel32.GetCurrentProcess.restype = wintypes.HANDLE
            psapi.GetProcessMemoryInfo.argtypes = [
                wintypes.HANDLE,
                ctypes.POINTER(_ProcessMemoryCounters),
                wintypes.DWORD,
            ]
            psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
            handle = kernel32.GetCurrentProcess()
            if psapi.GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb):
                return float(round(int(counters.WorkingSetSize) / (1024 * 1024), 2))
            return None
        else:
            import resource

            usage = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
            # Linux reports KiB; macOS reports bytes.
            divisor = (1024 * 1024) if sys.platform == "darwin" else 1024
            return round(usage / divisor, 2)
    except Exception:
        return None


def get_process_resource_snapshot(
    *,
    pool_stats: dict[str, int | str] | None = None,
) -> dict[str, Any]:
    """Return PII-free runtime memory, GC, concurrency, and DB pool telemetry."""
    gc_counts = gc.get_count()
    return {
        "rss_mb": _read_rss_mb(),
        "gc_counts": {"gen0": gc_counts[0], "gen1": gc_counts[1], "gen2": gc_counts[2]},
        "concurrency": {
            "agent_slots_available": AGENT_CONCURRENCY_SEMAPHORE._value,
            "agent_slots_max": MAX_CONCURRENT_AGENT_TURNS,
            "doc_slots_available": DOCUMENT_CONCURRENCY_SEMAPHORE._value,
            "doc_slots_max": MAX_CONCURRENT_DOC_EXTRACTIONS,
        },
        "budgets": {
            "max_document_bytes": MAX_DOCUMENT_BYTES,
            "max_tool_output_chars": MAX_TOOL_OUTPUT_CHARS,
            "max_history_msg_chars": MAX_HISTORY_MSG_CHARS,
        },
        "db_pool": pool_stats or {"status": "unavailable"},
    }

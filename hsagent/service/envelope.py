from __future__ import annotations

from typing import Any, Dict


def ok(message: str, data: Any = None, meta: Dict[str, Any] | None = None) -> Dict[str, Any]:
    return {
        "success": True,
        "message": message,
        "data": data if data is not None else {},
        "error": None,
        "meta": meta or {},
    }


def fail(
    message: str,
    *,
    error: str | None = None,
    data: Any = None,
    meta: Dict[str, Any] | None = None,
) -> Dict[str, Any]:
    return {
        "success": False,
        "message": message,
        "data": data if data is not None else {},
        "error": error or message,
        "meta": meta or {},
    }

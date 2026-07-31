from __future__ import annotations

from typing import Any, Dict, Optional


def ok(
    message: str = "",
    data: Optional[Dict[str, Any]] = None,
    meta: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    return {
        "success": True,
        "message": message,
        "data": data or {},
        "error": None,
        "meta": meta or {},
    }


def fail(
    message: str,
    *,
    error: Optional[str] = None,
    data: Optional[Dict[str, Any]] = None,
    meta: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    return {
        "success": False,
        "message": message,
        "data": data or {},
        "error": error or message,
        "meta": meta or {},
    }

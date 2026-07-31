"""Relay HTTP client using raw MCP Streamable HTTP / JSON-RPC.

Replaces the former ``fastmcp.Client`` dependency so that bridge only needs
``httpx`` (a pure-Python, pre-built wheel on all platforms) to talk to the
relay MCP server.
"""

from __future__ import annotations

import json
import uuid
from typing import Any, Dict, Optional

import httpx


class RelayClient:
    """Call relay MCP tools via JSON-RPC over HTTP(S).

    The relay runs FastMCP with ``transport="streamable-http"`` which is a
    **stateful** protocol:
    1. POST /mcp with ``method: "initialize"`` → receive ``Mcp-Session-Id``
       header.
    2. Subsequent requests MUST include ``Mcp-Session-Id`` header.
    3. POST ``method: "initialized"`` (notification) to complete handshake.
    4. Now ``tools/call`` and other methods work.
    """

    def __init__(self, relay_url: str, timeout: float = 30.0):
        self.relay_url = relay_url.strip().rstrip("/")
        self._timeout = timeout
        self._session_id: Optional[str] = None
        self._initialized = False

    @property
    def enabled(self) -> bool:
        return bool(self.relay_url)

    def _ensure_session(self) -> None:
        """Perform MCP initialize handshake if not already done."""
        if self._initialized and self._session_id:
            return

        url = f"{self.relay_url}/mcp"

        # Step 1: initialize
        init_payload = {
            "jsonrpc": "2.0",
            "id": str(uuid.uuid4()),
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": {"name": "hsagent-bridge", "version": "0.1.0"},
            },
        }
        resp = httpx.post(
            url,
            json=init_payload,
            headers={"Accept": "application/json, text/event-stream"},
            timeout=self._timeout,
        )
        resp.raise_for_status()

        self._session_id = resp.headers.get("mcp-session-id")
        if not self._session_id:
            raise RuntimeError("Relay did not return Mcp-Session-Id header")

        # Step 2: initialized notification (no id = notification)
        httpx.post(
            url,
            json={
                "jsonrpc": "2.0",
                "method": "initialized",
            },
            headers={
                "Accept": "application/json, text/event-stream",
                "Mcp-Session-Id": self._session_id,
            },
            timeout=self._timeout,
        )

        self._initialized = True

    # ── Public API ──────────────────────────────────────────────

    def call(self, tool_name: str, arguments: Dict[str, Any] | None = None) -> Any:
        """Synchronously call a relay MCP tool and return the result."""
        if not self.enabled:
            raise RuntimeError("Relay URL is not configured.")

        self._ensure_session()

        request_id = str(uuid.uuid4())
        payload = {
            "jsonrpc": "2.0",
            "id": request_id,
            "method": "tools/call",
            "params": {
                "name": tool_name,
                "arguments": arguments or {},
            },
        }

        url = f"{self.relay_url}/mcp"
        resp = httpx.post(
            url,
            json=payload,
            headers={
                "Accept": "application/json, text/event-stream",
                "Mcp-Session-Id": self._session_id,
            },
            timeout=self._timeout,
        )
        resp.raise_for_status()

        # Streamable HTTP may return:
        # 1. application/json  → direct JSON-RPC response
        # 2. text/event-stream → SSE stream (we parse first complete object)
        content_type = resp.headers.get("content-type", "")

        if "text/event-stream" in content_type:
            # Parse SSE: look for "data: " lines
            for line in resp.text.splitlines():
                line = line.strip()
                if line.startswith("data: "):
                    data = json.loads(line[6:])
                    return self._extract_result(data)
            raise RuntimeError("Empty SSE response from relay")

        # Direct JSON response
        return self._extract_result(resp.json())

    # ── Internal helpers ────────────────────────────────────────

    @staticmethod
    def _extract_result(response: dict) -> Any:
        """Extract the useful payload from a JSON-RPC response.

        The relay tools wrap results in ``hsagent.service.ok() / fail()`` which
        returns ``{"status": "success", "data": ...}`` or
        ``{"status": "error", "error": ...}``.
        """
        if "error" in response:
            err = response["error"]
            raise RuntimeError(f"Relay RPC error {err.get('code', '?')}: {err.get('message', '')}")

        result = response.get("result", {})
        # result is the MCP CallToolResult: {"content": [...]}
        # Each content item may be {"type": "text", "text": "<json string>"}
        content_list = result.get("content", [])
        for item in content_list:
            if item.get("type") == "text" and item.get("text"):
                try:
                    parsed = json.loads(item["text"])
                    # Return the envelope dict directly
                    return parsed
                except (json.JSONDecodeError, TypeError):
                    return item["text"]

        return result

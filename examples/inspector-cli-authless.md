# MCP Inspector 2.18.0 CLI, no auth

Requests: 5. User agents: `node`.

| # | Request | Status | What it was |
|---|---|---|---|
| 1 | `POST /mcp` | 200 | JSON-RPC initialize |
| 2 | `POST /mcp` | 202 | JSON-RPC notifications/initialized |
| 3 | `GET /mcp` | 405 | GET on MCP endpoint (opens a server-to-client stream) |
| 4 | `POST /mcp` | 200 | JSON-RPC tools/list |
| 5 | `DELETE /mcp` | 405 | DELETE on MCP endpoint (ends the session) |

## 1. POST /mcp  →  200

Time: 2026-12-10T02:47:13.514Z

Headers:
```
host: 127.0.0.1:56278
connection: keep-alive
content-type: application/json
accept: application/json, text/event-stream
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
content-length: 313
```
Body:
```json
{
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-11-25",
    "capabilities": {
      "roots": {
        "listChanged": true
      },
      "extensions": {
        "io.modelcontextprotocol/tasks": {},
        "io.modelcontextprotocol/skills": {},
        "io.modelcontextprotocol/events": {}
      }
    },
    "clientInfo": {
      "name": "inspector-cli",
      "version": "2.18.0"
    }
  },
  "jsonrpc": "2.0",
  "id": 0
}
```
Response:
```json
{
  "jsonrpc": "2.0",
  "id": 0,
  "result": {
    "protocolVersion": "2025-11-25",
    "capabilities": {
      "tools": {
        "listChanged": false
      }
    },
    "serverInfo": {
      "name": "mcp-connect-check probe",
      "version": "0.1.0"
    }
  }
}
```

## 2. POST /mcp  →  202

Time: 2026-12-10T02:47:13.519Z

Headers:
```
host: 127.0.0.1:56278
connection: keep-alive
mcp-session-id: Nt-p-oZ9_1nw7_jNWed6
mcp-protocol-version: 2025-11-25
content-type: application/json
accept: application/json, text/event-stream
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
content-length: 54
```
Body:
```json
{
  "jsonrpc": "2.0",
  "method": "notifications/initialized"
}
```

## 3. GET /mcp  →  405

Time: 2026-12-10T02:47:13.520Z

Headers:
```
host: 127.0.0.1:56278
connection: keep-alive
mcp-session-id: Nt-p-oZ9_1nw7_jNWed6
mcp-protocol-version: 2025-11-25
accept: text/event-stream
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
```

## 4. POST /mcp  →  200

Time: 2026-12-10T02:47:13.523Z

Headers:
```
host: 127.0.0.1:56278
connection: keep-alive
mcp-session-id: Nt-p-oZ9_1nw7_jNWed6
mcp-protocol-version: 2025-11-25
content-type: application/json
accept: application/json, text/event-stream
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
content-length: 46
```
Body:
```json
{
  "method": "tools/list",
  "jsonrpc": "2.0",
  "id": 1
}
```
Response:
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "tools": [
      {
        "name": "echo",
        "description": "Returns the text it is given.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "text": {
              "type": "string"
            }
          },
          "required": [
            "text"
          ]
        },
        "annotations": {
          "readOnlyHint": true
        }
      },
      {
        "name": "add",
        "description": "Adds two numbers.",
        "inputSchema": {
          "type": "object",
          "properties": {
            "a": {
              "type": "number"
            },
            "b": {
              "type": "number"
            }
          },
          "required": [
            "a",
            "b"
          ]
        },
        "annotations": {
          "readOnlyHint": true
        }
      }
    ]
  }
}
```

## 5. DELETE /mcp  →  405

Time: 2026-12-10T02:47:13.525Z

Headers:
```
host: 127.0.0.1:56278
connection: keep-alive
mcp-session-id: Nt-p-oZ9_1nw7_jNWed6
mcp-protocol-version: 2025-11-25
accept: */*
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
```

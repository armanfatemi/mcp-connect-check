# MCP Inspector 2.18.0 CLI, with OAuth

Requests: 11. User agents: `node`, `undici`, `curl/8.7.1`.

| # | Request | Status | What it was |
|---|---|---|---|
| 1 | `POST /mcp` | 401 | JSON-RPC initialize (no token) |
| 2 | `GET /.well-known/oauth-protected-resource/mcp` | 200 | protected resource metadata |
| 3 | `GET /.well-known/oauth-authorization-server` | 200 | authorization server metadata |
| 4 | `POST /register` | 201 | dynamic client registration |
| 5 | `GET /authorize` | 302 | authorization request |
| 6 | `POST /token` | 200 | token: authorization_code |
| 7 | `POST /mcp` | 200 | JSON-RPC initialize |
| 8 | `POST /mcp` | 202 | JSON-RPC notifications/initialized |
| 9 | `GET /mcp` | 405 | GET on MCP endpoint (opens a server-to-client stream) |
| 10 | `POST /mcp` | 200 | JSON-RPC tools/list |
| 11 | `DELETE /mcp` | 405 | DELETE on MCP endpoint (ends the session) |

## 1. POST /mcp  →  401

Time: 2026-12-10T02:47:12.895Z

Headers:
```
host: 127.0.0.1:56267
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
  "error": "unauthorized"
}
```

## 2. GET /.well-known/oauth-protected-resource/mcp  →  200

Time: 2026-12-10T02:47:12.946Z

Headers:
```
host: 127.0.0.1:56267
connection: keep-alive
mcp-protocol-version: 2025-11-25
accept: */*
accept-language: *
sec-fetch-mode: cors
user-agent: undici
accept-encoding: gzip, deflate
```
Response:
```json
{
  "resource": "http://127.0.0.1:56267/mcp",
  "authorization_servers": [
    "http://127.0.0.1:56267"
  ],
  "scopes_supported": [
    "mcp"
  ],
  "bearer_methods_supported": [
    "header"
  ]
}
```

## 3. GET /.well-known/oauth-authorization-server  →  200

Time: 2026-12-10T02:47:12.950Z

Headers:
```
host: 127.0.0.1:56267
connection: keep-alive
accept: application/json
mcp-protocol-version: 2025-11-25
accept-language: *
sec-fetch-mode: cors
user-agent: undici
accept-encoding: gzip, deflate
```
Response:
```json
{
  "issuer": "http://127.0.0.1:56267",
  "authorization_endpoint": "http://127.0.0.1:56267/authorize",
  "token_endpoint": "http://127.0.0.1:56267/token",
  "response_types_supported": [
    "code"
  ],
  "grant_types_supported": [
    "authorization_code",
    "refresh_token"
  ],
  "token_endpoint_auth_methods_supported": [
    "none",
    "client_secret_post"
  ],
  "scopes_supported": [
    "mcp"
  ],
  "authorization_response_iss_parameter_supported": true,
  "code_challenge_methods_supported": [
    "S256"
  ],
  "registration_endpoint": "http://127.0.0.1:56267/register",
  "client_id_metadata_document_supported": true
}
```

## 4. POST /register  →  201

Time: 2026-12-10T02:47:12.964Z

Headers:
```
host: 127.0.0.1:56267
connection: keep-alive
content-type: application/json
accept: */*
accept-language: *
sec-fetch-mode: cors
user-agent: undici
accept-encoding: gzip, deflate
content-length: 310
```
Body:
```json
{
  "redirect_uris": [
    "http://127.0.0.1:6276/oauth/callback"
  ],
  "token_endpoint_auth_method": "none",
  "grant_types": [
    "authorization_code",
    "refresh_token"
  ],
  "response_types": [
    "code"
  ],
  "client_name": "MCP Inspector",
  "client_uri": "https://github.com/modelcontextprotocol/inspector",
  "scope": "mcp",
  "application_type": "native"
}
```
Response:
```json
{
  "redirect_uris": [
    "http://127.0.0.1:6276/oauth/callback"
  ],
  "token_endpoint_auth_method": "none",
  "grant_types": [
    "authorization_code",
    "refresh_token"
  ],
  "response_types": [
    "code"
  ],
  "client_name": "MCP Inspector",
  "client_uri": "https://github.com/modelcontextprotocol/inspector",
  "scope": "mcp",
  "application_type": "native",
  "client_id": "client_yJsykqRY4E9j",
  "client_id_issued_at": 1796870832
}
```

## 5. GET /authorize  →  302

Time: 2026-12-10T02:47:12.990Z · auto-consent

Query:
```json
{
  "response_type": "code",
  "client_id": "client_yJsykqRY4E9j",
  "code_challenge": "xvR295LgYtqsINpCKOJcoG-xipw_oYUnRBfkBx250cc",
  "code_challenge_method": "S256",
  "redirect_uri": "http://127.0.0.1:6276/oauth/callback",
  "state": "25c8c20309cb77351539d9c85b660be71ee641d412e4d76504e230474e87c146",
  "scope": "mcp",
  "resource": "http://127.0.0.1:56267/mcp"
}
```
Headers:
```
host: 127.0.0.1:56267
user-agent: curl/8.7.1
accept: */*
```
Response:
```json
{
  "location": "http://127.0.0.1:6276/oauth/callback?code=<redacted>&state=25c8c20309cb77351539d9c85b660be71ee641d412e4d76504e230474e87c146&iss=http%3A%2F%2F127.0.0.1%3A56267"
}
```

## 6. POST /token  →  200

Time: 2026-12-10T02:47:12.993Z

Headers:
```
host: 127.0.0.1:56267
connection: keep-alive
accept: application/json
content-type: application/x-www-form-urlencoded
accept-language: *
sec-fetch-mode: cors
user-agent: undici
accept-encoding: gzip, deflate
content-length: 263
```
Body:
```json
{
  "grant_type": "authorization_code",
  "code": "<redacted 32 chars>",
  "code_verifier": "<redacted 43 chars>",
  "redirect_uri": "http://127.0.0.1:6276/oauth/callback",
  "resource": "http://127.0.0.1:56267/mcp",
  "client_id": "client_yJsykqRY4E9j"
}
```
Response:
```json
{
  "access_token": "<redacted 32 chars>",
  "token_type": "Bearer",
  "expires_in": 3600,
  "scope": "mcp",
  "refresh_token": "<redacted 32 chars>"
}
```

## 7. POST /mcp  →  200

Time: 2026-12-10T02:47:13.027Z

Headers:
```
host: 127.0.0.1:56267
connection: keep-alive
authorization: Bearer <redacted 32 chars>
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
  "id": 1
}
```
Response:
```json
{
  "jsonrpc": "2.0",
  "id": 1,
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

## 8. POST /mcp  →  202

Time: 2026-12-10T02:47:13.029Z

Headers:
```
host: 127.0.0.1:56267
connection: keep-alive
authorization: Bearer <redacted 32 chars>
mcp-session-id: 7cOpnXli7gD8tQGgIjZD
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

## 9. GET /mcp  →  405

Time: 2026-12-10T02:47:13.030Z

Headers:
```
host: 127.0.0.1:56267
connection: keep-alive
authorization: Bearer <redacted 32 chars>
mcp-session-id: 7cOpnXli7gD8tQGgIjZD
mcp-protocol-version: 2025-11-25
accept: text/event-stream
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
```

## 10. POST /mcp  →  200

Time: 2026-12-10T02:47:13.032Z

Headers:
```
host: 127.0.0.1:56267
connection: keep-alive
authorization: Bearer <redacted 32 chars>
mcp-session-id: 7cOpnXli7gD8tQGgIjZD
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
  "id": 2
}
```
Response:
```json
{
  "jsonrpc": "2.0",
  "id": 2,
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

## 11. DELETE /mcp  →  405

Time: 2026-12-10T02:47:13.034Z

Headers:
```
host: 127.0.0.1:56267
connection: keep-alive
authorization: Bearer <redacted 32 chars>
mcp-session-id: 7cOpnXli7gD8tQGgIjZD
mcp-protocol-version: 2025-11-25
accept: */*
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
```

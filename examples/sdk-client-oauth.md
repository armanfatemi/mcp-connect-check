# Official TypeScript client SDK 2.5.0, with OAuth

Requests: 13. User agents: `node`.

| # | Request | Status | What it was |
|---|---|---|---|
| 1 | `POST /mcp` | 401 | JSON-RPC initialize (no token) |
| 2 | `GET /.well-known/oauth-protected-resource/mcp` | 200 | protected resource metadata |
| 3 | `GET /.well-known/oauth-authorization-server` | 200 | authorization server metadata |
| 4 | `POST /register` | 201 | dynamic client registration |
| 5 | `GET /authorize` | 302 | authorization request |
| 6 | `GET /.well-known/oauth-protected-resource/mcp` | 200 | protected resource metadata |
| 7 | `GET /.well-known/oauth-authorization-server` | 200 | authorization server metadata |
| 8 | `POST /token` | 200 | token: authorization_code |
| 9 | `POST /mcp` | 200 | JSON-RPC initialize |
| 10 | `POST /mcp` | 202 | JSON-RPC notifications/initialized |
| 11 | `GET /mcp` | 405 | GET on MCP endpoint (opens a server-to-client stream) |
| 12 | `POST /mcp` | 200 | JSON-RPC tools/list |
| 13 | `POST /mcp` | 200 | JSON-RPC tools/call |

## 1. POST /mcp  →  401

Time: 2026-12-10T02:47:12.362Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
content-type: application/json
accept: application/json, text/event-stream
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
content-length: 174
```
Body:
```json
{
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-11-25",
    "capabilities": {},
    "clientInfo": {
      "name": "mcp-connect-check-capture",
      "version": "0.1.0"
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

Time: 2026-12-10T02:47:12.366Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
mcp-protocol-version: 2025-11-25
accept: */*
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
```
Response:
```json
{
  "resource": "http://127.0.0.1:56261/mcp",
  "authorization_servers": [
    "http://127.0.0.1:56261"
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

Time: 2026-12-10T02:47:12.367Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
mcp-protocol-version: 2025-11-25
accept: application/json
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
```
Response:
```json
{
  "issuer": "http://127.0.0.1:56261",
  "authorization_endpoint": "http://127.0.0.1:56261/authorize",
  "token_endpoint": "http://127.0.0.1:56261/token",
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
  "registration_endpoint": "http://127.0.0.1:56261/register",
  "client_id_metadata_document_supported": true
}
```

## 4. POST /register  →  201

Time: 2026-12-10T02:47:12.369Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
content-type: application/json
accept: */*
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
content-length: 274
```
Body:
```json
{
  "client_name": "mcp-connect-check capture (official SDK client)",
  "redirect_uris": [
    "http://127.0.0.1:53682/callback"
  ],
  "grant_types": [
    "authorization_code",
    "refresh_token"
  ],
  "response_types": [
    "code"
  ],
  "token_endpoint_auth_method": "none",
  "application_type": "native",
  "scope": "mcp"
}
```
Response:
```json
{
  "client_name": "mcp-connect-check capture (official SDK client)",
  "redirect_uris": [
    "http://127.0.0.1:53682/callback"
  ],
  "grant_types": [
    "authorization_code",
    "refresh_token"
  ],
  "response_types": [
    "code"
  ],
  "token_endpoint_auth_method": "none",
  "application_type": "native",
  "scope": "mcp",
  "client_id": "client_O5Bf-AB37QiW",
  "client_id_issued_at": 1796870832
}
```

## 5. GET /authorize  →  302

Time: 2026-12-10T02:47:12.371Z · auto-consent

Query:
```json
{
  "response_type": "code",
  "client_id": "client_O5Bf-AB37QiW",
  "code_challenge": "sKmtNLsJHWxlyDiUcw9B0jJmT9iMf-H7j1PB3Qxa55Q",
  "code_challenge_method": "S256",
  "redirect_uri": "http://127.0.0.1:53682/callback",
  "scope": "mcp",
  "resource": "http://127.0.0.1:56261/mcp"
}
```
Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
accept: */*
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
```
Response:
```json
{
  "location": "http://127.0.0.1:53682/callback?code=<redacted>&iss=http%3A%2F%2F127.0.0.1%3A56261"
}
```

## 6. GET /.well-known/oauth-protected-resource/mcp  →  200

Time: 2026-12-10T02:47:12.371Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
mcp-protocol-version: 2025-11-25
accept: */*
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
```
Response:
```json
{
  "resource": "http://127.0.0.1:56261/mcp",
  "authorization_servers": [
    "http://127.0.0.1:56261"
  ],
  "scopes_supported": [
    "mcp"
  ],
  "bearer_methods_supported": [
    "header"
  ]
}
```

## 7. GET /.well-known/oauth-authorization-server  →  200

Time: 2026-12-10T02:47:12.372Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
mcp-protocol-version: 2025-11-25
accept: application/json
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
```
Response:
```json
{
  "issuer": "http://127.0.0.1:56261",
  "authorization_endpoint": "http://127.0.0.1:56261/authorize",
  "token_endpoint": "http://127.0.0.1:56261/token",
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
  "registration_endpoint": "http://127.0.0.1:56261/register",
  "client_id_metadata_document_supported": true
}
```

## 8. POST /token  →  200

Time: 2026-12-10T02:47:12.373Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
content-type: application/x-www-form-urlencoded
accept: application/json
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
content-length: 258
```
Body:
```json
{
  "grant_type": "authorization_code",
  "code": "<redacted 32 chars>",
  "code_verifier": "<redacted 43 chars>",
  "redirect_uri": "http://127.0.0.1:53682/callback",
  "resource": "http://127.0.0.1:56261/mcp",
  "client_id": "client_O5Bf-AB37QiW"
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

## 9. POST /mcp  →  200

Time: 2026-12-10T02:47:12.374Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
authorization: Bearer <redacted 32 chars>
content-type: application/json
accept: application/json, text/event-stream
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
content-length: 174
```
Body:
```json
{
  "method": "initialize",
  "params": {
    "protocolVersion": "2025-11-25",
    "capabilities": {},
    "clientInfo": {
      "name": "mcp-connect-check-capture",
      "version": "0.1.0"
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

## 10. POST /mcp  →  202

Time: 2026-12-10T02:47:12.376Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
authorization: Bearer <redacted 32 chars>
mcp-session-id: opy07bqRMzumoOgL3QLs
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

## 11. GET /mcp  →  405

Time: 2026-12-10T02:47:12.377Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
authorization: Bearer <redacted 32 chars>
mcp-session-id: opy07bqRMzumoOgL3QLs
mcp-protocol-version: 2025-11-25
accept: text/event-stream
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
```

## 12. POST /mcp  →  200

Time: 2026-12-10T02:47:12.377Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
authorization: Bearer <redacted 32 chars>
mcp-session-id: opy07bqRMzumoOgL3QLs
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

## 13. POST /mcp  →  200

Time: 2026-12-10T02:47:12.379Z

Headers:
```
host: 127.0.0.1:56261
connection: keep-alive
authorization: Bearer <redacted 32 chars>
mcp-session-id: opy07bqRMzumoOgL3QLs
mcp-protocol-version: 2025-11-25
content-type: application/json
accept: application/json, text/event-stream
accept-language: *
sec-fetch-mode: cors
user-agent: node
accept-encoding: gzip, deflate
content-length: 120
```
Body:
```json
{
  "method": "tools/call",
  "params": {
    "name": "echo",
    "arguments": {
      "text": "hello from the SDK client"
    }
  },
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
    "content": [
      {
        "type": "text",
        "text": "hello from the SDK client"
      }
    ]
  }
}
```

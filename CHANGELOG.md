# Changelog

## 0.1.0 - 2026-12-12

First release, written against version 1.0.0 of the Click Ambassador API document, `@clickambassador/mcp` 0.1.0 and
the Claude Agent SDK 0.3.

- A creator agent: finds campaigns for a niche, explains its picks, applies as a dry run, reports earnings.
- Read-only by default; `--write` allows real applications; money operations are always refused.
- The hosted MCP server by default, the stdio package with `--stdio`.
- A policy in code in front of every tool call, with a test per rule, and a mock API built from the OpenAPI document.

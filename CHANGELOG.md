# Changelog

All notable changes to this project will be documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

### Added
- `wrap()` bills Anthropic web searches (`usage.server_tool_use.web_search_requests`) at $10 per 1,000, on top of the tokens: a model's new `webSearch` price, set on the Claude models; `track()` takes `webSearchRequests`
- `estimate(usage, model?)` — the USD cost of a planned call, without tracking it
- `canAfford(usage, model?)` — whether a planned call fits in what's left, so the call that would cross the limit is caught before it's made
- `breakdownByLabel()` — the cost per call label (`plan`, `execute`, …), in `breakdown()`'s shape; unlabelled calls are grouped under `''`
- `wrap()` reads Amazon Bedrock Converse responses: `usage.inputTokens` / `outputTokens`, with `cacheReadInputTokens` and `cacheWriteInputTokens` billed at the cache rates. They were rejected as an unrecognized shape
- Built-in pricing for Mistral Large 4 under its API names `mistral-large-4-0` and `mistral-large`: $0.70 / $2.10 per 1M tokens, cached input $0.07
- Built-in pricing for `claude-fable-5-2` ($8 / $40 per 1M tokens), `claude-opus-5-5` ($4 / $20) and `claude-sonnet-5-5` ($2 / $10). Their cache hits are billed below the usual 0.1x input: $0.20, $0.20 and $0.10 per 1M

### Fixed
- `AgentBudget.registerModel()` changed the prices of budgets already made without a `pricing` option, though it is documented to affect only future ones. Every budget now keeps the prices it was made with
- `warn` fired just under `warnAtPercent`: it compared `percentUsed`, which is rounded to 4 places, so $7.999999 of $10 (79.99999%) read as 80%. The threshold is now compared in microdollars, like `exceeded`
- A listener added during an `emit()` ran in that same emit, and one removed by an earlier listener was skipped; a listener that removed and re-added itself looped forever. `emit()` now calls the listeners there when it began, as Node's EventEmitter does
- `off(event, listener)` didn't remove a listener added with `once()`: `once()` registers a wrapper, so the listener still fired. `off()` now finds it by the listener you passed. Given one added by both `on()` and `once()`, it removes the most recently added, as Node's EventEmitter does
- `mistral-small-latest` was billed at $0.10 / $0.30 per 1M tokens. It serves Mistral Small 4 now, at $0.15 / $0.60
- `wrap()` given a model with no price, or no model and no default, made the call and then threw, so the call was paid for, its response was lost and nothing was tracked. It now throws `UnknownModelError` or `BudgetConfigError` before calling `fn`
- The README priced `o3` at $10 / $40 per 1M tokens, its price before OpenAI's June 2025 cut. The built-in table already bills $2 / $8 (cached input $0.50); the README now says the same and lists `o3`'s cache rate
- `track()`, `estimate()` and `canAfford()` given usage without `inputTokens` or `outputTokens` threw a `RangeError` about BigInt from the cost math. They now throw a `TypeError` naming the missing field, and given a provider's raw `response.usage` (`input_tokens`, `prompt_tokens`) say to pass the response to `wrap()`. The README's guard example passed `response.usage` to `track()` that way; it now uses `wrap()`
- Gemini calls that use tools (search grounding, URL context) were under-billed. What the tool returned is counted in `usageMetadata.toolUsePromptTokenCount`, apart from `promptTokenCount`; it is now tracked as input
- `claude-haiku-4-5-20251001` was priced at Claude Haiku 3.5's rates ($0.80 / $4.00 per 1M tokens). It is now Haiku 4.5's: $1.00 input, $5.00 output, $0.10 cache reads, $1.25 cache writes
- OpenAI responses no longer bill cached prompt tokens twice. `prompt_tokens` already includes `prompt_tokens_details.cached_tokens`, so `wrap()` now tracks only the uncached part as input and the cached part as cache reads
- `o3` was priced at its launch rates ($10 input, $40 output per 1M tokens). OpenAI cut them in June 2025; it is now $2.00 input, $8.00 output and $0.50 for cached input
- Built-in OpenAI models had no cached-input rate, so their cache reads fell back to the full input price. `gpt-4o`, `gpt-4o-mini`, `o1`, `o1-mini`, `o3-mini` and `o4-mini` now carry OpenAI's cached-input rates, e.g. $1.25 per 1M for `gpt-4o` instead of $2.50

## [1.0.0] — 2026-04-18

### Added
- `AgentBudget` class with full typed EventEmitter (`tick`, `warn`, `exceeded`, `reset`)
- `track(usage, model?, label?)` — manual call tracking with per-call labels
- `wrap(fn, model?, opts?)` — async LLM call wrapper with auto-extraction of Anthropic and OpenAI usage shapes
- `assertNotExceeded()` — pre-call guard that throws before spend happens
- `guardBefore` option on instance and per-`wrap()` call to prevent runaway spend
- BigInt microdollar arithmetic internally — eliminates float accumulation across thousands of calls
- O(1) `snapshot()` and O(distinct models) `breakdown()` — incremental running totals, no re-reduction on each call
- `throwOnExceeded` — `BudgetExceededError` includes both snapshot and the triggering `CallEntry`
- `warn` fires exactly once per budget cycle; resets with `.reset()`
- `exceeded` fires exactly once per budget cycle; resets with `.reset()`
- Instance-level pricing via `options.pricing` — does NOT mutate the global registry
- `AgentBudget.registerModel(key, inputPer1M, outputPer1M, cachePricing?)` — global registry with input validation
- `AgentBudget.listModels()` — returns a copy of the global pricing registry
- Dual ESM + CJS build with proper `exports` map and `types` field per condition
- Full TypeScript types: `BudgetSnapshot`, `CallEntry`, `ModelBreakdown`, `ModelPricing`, `BudgetEventMap`
- Named error classes: `BudgetExceededError`, `BudgetConfigError`, `UnknownModelError` — all with `code` discriminants
- Cache token pricing support for Anthropic (cache read / cache write) and OpenAI (cached prompt tokens)
- 40 tests covering construction, tracking, events, errors, immutability, float drift, reset cycles, and edge cases
- Built-in pricing for: Claude Opus/Sonnet/Haiku (Anthropic), GPT-4o/o1/o3/o4 (OpenAI), Gemini 2.0/1.5 (Google), Llama 3.x (Meta), Mistral Large/Small/Codestral
- Zero runtime dependencies
- Node.js ≥ 18 required (BigInt + ESM)

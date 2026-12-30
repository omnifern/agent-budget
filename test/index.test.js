/**
 * agent-budget test suite
 * Pure Node.js — no test framework needed.
 * Run: node test/index.test.js
 */

import assert from 'node:assert/strict';

// We test the source directly (pre-build) by importing via ts-node or after build.
// For simplicity, import the compiled ESM if built, or the source via tsx.
// This file is run after `npm run build`.
const { AgentBudget, BudgetExceededError, BudgetConfigError, UnknownModelError } =
  await import('../dist/esm/index.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    const r = fn();
    if (r instanceof Promise) {
      r.then(() => { console.log(`  ✅ ${name}`); passed++; })
       .catch(e => { console.error(`  ❌ ${name}\n     ${e.message}`); failed++; });
    } else {
      console.log(`  ✅ ${name}`);
      passed++;
    }
  } catch (e) {
    console.error(`  ❌ ${name}\n     ${e.message}`);
    failed++;
  }
}

function assertClose(a, b, tol = 1e-9, msg = '') {
  assert(Math.abs(a - b) < tol, `${msg} expected ${b}, got ${a} (diff=${Math.abs(a-b)})`);
}

// ─── 1. Construction ───────────────────────────────────────────────────────────
console.log('\n── Construction ──');

test('default options', () => {
  const b = new AgentBudget();
  assert.equal(b.limitUSD, 1.00);
  assert.equal(b.warnAtPercent, 80);
  assert.equal(b.defaultModel, null);
  assert.equal(b.throwOnExceeded, false);
  assert.equal(b.guardBefore, false);
});

test('rejects limitUSD <= 0', () => {
  assert.throws(() => new AgentBudget({ limitUSD: 0 }), BudgetConfigError);
  assert.throws(() => new AgentBudget({ limitUSD: -5 }), BudgetConfigError);
});

test('rejects non-finite limitUSD', () => {
  assert.throws(() => new AgentBudget({ limitUSD: Infinity }), BudgetConfigError);
  assert.throws(() => new AgentBudget({ limitUSD: NaN }), BudgetConfigError);
});

test('rejects warnAtPercent out of range', () => {
  assert.throws(() => new AgentBudget({ warnAtPercent: -1 }), BudgetConfigError);
  assert.throws(() => new AgentBudget({ warnAtPercent: 101 }), BudgetConfigError);
});

// ─── 2. track() ────────────────────────────────────────────────────────────────
console.log('\n── track() ──');

test('basic cost calculation', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  const snap = b.track({ inputTokens: 1_000_000, outputTokens: 1_000_000 });
  // gpt-4o-mini: $0.15/M in, $0.60/M out → $0.75 total
  assertClose(snap.usedUSD, 0.75, 1e-7, 'cost');
  assert.equal(snap.calls, 1);
  assert.equal(snap.totalInputTokens, 1_000_000);
  assert.equal(snap.totalOutputTokens, 1_000_000);
});

test('throws on missing model', () => {
  const b = new AgentBudget({ limitUSD: 10 });
  assert.throws(() => b.track({ inputTokens: 100, outputTokens: 100 }), BudgetConfigError);
});

test('throws on unknown model', () => {
  const b = new AgentBudget({ limitUSD: 10 });
  assert.throws(() => b.track({ inputTokens: 100, outputTokens: 100 }, 'does-not-exist-v999'), UnknownModelError);
});

test('rejects negative tokens', () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 10 });
  assert.throws(() => b.track({ inputTokens: -1, outputTokens: 100 }), TypeError);
});

test('rejects NaN tokens', () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 10 });
  assert.throws(() => b.track({ inputTokens: NaN, outputTokens: 100 }), TypeError);
});

test('rejects fractional tokens', () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 10 });
  assert.throws(() => b.track({ inputTokens: 1.5, outputTokens: 100 }), TypeError);
});

test('rejects usage without its token counts, naming the field, and tracks nothing', () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 10 });
  assert.throws(() => b.track({ outputTokens: 100 }), { name: 'TypeError', message: /usage\.inputTokens is required\.$/ });
  assert.throws(() => b.track({ inputTokens: 100 }), { name: 'TypeError', message: /usage\.outputTokens is required\.$/ });
  assert.throws(() => b.track(null), { name: 'TypeError', message: /usage must be an object/ });
  assert.throws(() => b.estimate({ inputTokens: 100 }), { name: 'TypeError', message: /usage\.outputTokens is required/ });
  assert.equal(b.callCount, 0);
});

test('a provider\'s raw usage passed to track() says to use wrap(), not a BigInt RangeError', () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 10 });
  for (const raw of [
    { input_tokens: 100, output_tokens: 50 },             // Anthropic, OpenAI Responses
    { prompt_tokens: 100, completion_tokens: 50 },        // OpenAI Chat Completions
  ]) {
    assert.throws(() => b.track(raw), { name: 'TypeError', message: /usage\.inputTokens is required\. This looks like a provider's raw usage: pass the whole response to wrap\(\)/ });
  }
  assert.equal(b.snapshot().totalInputTokens, 0);
});

test('returns frozen snapshot', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  const snap = b.track({ inputTokens: 100, outputTokens: 100 });
  assert(Object.isFrozen(snap));
});

test('accumulates correctly across many calls (float drift check)', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 1000 });
  // 10k calls of 1 input token each — classic float drift scenario
  for (let i = 0; i < 10_000; i++) {
    b.track({ inputTokens: 1, outputTokens: 0 });
  }
  // Expected: 10_000 / 1_000_000 * 0.15 = $0.0015
  assertClose(b.usedUSD, 0.0015, 1e-9, 'accumulated cost after 10k calls');
});

test('labels are stored on call entries', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  b.track({ inputTokens: 100, outputTokens: 50 }, undefined, 'my-step');
  assert.equal(b.log()[0].label, 'my-step');
});

// ─── 3. Events ────────────────────────────────────────────────────────────────
console.log('\n── Events ──');

test('tick fires on every call', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  let ticks = 0;
  b.on('tick', () => ticks++);
  b.track({ inputTokens: 100, outputTokens: 100 });
  b.track({ inputTokens: 100, outputTokens: 100 });
  b.track({ inputTokens: 100, outputTokens: 100 });
  assert.equal(ticks, 3);
});

test('warn fires exactly once', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 0.001, warnAtPercent: 50 });
  let warns = 0;
  b.on('warn', () => warns++);
  for (let i = 0; i < 20; i++) b.track({ inputTokens: 10_000, outputTokens: 1_000 });
  assert.equal(warns, 1, `warn fired ${warns} times, expected 1`);
});

test('warn waits for the percent itself, not a rounding of it', () => {
  // $7.999999 of $10 is 79.99999%: percentUsed rounds it to 80, and warn fired a token early
  const b = new AgentBudget({ model: 'p', limitUSD: 10, warnAtPercent: 80, pricing: { p: { input: 1, output: 1 } } });
  let warned = 0;
  b.on('warn', () => warned++);
  b.track({ inputTokens: 7_999_999, outputTokens: 0 });
  assert.equal(warned, 0);
  b.track({ inputTokens: 1, outputTokens: 0 });
  assert.equal(warned, 1);
});

test('exceeded fires exactly once', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 0.00001 });
  let exceeded = 0;
  b.on('exceeded', () => exceeded++);
  for (let i = 0; i < 10; i++) {
    try { b.track({ inputTokens: 100_000, outputTokens: 100_000 }); } catch {}
  }
  assert.equal(exceeded, 1, `exceeded fired ${exceeded} times, expected 1`);
});

test('warn snapshot has warned=true', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 0.001, warnAtPercent: 10 });
  let warnSnap = null;
  b.on('warn', snap => { warnSnap = snap; });
  b.track({ inputTokens: 100_000, outputTokens: 10_000 });
  assert(warnSnap !== null);
  assert(warnSnap.warned === true);
});

test('.once() works', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  let count = 0;
  b.once('tick', () => count++);
  b.track({ inputTokens: 100, outputTokens: 100 });
  b.track({ inputTokens: 100, outputTokens: 100 });
  assert.equal(count, 1);
});

test('.off() removes listener', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  let count = 0;
  const fn = () => count++;
  b.on('tick', fn);
  b.track({ inputTokens: 100, outputTokens: 100 });
  b.off('tick', fn);
  b.track({ inputTokens: 100, outputTokens: 100 });
  assert.equal(count, 1);
});

test('.off() removes a listener added with .once() before it fires', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  let count = 0;
  const fn = () => count++;
  b.once('tick', fn);
  b.off('tick', fn);
  assert.equal(b.listenerCount('tick'), 0);
  b.track({ inputTokens: 100, outputTokens: 100 });
  assert.equal(count, 0);
});

test('a listener added or removed during an emit takes effect from the next one, as in Node', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  const seen = [];
  const late = () => seen.push('late');
  const doomed = () => seen.push('doomed');
  b.on('tick', () => {
    seen.push('first');
    b.on('tick', late);
    b.off('tick', doomed);
  });
  b.on('tick', doomed);
  b.track({ inputTokens: 100, outputTokens: 100 });
  assert.deepEqual(seen, ['first', 'doomed']);
  seen.length = 0;
  b.track({ inputTokens: 100, outputTokens: 100 });
  assert.deepEqual(seen, ['first', 'late']);

  const c = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  let calls = 0;
  const again = () => {
    calls++;
    c.off('tick', again);
    c.on('tick', again);   // re-adding itself must not run it again in the same emit
  };
  c.on('tick', again);
  c.track({ inputTokens: 100, outputTokens: 100 });
  assert.equal(calls, 1);
});

test('.off() removes the most recently added of an .on() and a .once() of one listener', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  let count = 0;
  const fn = () => count++;
  b.on('tick', fn);
  b.once('tick', fn);
  b.off('tick', fn);   // the once() goes, the on() keeps firing
  b.track({ inputTokens: 100, outputTokens: 100 });
  b.track({ inputTokens: 100, outputTokens: 100 });
  assert.equal(count, 2);

  const c = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  let fired = 0;
  const gn = () => fired++;
  c.once('tick', gn);
  c.on('tick', gn);
  c.off('tick', gn);   // the on() goes, the once() fires one time
  c.track({ inputTokens: 100, outputTokens: 100 });
  c.track({ inputTokens: 100, outputTokens: 100 });
  assert.equal(fired, 1);
});

test('reset emits reset event', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  let fired = false;
  b.on('reset', () => { fired = true; });
  b.reset();
  assert(fired);
});

// ─── 4. throwOnExceeded ────────────────────────────────────────────────────────
console.log('\n── throwOnExceeded ──');

test('throws BudgetExceededError with correct shape', () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 0.000001, throwOnExceeded: true });
  assert.throws(
    () => b.track({ inputTokens: 10_000, outputTokens: 5_000 }),
    (err) => {
      assert(err instanceof BudgetExceededError);
      assert.equal(err.code, 'BUDGET_EXCEEDED');
      assert(err.snapshot !== undefined);
      assert(err.entry   !== undefined);
      return true;
    },
  );
});

test('call IS logged even when throwOnExceeded throws', () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 0.000001, throwOnExceeded: true });
  try { b.track({ inputTokens: 10_000, outputTokens: 5_000 }); } catch {}
  assert.equal(b.callCount, 1);
});

// ─── 5. assertNotExceeded ─────────────────────────────────────────────────────
console.log('\n── assertNotExceeded ──');

test('does not throw when under limit', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  b.assertNotExceeded(); // should not throw
});

test('throws when over limit', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 0.000001 });
  try { b.track({ inputTokens: 100_000, outputTokens: 100_000 }); } catch {}
  assert.throws(() => b.assertNotExceeded(), BudgetExceededError);
});

// ─── 6. wrap() ────────────────────────────────────────────────────────────────
console.log('\n── wrap() ──');

test('extracts Anthropic shape', async () => {
  const b = new AgentBudget({ model: 'claude-sonnet-4-20250514', limitUSD: 10 });
  const fakeAnthropicResponse = {
    id: 'msg_123',
    usage: { input_tokens: 500, output_tokens: 200, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 },
  };
  await b.wrap(async () => fakeAnthropicResponse, 'claude-sonnet-4-20250514');
  assert.equal(b.callCount, 1);
  const entry = b.log()[0];
  assert.equal(entry.inputTokens, 500);
  assert.equal(entry.outputTokens, 200);
  assert.equal(entry.cacheReadTokens, 100);
});

test('extracts OpenAI shape', async () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 10 });
  const fakeOpenAIResponse = {
    id: 'chatcmpl_abc',
    usage: { prompt_tokens: 800, completion_tokens: 300, prompt_tokens_details: { cached_tokens: 200 } },
  };
  await b.wrap(async () => fakeOpenAIResponse, 'gpt-4o');
  assert.equal(b.callCount, 1);
  const entry = b.log()[0];
  assert.equal(entry.inputTokens, 600);   // prompt_tokens includes the 200 cached
  assert.equal(entry.outputTokens, 300);
  assert.equal(entry.cacheReadTokens, 200);
});

test('extracts a Mistral chat response (OpenAI-compatible usage) and prices it', async () => {
  // Mistral's chat completions return usage as { prompt_tokens, completion_tokens, total_tokens },
  // with no prompt_tokens_details: all of it is billed at the input rate, none as cache.
  const b = new AgentBudget({ model: 'mistral-large-latest', limitUSD: 10 });
  await b.wrap(async () => ({
    id: 'cmpl-e5cc70bb28c444948073e77776eb30ef',
    object: 'chat.completion',
    model: 'mistral-large-latest',
    usage: { prompt_tokens: 1_000_000, completion_tokens: 500_000, total_tokens: 1_500_000 },
  }), 'mistral-large-latest');
  const entry = b.log()[0];
  assert.equal(entry.inputTokens, 1_000_000);
  assert.equal(entry.outputTokens, 500_000);
  assert.equal(entry.cacheReadTokens, 0);
  assert.equal(b.snapshot().usedUSD, 5);   // $2.00 per 1M input + $6.00 per 1M output x 0.5
});

test('prices Mistral Small 4 as mistral-small-latest and Mistral Large 4 by its API names', () => {
  const b = new AgentBudget({ limitUSD: 10 });
  const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000 };
  assert.equal(b.estimate(usage, 'mistral-small-latest'), 0.75);   // $0.15 + $0.60
  assert.equal(b.estimate(usage, 'mistral-large-4-0'), 2.8);       // $0.70 + $2.10
  assert.equal(b.estimate(usage, 'mistral-large'), 2.8);
});

test('OpenAI cached prompt tokens are billed once, not twice', async () => {
  const b = new AgentBudget({ limitUSD: 10, pricing: { 'oai-test': { input: 2, output: 8, cacheRead: 0.5 } } });
  await b.wrap(async () => ({
    usage: { prompt_tokens: 1_000_000, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 400_000 } },
  }), 'oai-test');
  // 600k uncached at $2/1M + 400k cached at $0.50/1M = $1.20 + $0.20
  assertClose(b.usedUSD, 1.40);
});

test('built-in OpenAI models bill cached prompt tokens at their cached-input rate', async () => {
  const b = new AgentBudget({ limitUSD: 10 });
  await b.wrap(async () => ({
    usage: { prompt_tokens: 1_000_000, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 400_000 } },
  }), 'gpt-4o');
  // 600k uncached at $2.50/1M + 400k cached at $1.25/1M = $1.50 + $0.50 (not $2.50 at the full rate)
  assertClose(b.usedUSD, 2.00);
  assertClose(b.estimate({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }, 'gpt-4o-mini'), 0.075);
  assertClose(b.estimate({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }, 'o4-mini'), 0.275);
  assertClose(b.estimate({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }, 'o3'), 0.50);
});

test('OpenAI Responses API cached input tokens are billed once, at the cache rate', async () => {
  const b = new AgentBudget({ limitUSD: 10, pricing: { 'oai-test': { input: 2, output: 8, cacheRead: 0.5 } } });
  await b.wrap(async () => ({
    usage: {
      input_tokens: 1_000_000, input_tokens_details: { cached_tokens: 400_000 },
      output_tokens: 0, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 1_000_000,
    },
  }), 'oai-test');
  const entry = b.log()[0];
  assert.equal(entry.inputTokens, 600_000);
  assert.equal(entry.cacheReadTokens, 400_000);
  // 600k uncached at $2/1M + 400k cached at $0.50/1M = $1.20 + $0.20
  assertClose(b.usedUSD, 1.40);
});

test('Anthropic usage (no input_tokens_details) still reads input_tokens as uncached', async () => {
  const b = new AgentBudget({ limitUSD: 10, pricing: { 'ant-test': { input: 2, output: 8, cacheRead: 0.5 } } });
  await b.wrap(async () => ({
    usage: { input_tokens: 600_000, output_tokens: 0, cache_read_input_tokens: 400_000, cache_creation_input_tokens: null },
  }), 'ant-test');
  assert.equal(b.log()[0].inputTokens, 600_000);
  assertClose(b.usedUSD, 1.40);
});

test('Gemini usageMetadata is read: cached split out, thinking billed as output', async () => {
  const b = new AgentBudget({ limitUSD: 10, pricing: { 'gem-test': { input: 2, output: 8, cacheRead: 0.5 } } });
  await b.wrap(async () => ({
    candidates: [],
    usageMetadata: {
      promptTokenCount: 1_000_000, cachedContentTokenCount: 400_000,
      candidatesTokenCount: 100_000, thoughtsTokenCount: 50_000, totalTokenCount: 1_150_000,
    },
  }), 'gem-test');
  const entry = b.log()[0];
  assert.equal(entry.inputTokens, 600_000);
  assert.equal(entry.cacheReadTokens, 400_000);
  assert.equal(entry.outputTokens, 150_000);
  // 600k at $2 + 400k at $0.50 + 150k at $8 = $1.20 + $0.20 + $1.20
  assertClose(b.usedUSD, 2.60);
});

test('Gemini tool-use prompt tokens (search grounding, URL context) are billed as input', async () => {
  const b = new AgentBudget({ limitUSD: 10, pricing: { 'gem-test': { input: 2, output: 8 } } });
  await b.wrap(async () => ({
    usageMetadata: {
      promptTokenCount: 100_000, toolUsePromptTokenCount: 400_000,
      candidatesTokenCount: 50_000, totalTokenCount: 550_000,
    },
  }), 'gem-test');
  assert.equal(b.log()[0].inputTokens, 500_000);
  // 500k at $2 + 50k at $8 = $1.00 + $0.40
  assertClose(b.usedUSD, 1.40);
  await b.wrap(async () => ({ usage_metadata: { prompt_token_count: 10, tool_use_prompt_token_count: 5, candidates_token_count: 1 } }), 'gem-test');
  assert.equal(b.log()[1].inputTokens, 15);
});

test('Gemini usage_metadata in snake_case is read the same way', async () => {
  const b = new AgentBudget({ limitUSD: 10, pricing: { 'gem-test': { input: 2, output: 8 } } });
  await b.wrap(async () => ({ usage_metadata: { prompt_token_count: 1000, candidates_token_count: 200 } }), 'gem-test');
  assert.equal(b.log()[0].inputTokens, 1000);
  assert.equal(b.log()[0].outputTokens, 200);
});

test('Amazon Bedrock Converse usage is read: camelCase, cache reads and writes apart from input', async () => {
  const b = new AgentBudget({ limitUSD: 10, pricing: { 'br-test': { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 2.5 } } });
  await b.wrap(async () => ({
    output: { message: { role: 'assistant', content: [{ text: 'ok' }] } },
    stopReason: 'end_turn',
    usage: {
      inputTokens: 500_000, outputTokens: 100_000, totalTokens: 1_200_000,
      cacheReadInputTokens: 400_000, cacheWriteInputTokens: 200_000,
    },
  }), 'br-test');
  const entry = b.log()[0];
  assert.equal(entry.inputTokens, 500_000);
  assert.equal(entry.outputTokens, 100_000);
  assert.equal(entry.cacheReadTokens, 400_000);
  assert.equal(entry.cacheWriteTokens, 200_000);
  // 500k at $2 + 100k at $8 + 400k at $0.50 + 200k at $2.50 = $1.00 + $0.80 + $0.20 + $0.50
  assertClose(b.usedUSD, 2.50);
  await b.wrap(async () => ({ usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }), 'br-test');
  assert.equal(b.log()[1].cacheReadTokens, 0);
});

test('Anthropic 1-hour cache writes are billed at 2x input, 5-minute ones at the cacheWrite rate', async () => {
  const b = new AgentBudget({ limitUSD: 10, pricing: { 'ant-test': { input: 2, output: 8, cacheWrite: 2.5 } } });
  await b.wrap(async () => ({
    usage: {
      input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000,
      cache_creation: { ephemeral_5m_input_tokens: 600_000, ephemeral_1h_input_tokens: 400_000 },
    },
  }), 'ant-test');
  // 600k at $2.50 + 400k at $4.00 (2 x $2) = $1.50 + $1.60
  assertClose(b.usedUSD, 3.10);
  assert.equal(b.log()[0].cacheWriteTokens, 1_000_000);
});

test('a model can set its own 1-hour write rate; without the breakdown every write is a 5-minute one', async () => {
  const b = new AgentBudget({ limitUSD: 10, pricing: { 'x': { input: 2, output: 8, cacheWrite: 2.5, cacheWrite1h: 3 } } });
  b.track({ inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000, cacheWrite1hTokens: 1_000_000 }, 'x');
  assertClose(b.usedUSD, 3.00);
  b.track({ inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000 }, 'x');
  assertClose(b.usedUSD, 5.50);
});

test('Anthropic web searches are billed per search, $10 per 1,000, on top of the tokens', async () => {
  const b = new AgentBudget({ limitUSD: 10 });
  await b.wrap(async () => ({
    usage: { input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 3, web_fetch_requests: 2 } },
  }), 'claude-sonnet-5-5');
  // 3 searches at $0.01; web fetch isn't metered
  assertClose(b.usedUSD, 0.03);
  b.track({ inputTokens: 0, outputTokens: 0, webSearchRequests: 2 }, 'claude-sonnet-5-5');
  assertClose(b.usedUSD, 0.05);
  // a model with no search price set bills its tokens only
  b.track({ inputTokens: 0, outputTokens: 0, webSearchRequests: 5 }, 'gpt-4o');
  assertClose(b.usedUSD, 0.05);
  assert.throws(() => b.track({ inputTokens: 0, outputTokens: 0, webSearchRequests: -1 }, 'claude-sonnet-5-5'));
});

test('guardBefore prevents call when exceeded', async () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 0.000001, guardBefore: true });
  try { await b.wrap(async () => ({ usage: { prompt_tokens: 100_000, completion_tokens: 50_000 } })); } catch {}
  // Now budget is exceeded; next call should be blocked before fn() runs
  let fnCalled = false;
  await assert.rejects(
    () => b.wrap(async () => { fnCalled = true; return {}; }),
    BudgetExceededError,
  );
  assert.equal(fnCalled, false, 'fn should not have been called');
});

test('wrap refuses an unknown or missing model before making the call', async () => {
  const b = new AgentBudget({ limitUSD: 10 });
  let calls = 0;
  const call = async () => { calls++; return { usage: { prompt_tokens: 100, completion_tokens: 50 } }; };
  // a typo'd model used to be found only after the call was made (and paid for), and the response was lost
  await assert.rejects(() => b.wrap(call, 'gpt-4o-typo'), UnknownModelError);
  await assert.rejects(() => b.wrap(call), BudgetConfigError);
  assert.equal(calls, 0, 'fn should not have been called');
  assert.equal(b.callCount, 0);
});

test('wrap passes label to entry', async () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  const fakeResp = { usage: { prompt_tokens: 100, completion_tokens: 50 } };
  await b.wrap(async () => fakeResp, 'gpt-4o-mini', { label: 'classify-step' });
  assert.equal(b.log()[0].label, 'classify-step');
});

// ─── 7. breakdown() ───────────────────────────────────────────────────────────
console.log('\n── breakdown() ──');

test('breakdown is O(models) not O(calls)', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 1000 });
  for (let i = 0; i < 1000; i++) b.track({ inputTokens: 100, outputTokens: 50 });
  const bd = b.breakdown();
  assert.equal(Object.keys(bd).length, 1);
  assert.equal(bd['gpt-4o-mini'].calls, 1000);
});

test('breakdown sharePercent sums to ~100', () => {
  const b = new AgentBudget({ limitUSD: 100 });
  b.track({ inputTokens: 100_000, outputTokens: 50_000 }, 'gpt-4o');
  b.track({ inputTokens: 100_000, outputTokens: 50_000 }, 'gpt-4o-mini');
  b.track({ inputTokens: 100_000, outputTokens: 50_000 }, 'claude-sonnet-4-20250514');
  const bd = b.breakdown();
  const total = Object.values(bd).reduce((s, v) => s + v.sharePercent, 0);
  assertClose(total, 100, 0.1, 'sharePercent sum');
});

// ─── 8. log() immutability ────────────────────────────────────────────────────
console.log('\n── log() immutability ──');

test('log() returns a copy — mutating it does not affect internal state', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  b.track({ inputTokens: 100, outputTokens: 50 });
  const log = b.log();
  log.splice(0, 1); // remove entry from returned array
  assert.equal(b.log().length, 1, 'internal call log should be unaffected');
});

test('call entries are frozen', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  b.track({ inputTokens: 100, outputTokens: 50 });
  const entry = b.log()[0];
  assert(Object.isFrozen(entry));
});

// ─── 9. reset() ───────────────────────────────────────────────────────────────
console.log('\n── reset() ──');

test('reset clears all state', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 10 });
  b.track({ inputTokens: 100_000, outputTokens: 50_000 });
  b.reset();
  const snap = b.snapshot();
  assert.equal(snap.usedUSD, 0);
  assert.equal(snap.calls, 0);
  assert.equal(snap.totalInputTokens, 0);
  assert.equal(snap.exceeded, false);
  assert.equal(snap.warned, false);
  assert.deepEqual(b.breakdown(), {});
});

test('warn fires again after reset', () => {
  const b = new AgentBudget({ model: 'gpt-4o-mini', limitUSD: 0.001, warnAtPercent: 10 });
  let warns = 0;
  b.on('warn', () => warns++);
  b.track({ inputTokens: 500_000, outputTokens: 50_000 });
  b.reset();
  b.track({ inputTokens: 500_000, outputTokens: 50_000 });
  assert.equal(warns, 2, `Expected 2 warn events (one per cycle), got ${warns}`);
});

// ─── 10. Instance pricing ─────────────────────────────────────────────────────
console.log('\n── Instance pricing override ──');

test('instance pricing does not mutate global registry', () => {
  const customPricing = { 'my-private-model': { input: 0.00, output: 0.00 } };
  const b = new AgentBudget({ limitUSD: 10, pricing: customPricing });
  b.track({ inputTokens: 100_000, outputTokens: 100_000 }, 'my-private-model');
  assert.equal(b.usedUSD, 0); // free model

  // Another instance without the override should NOT know about this model
  const b2 = new AgentBudget({ limitUSD: 10 });
  assert.throws(() => b2.track({ inputTokens: 100, outputTokens: 100 }, 'my-private-model'), UnknownModelError);
});

test('instance pricing merges with global (can still use built-ins)', () => {
  const b = new AgentBudget({
    limitUSD: 10,
    pricing: { 'my-local-llm': { input: 0.00, output: 0.00 } },
  });
  b.track({ inputTokens: 100, outputTokens: 100 }, 'gpt-4o-mini'); // built-in still works
  b.track({ inputTokens: 100, outputTokens: 100 }, 'my-local-llm');
  assert.equal(b.callCount, 2);
});

// ─── 11. registerModel() ──────────────────────────────────────────────────────
console.log('\n── AgentBudget.registerModel() ──');

test('registered model is available globally', () => {
  AgentBudget.registerModel('test-global-model', 1.00, 2.00);
  const b = new AgentBudget({ limitUSD: 10 });
  b.track({ inputTokens: 1_000_000, outputTokens: 1_000_000 }, 'test-global-model');
  assertClose(b.usedUSD, 3.00, 1e-6, 'global model cost');
});

test('registerModel leaves the budgets already made as they were', () => {
  const before = new AgentBudget({ limitUSD: 10, model: 'gpt-4o' });
  const { input, output } = AgentBudget.listModels()['gpt-4o'];
  try {
    AgentBudget.registerModel('gpt-4o', 100, 100);
    assertClose(before.estimate({ inputTokens: 1_000_000, outputTokens: 0 }), input, 1e-6, 'old price');
    const after = new AgentBudget({ limitUSD: 1000, model: 'gpt-4o' });
    assertClose(after.estimate({ inputTokens: 1_000_000, outputTokens: 0 }), 100, 1e-6, 'new price');
  } finally {
    AgentBudget.registerModel('gpt-4o', input, output, { cacheReadPer1M: 1.25 });
  }
});

test('registerModel validates inputs', () => {
  assert.throws(() => AgentBudget.registerModel('', 1, 1), BudgetConfigError);
  assert.throws(() => AgentBudget.registerModel('x', -1, 1), BudgetConfigError);
  assert.throws(() => AgentBudget.registerModel('x', 1, -1), BudgetConfigError);
});

// ─── 12. snapshot() zero-limit guard ─────────────────────────────────────────
console.log('\n── Edge cases ──');

test('snapshot percentUsed does not produce Infinity or NaN', () => {
  // limitUSD validation prevents 0, but let's test normal small limits
  const b = new AgentBudget({ limitUSD: 0.000001, model: 'gpt-4o-mini' });
  const snap = b.snapshot();
  assert(Number.isFinite(snap.percentUsed));
  assert(!Number.isNaN(snap.percentUsed));
});

test('zero-token call is valid and costs $0', () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 10 });
  const snap = b.track({ inputTokens: 0, outputTokens: 0 });
  assert.equal(snap.usedUSD, 0);
  assert.equal(snap.calls, 1);
});

// ─── Before a call: estimate and canAfford ──
console.log('\n── Estimate and canAfford ──');

test('estimate prices a call without tracking it', () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 10 });
  assertClose(b.estimate({ inputTokens: 1_000_000, outputTokens: 100_000 }), 3.5);
  assert.equal(b.callCount, 0);
  assert.equal(b.usedUSD, 0);
});

test('canAfford catches the call that would push past the limit', () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 5 });
  b.track({ inputTokens: 1_000_000, outputTokens: 0 });            // $2.50 used
  assert.equal(b.exceeded, false);
  assert.equal(b.canAfford({ inputTokens: 1_000_000, outputTokens: 0 }), true);   // exactly $5.00: fits
  assert.equal(b.canAfford({ inputTokens: 1_000_000, outputTokens: 1 }), false);  // a hair over: doesn't
});

test('estimate and canAfford need a model and a known one', () => {
  const b = new AgentBudget({ limitUSD: 1 });
  assert.throws(() => b.estimate({ inputTokens: 1, outputTokens: 1 }), BudgetConfigError);
  assert.throws(() => b.canAfford({ inputTokens: 1, outputTokens: 1 }, 'no-such-model'), UnknownModelError);
});

test('Claude Haiku 4.5 is priced as Haiku 4.5, not Haiku 3.5', () => {
  // $1 / $5 per 1M tokens; cache reads 0.1x input, 5-minute cache writes 1.25x input
  const b = new AgentBudget({ model: 'claude-haiku-4-5-20251001', limitUSD: 100 });
  assertClose(b.estimate({ inputTokens: 1_000_000, outputTokens: 1_000_000 }), 6.0);
  assertClose(b.estimate({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }), 0.10);
  assertClose(b.estimate({ inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000 }), 1.25);
});

test('the Claude 5.x models are built in, with their lower cache-hit rates', () => {
  const cases = [
    // model, input + output per 1M each, cache read, 5-minute write, 1-hour write (2x input)
    ['claude-fable-5-2', 48.0, 0.20, 10.0, 16.0],
    ['claude-opus-5-5', 24.0, 0.20, 5.0, 8.0],
    ['claude-sonnet-5-5', 12.0, 0.10, 2.5, 4.0],
  ];
  for (const [model, io, read, write5m, write1h] of cases) {
    const b = new AgentBudget({ model, limitUSD: 100 });
    assertClose(b.estimate({ inputTokens: 1_000_000, outputTokens: 1_000_000 }), io);
    assertClose(b.estimate({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }), read);
    assertClose(b.estimate({ inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000 }), write5m);
    assertClose(b.estimate({ inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000, cacheWrite1hTokens: 1_000_000 }), write1h);
  }
});

test('breakdownByLabel sums each label, unlabelled calls under an empty string', () => {
  const b = new AgentBudget({ model: 'gpt-4o', limitUSD: 100 });
  b.track({ inputTokens: 1_000_000, outputTokens: 0 }, undefined, 'plan');      // $2.50
  b.track({ inputTokens: 1_000_000, outputTokens: 0 }, undefined, 'plan');      // $2.50
  b.track({ inputTokens: 0, outputTokens: 1_000_000 }, undefined, 'execute');   // $10.00
  b.track({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 2_000_000 });     // $2.50, no label
  const by = b.breakdownByLabel();
  assert.deepEqual(Object.keys(by).sort(), ['', 'execute', 'plan']);
  assert.equal(by.plan.calls, 2);
  assert.equal(by.plan.inputTokens, 2_000_000);
  assertClose(by.plan.costUSD, 5.0);
  assertClose(by.execute.costUSD, 10.0);
  assert.equal(by[''].cacheReadTokens, 2_000_000);
  assertClose(by.plan.sharePercent + by.execute.sharePercent + by[''].sharePercent, 100, 0.02);
  assert.deepEqual(Object.keys(b.breakdown()), ['gpt-4o']);                      // per model unchanged
  b.reset();
  assert.deepEqual(b.breakdownByLabel(), {});
});

// ─── Summary ──────────────────────────────────────────────────────────────────
// Give async tests time to settle
await new Promise(r => setTimeout(r, 100));

console.log(`\n${'─'.repeat(50)}`);
console.log(`  ${passed} passed  |  ${failed} failed`);
console.log(`${'─'.repeat(50)}\n`);

if (failed > 0) process.exit(1);

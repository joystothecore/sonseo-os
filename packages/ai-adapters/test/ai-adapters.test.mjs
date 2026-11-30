import test from "node:test";
import assert from "node:assert/strict";
import {
  createUsageLimiter,
  createDeterministicAdapter,
  createLocalOllamaAdapter,
  createSiwcAdapter,
  createAiRouter,
  isLoopbackUrl
} from "../src/index.js";

test("M1-02: deterministic adapter works offline at zero cost without consuming quota", async () => {
  const limiter = createUsageLimiter({ dailyLimit: 2, monthlyBudgetUsd: 0 });
  const router = createAiRouter({ usageLimiter: limiter, externalSendEnabled: false });

  const res = await router.generate({ provider: "deterministic", prompt: "합성 테스트 인사" });
  assert.equal(res.ok, true);
  assert.equal(res.modelCalled, false);
  assert.equal(res.provider, "deterministic");
  assert.equal(limiter.snapshot().used, 0);
});

test("M1-02: SIWC adapter enforces externalSendEnabled=false fail-closed with 0 calls", async () => {
  let invokeCount = 0;
  const siwc = createSiwcAdapter({
    model: "gpt-4o-mini",
    invokeFn: async () => {
      invokeCount += 1;
      return { text: "should not run" };
    }
  });
  const limiter = createUsageLimiter({ dailyLimit: 5, monthlyBudgetUsd: 2 });
  const router = createAiRouter({
    adapters: { siwc_bridge: siwc },
    usageLimiter: limiter,
    externalSendEnabled: false
  });

  const res = await router.generate({ provider: "siwc_bridge", prompt: "합성 SIWC 호출" });
  assert.equal(res.ok, false);
  assert.equal(res.code, "EXTERNAL_SEND_BLOCKED");
  assert.equal(res.modelCalled, false);
  assert.equal(invokeCount, 0);
  assert.equal(limiter.snapshot().used, 0);
});

test("M1-02: SIWC synthetic call succeeds within limit and blocks on KST daily limit exhaustion", async () => {
  let invokeCount = 0;
  const fixedNow = Date.parse("2026-11-30T06:00:00Z"); // 2026-11-30 15:00 KST
  const siwc = createSiwcAdapter({
    model: "gpt-4o-mini",
    estimatedCostUsd: 0.01,
    invokeFn: async ({ store, prompt }) => {
      invokeCount += 1;
      assert.equal(store, false, "SIWC calls must enforce store=false");
      return { text: `합성 응답: ${prompt}`, inputTokens: 20, outputTokens: 15, actualCostUsd: 0.01 };
    }
  });
  const limiter = createUsageLimiter({ dailyLimit: 2, monthlyBudgetUsd: 2, now: () => fixedNow });
  const router = createAiRouter({
    adapters: { siwc_bridge: siwc },
    usageLimiter: limiter,
    externalSendEnabled: true,
    now: () => fixedNow
  });

  const r1 = await router.generate({ provider: "siwc_bridge", prompt: "첫 번째 합성 질문" });
  const r2 = await router.generate({ provider: "siwc_bridge", prompt: "두 번째 합성 질문" });
  const r3 = await router.generate({ provider: "siwc_bridge", prompt: "세 번째 한도 초과 질문" });

  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r3.ok, false);
  assert.equal(r3.code, "gpt_internal_limit");
  assert.equal(r3.modelCalled, false);
  assert.equal(invokeCount, 2);
  assert.equal(limiter.snapshot(fixedNow).used, 2);
  assert.equal(limiter.snapshot(fixedNow).remaining, 0);
});

test("M1-02: monthly USD hard cap blocks before calling external provider", async () => {
  let invokeCount = 0;
  const siwc = createSiwcAdapter({
    model: "gpt-4o-mini",
    estimatedCostUsd: 1.5,
    invokeFn: async () => {
      invokeCount += 1;
      return { text: "합성 응답", actualCostUsd: 1.5 };
    }
  });
  const limiter = createUsageLimiter({ dailyLimit: 30, monthlyBudgetUsd: 2.0 });
  const router = createAiRouter({
    adapters: { siwc_bridge: siwc },
    usageLimiter: limiter,
    externalSendEnabled: true
  });

  const r1 = await router.generate({ provider: "siwc_bridge", prompt: "비용 1.5달러 호출" });
  const r2 = await router.generate({ provider: "siwc_bridge", prompt: "비용 누적 3.0달러 초과 호출" });

  assert.equal(r1.ok, true);
  assert.equal(r2.ok, false);
  assert.equal(r2.code, "MONTHLY_BUDGET_EXCEEDED");
  assert.equal(r2.modelCalled, false);
  assert.equal(invokeCount, 1);
  assert.equal(limiter.snapshot().monthlySpentUsd, 1.5);
});

test("M1-02: uncertain error consumes reservation with zero auto-retry", async () => {
  let invokeCount = 0;
  const siwc = createSiwcAdapter({
    model: "gpt-4o-mini",
    estimatedCostUsd: 0.01,
    invokeFn: async () => {
      invokeCount += 1;
      const err = new Error("Simulated timeout");
      err.name = "TimeoutError";
      throw err;
    }
  });
  const limiter = createUsageLimiter({ dailyLimit: 1, monthlyBudgetUsd: 2.0 });
  const router = createAiRouter({
    adapters: { siwc_bridge: siwc },
    usageLimiter: limiter,
    externalSendEnabled: true
  });

  const r1 = await router.generate({ provider: "siwc_bridge", prompt: "타임아웃 테스트" });
  assert.equal(r1.ok, false);
  assert.equal(r1.code, "MODEL_TIMEOUT_NO_RETRY");
  assert.equal(invokeCount, 1);
  // Quota must NOT be refunded after uncertain failure
  assert.equal(limiter.snapshot().used, 1);
  assert.equal(limiter.snapshot().remaining, 0);

  const r2 = await router.generate({ provider: "siwc_bridge", prompt: "재시도 차단 확인" });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, "gpt_internal_limit");
  assert.equal(invokeCount, 1);
});

test("M1-02: free Gemini API is permanently blocked even when externalSendEnabled=true", async () => {
  const router = createAiRouter({ externalSendEnabled: true });
  for (const blocked of ["gemini_free", "gemini_free_api", "google_gemini_free"]) {
    const res = await router.generate({ provider: blocked, prompt: "개인정보 테스트" });
    assert.equal(res.ok, false);
    assert.equal(res.code, "FREE_GEMINI_PII_BLOCKED");
    assert.equal(res.modelCalled, false);
  }
});

test("M1-02: local Ollama adapter enforces loopback-only URL and works with synthetic fetch", async () => {
  assert.equal(isLoopbackUrl("http://127.0.0.1:11434"), true);
  assert.equal(isLoopbackUrl("http://localhost:11434"), true);
  assert.equal(isLoopbackUrl("https://evil.example.com"), false);
  assert.equal(isLoopbackUrl("http://user:pass@127.0.0.1:11434"), false);
  assert.equal(isLoopbackUrl("http://127.0.0.1:11434/custom?x=1"), false);

  const badOllama = createLocalOllamaAdapter({ baseUrl: "https://remote.example.com" });
  const routerBad = createAiRouter({ adapters: { local_ollama: badOllama } });
  const blockedRes = await routerBad.generate({ provider: "local_ollama", prompt: "test" });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.code, "NON_LOOPBACK_LOCAL_URL_BLOCKED");

  let observedInit = null;
  const goodOllama = createLocalOllamaAdapter({
    baseUrl: "http://127.0.0.1:11434",
    model: "qwen2.5:7b",
    fetchFn: async (_url, init) => {
      observedInit = init;
      return {
        ok: true,
        async json() {
          return { response: "로컬 합성 요약 완료", prompt_eval_count: 10, eval_count: 8 };
        }
      };
    }
  });
  const routerGood = createAiRouter({ adapters: { local_ollama: goodOllama } });
  const okRes = await routerGood.generate({ provider: "local_ollama", prompt: "요약 테스트" });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.text, "로컬 합성 요약 완료");
  assert.equal(okRes.modelCalled, true);
  assert.equal(observedInit.redirect, "error", "Local Ollama must disable HTTP redirects");
});

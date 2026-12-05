import test from "node:test";
import assert from "node:assert/strict";
import { CORS_ERROR_MESSAGE, describeCorsError, isLikelyCorsError, withCorsMessage } from "../ipad/cors.js";

test("fetch TypeErrors from every engine are treated as CORS failures", () => {
  for (const message of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource.", ""]) {
    assert.equal(isLikelyCorsError(new TypeError(message)), true, message);
  }
  const named = new Error("Load failed");
  named.name = "TypeError";
  assert.equal(isLikelyCorsError(named), true);
});

test("errors that have an HTTP response or another cause are not CORS failures", () => {
  assert.equal(isLikelyCorsError(null), false);
  assert.equal(isLikelyCorsError("Failed to fetch"), false);
  assert.equal(isLikelyCorsError(new Error("Failed to fetch")), false);
  assert.equal(isLikelyCorsError(new TypeError("undefined is not a function")), false);
  const abort = new TypeError("Load failed");
  abort.name = "AbortError";
  assert.equal(isLikelyCorsError(abort), false);
  for (const name of ["TavilyError", "PlacesError"]) {
    const error = new TypeError("Failed to fetch");
    error.name = name;
    assert.equal(isLikelyCorsError(error), false);
  }
});

test("describeCorsError returns the explanation with an optional service prefix", () => {
  assert.equal(CORS_ERROR_MESSAGE, "此服務無法從瀏覽器直接連線（可能是 CORS 限制）。");
  assert.equal(describeCorsError(new TypeError("Failed to fetch")), CORS_ERROR_MESSAGE);
  assert.equal(describeCorsError(new TypeError("Failed to fetch"), "Tavily"), `Tavily：${CORS_ERROR_MESSAGE}`);
  assert.equal(describeCorsError(new Error("HTTP 401")), null);
});

test("withCorsMessage rewrites only CORS failures", async () => {
  await assert.rejects(
    withCorsMessage(() => { throw new TypeError("Load failed"); }, "Google 地圖"),
    (error) => error.message === `Google 地圖：${CORS_ERROR_MESSAGE}` && error.name === "CorsError",
  );
  const original = new Error("Tavily API key 無效");
  await assert.rejects(withCorsMessage(async () => { throw original; }), (error) => error === original);
  assert.equal(await withCorsMessage(async () => 42), 42);
});

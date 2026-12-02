import test from "node:test";
import assert from "node:assert/strict";
import { friendlyApiError } from "../js/gemini.js";
import {
  buildFindPlaceDeclaration,
  buildFindPlaceRules,
  checkMapsKey,
  runPlaceSearch,
} from "../js/places.js";

function recordingFetch(payload, { ok = true, status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    return { ok, status, json: async () => payload };
  };
  return { calls, fetchImpl };
}

const SAMPLE = {
  places: [
    {
      displayName: { text: "好咖啡" },
      formattedAddress: "臺北市中正區忠孝西路一段 1 號",
      rating: 4.5,
      userRatingCount: 120,
      currentOpeningHours: { openNow: true },
      googleMapsUri: "https://maps.google.com/?cid=1",
    },
    { displayName: { text: "舊店" }, googleMapsUri: "javascript:alert(1)", currentOpeningHours: { openNow: false } },
  ],
};

test("find_place posts to Places API (New) with the key and field mask in headers", async () => {
  const { calls, fetchImpl } = recordingFetch(SAMPLE);
  await runPlaceSearch("台北車站 咖啡廳", { apiKey: "maps-key", fetchImpl });
  const [call] = calls;
  assert.equal(call.url, "https://places.googleapis.com/v1/places:searchText");
  assert.equal(call.options.method, "POST");
  assert.equal(call.options.headers["X-Goog-Api-Key"], "maps-key");
  assert.match(call.options.headers["X-Goog-FieldMask"], /places\.displayName.*places\.googleMapsUri/);
  assert.equal(call.url.includes("maps-key"), false);
  assert.deepEqual(call.body, { textQuery: "台北車站 咖啡廳", languageCode: "zh-TW", maxResultCount: 5 });
});

test("find_place adds a 5 km location bias only when a location is given", async () => {
  const { calls, fetchImpl } = recordingFetch({ places: [] });
  await runPlaceSearch("拉麵", { apiKey: "k", location: { latitude: 25.04, longitude: 121.51 }, fetchImpl });
  await runPlaceSearch("拉麵", { apiKey: "k", location: { latitude: "x" }, fetchImpl });
  assert.deepEqual(calls[0].body.locationBias, {
    circle: { center: { latitude: 25.04, longitude: 121.51 }, radius: 5000 },
  });
  assert.equal("locationBias" in calls[1].body, false);
});

test("find_place normalizes places, drops non-https links and formats text", async () => {
  const { fetchImpl } = recordingFetch(SAMPLE);
  const { places, text } = await runPlaceSearch("q", { apiKey: "k", fetchImpl });
  assert.equal(places[0].mapsUrl, "https://maps.google.com/?cid=1");
  assert.equal(places[1].mapsUrl, "");
  assert.equal(places[1].rating, null);
  assert.equal(places[1].openNow, false);
  assert.equal(text.split("\n")[0], "好咖啡，臺北市中正區忠孝西路一段 1 號，評分 4.5（120 則評論），營業中");
  assert.equal(text.split("\n")[1], "舊店，目前休息");
});

test("find_place caps long queries and output text, and reports empty results", async () => {
  const long = { places: Array.from({ length: 5 }, () => ({ displayName: { text: "店".repeat(400) } })) };
  const { calls, fetchImpl } = recordingFetch(long);
  const { text } = await runPlaceSearch("字".repeat(500), { apiKey: "k", fetchImpl });
  assert.equal(calls[0].body.textQuery.length, 200);
  assert.equal(text.length, 1500);
  const empty = await runPlaceSearch("q", { apiKey: "k", fetchImpl: recordingFetch({}).fetchImpl });
  assert.equal(empty.text, "查無符合的地點。");
  await assert.rejects(runPlaceSearch("  ", { apiKey: "k", fetchImpl }), /缺少查詢內容/);
});

test("Places errors keep their own friendly messages", async () => {
  const failing = (status, error) => recordingFetch({ error }, { ok: false, status }).fetchImpl;
  const invalid = await runPlaceSearch("q", {
    apiKey: "bad",
    fetchImpl: failing(400, { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] }),
  }).catch((error) => error);
  assert.match(friendlyApiError(invalid), /Google Maps API key 無效/);
  const disabled = await runPlaceSearch("q", {
    apiKey: "k",
    fetchImpl: failing(403, { status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] }),
  }).catch((error) => error);
  assert.match(friendlyApiError(disabled), /尚未啟用 Places API/);
  const limited = await runPlaceSearch("q", { apiKey: "k", fetchImpl: failing(429, {}) }).catch((error) => error);
  assert.match(friendlyApiError(limited), /過於頻繁/);
  const other = await runPlaceSearch("q", { apiKey: "k", fetchImpl: failing(500, { message: "boom" }) }).catch((error) => error);
  assert.match(friendlyApiError(other), /狀態 500.*boom/);
});

test("checkMapsKey uses the IDs-only field mask and rejects an invalid key", async () => {
  const { calls, fetchImpl } = recordingFetch({});
  assert.equal(await checkMapsKey("k", { fetchImpl }), true);
  assert.equal(calls[0].options.headers["X-Goog-FieldMask"], "places.id");
  await assert.rejects(
    checkMapsKey("bad", {
      fetchImpl: recordingFetch({ error: { details: [{ reason: "API_KEY_INVALID" }] } }, { ok: false, status: 400 }).fetchImpl,
    }),
    /Google Maps API key 無效/,
  );
});

test("find_place declaration and rules mention search_web only when web search is available", () => {
  const withSearch = buildFindPlaceDeclaration({ webSearch: true });
  const without = buildFindPlaceDeclaration();
  assert.equal(withSearch.name, "find_place");
  assert.equal(withSearch.behavior, "NON_BLOCKING");
  assert.deepEqual(withSearch.parameters.required, ["query"]);
  assert.match(withSearch.description, /search_web/);
  assert.doesNotMatch(without.description, /search_web/);
  assert.match(buildFindPlaceRules({ webSearch: true }), /search_web/);
  assert.doesNotMatch(buildFindPlaceRules(), /search_web/);
});

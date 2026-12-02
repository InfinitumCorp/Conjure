// Interface translations: the committed catalogs stay in step with the English source, and the
// vendored runtime (public/i18n/i18n.js) picks, formats and looks up strings as the pages expect.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import catalogs from "../public/i18n/catalogs.js";
import {
  LOCALES, baseLanguage, directionOf, detectLocale, format, createI18n,
} from "../public/i18n/i18n.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = JSON.parse(readFileSync(path.join(here, "..", "public", "i18n", "locales", "en.json"), "utf8"));
const placeholders = (s) => (String(s).match(/\{\d+\}/g) ?? []).slice().sort().join(",");

describe("committed catalogs", () => {
  test("the English catalog is exactly the English source file", () => {
    assert.deepEqual(Object.keys(catalogs.en).sort(), Object.keys(source).sort());
    for (const [key, value] of Object.entries(source)) assert.equal(catalogs.en[key], value, key);
  });

  test("every catalog is a language the app lists", () => {
    const codes = new Set(LOCALES.map((l) => l.code));
    for (const code of Object.keys(catalogs)) assert.ok(codes.has(code), `unknown catalog ${code}`);
  });

  test("the language menu only offers languages that have a catalog", () => {
    // Only English is generated so far (translations need the build-time translate step), so the
    // menu shows English alone. This checks that the menu never offers a language without strings.
    const offered = createI18n({ catalogs, autoApply: false, storageKey: "test.lang.unused" }).locales.map((l) => l.code);
    assert.ok(offered.includes("en"));
    for (const code of offered) assert.ok(catalogs[code], `menu offers ${code} with no catalog`);
  });

  test("each translation has a non-empty string for every English key", () => {
    for (const [code, cat] of Object.entries(catalogs)) {
      for (const key of Object.keys(catalogs.en)) {
        assert.equal(typeof cat[key], "string", `${code} is missing: ${key}`);
        assert.notEqual(cat[key].trim(), "", `${code} is empty for: ${key}`);
      }
    }
  });

  test("translations keep the same {n} placeholders as their English string", () => {
    for (const [code, cat] of Object.entries(catalogs)) {
      for (const key of Object.keys(catalogs.en)) {
        assert.equal(placeholders(cat[key]), placeholders(key), `${code}: ${key}`);
      }
    }
  });

  test("the English catalog is an identity map", () => {
    for (const [key, value] of Object.entries(catalogs.en)) assert.equal(value, key);
  });
});

describe("runtime helpers", () => {
  test("baseLanguage reduces region and script tags", () => {
    assert.equal(baseLanguage("pt-BR"), "pt");
    assert.equal(baseLanguage("zh_Hans_CN"), "zh");
    assert.equal(baseLanguage("  EN "), "en");
    assert.equal(baseLanguage(""), "");
    assert.equal(baseLanguage(undefined), "");
  });

  test("Arabic and Persian run right to left, the rest left to right", () => {
    assert.equal(directionOf("ar"), "rtl");
    assert.equal(directionOf("fa-IR"), "rtl");
    assert.equal(directionOf("ru"), "ltr");
    assert.equal(directionOf(""), "ltr");
  });

  test("format replaces known placeholders and leaves unknown ones", () => {
    assert.equal(format("{0} of {1}", { 0: 2, 1: 5 }), "2 of 5");
    assert.equal(format("hi {name}, {missing}", { name: "Ana" }), "hi Ana, {missing}");
    assert.equal(format("no vars {0}"), "no vars {0}");
  });

  test("detectLocale prefers a stored choice, then ?lang=, then browser languages", () => {
    // navigator is a getter on modern Node, so each global is swapped with defineProperty and restored.
    const names = ["localStorage", "location", "navigator"];
    const saved = Object.fromEntries(names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]));
    const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    const store = new Map([["infinitum.lang", "de-AT"]]);
    set("localStorage", { getItem: (k) => store.get(k) ?? null, setItem() {}, removeItem() {} });
    set("location", { search: "?lang=fr" });
    set("navigator", { languages: ["ru-RU"], language: "ru-RU" });
    try {
      assert.equal(detectLocale(), "de", "stored choice wins");
      store.clear();
      assert.equal(detectLocale(), "fr", "?lang= wins over the browser");
      set("location", { search: "" });
      assert.equal(detectLocale(), "ru", "browser language next");
      set("navigator", { languages: ["xx-YY"] });
      assert.equal(detectLocale(), "en", "unknown languages fall back to English");
      assert.equal(detectLocale({ languages: ["es"] }), "es", "explicit preferences are honoured");
    } finally {
      for (const n of names) {
        if (saved[n]) Object.defineProperty(globalThis, n, saved[n]);
        else delete globalThis[n];
      }
    }
  });

  test("createI18n translates, falls back to English and looks up placeholder strings", () => {
    const cats = { en: { "Hello {0}": "Hello {0}", Inbox: "Inbox" }, ru: { Inbox: "Входящие", "{0} active agents": "{0} активных агентов" } };
    const i18n = createI18n({ catalogs: cats, locale: "ru", autoApply: false, storageKey: "test.lang.unused" });
    assert.equal(i18n.locale, "ru");
    assert.equal(i18n.dir, "ltr");
    assert.equal(i18n.t("Inbox"), "Входящие");
    assert.equal(i18n.t("Hello {0}", { 0: "Ana" }), "Hello Ana", "falls back to English when the key is missing in ru");
    assert.equal(i18n.lookup("3 active agents"), "3 активных агентов");
    assert.equal(i18n.lookup("nothing like this"), null);
    assert.equal(i18n.has("Inbox"), true);
    assert.equal(i18n.has("Nope"), false);
  });
});

import { expect, type Page } from "@playwright/test";

/**
 * WS11/WS12 — shared responsive + baseline-accessibility check, extracted
 * from phase18a-demo-workflow.spec.ts so the same assertion is reused
 * across every route this session's QA pass covers, rather than each spec
 * inventing its own version. Checks: no horizontal page overflow, and no
 * interactive control (button/link/input/select/textarea) with zero
 * accessible name (no visible text, aria-label, placeholder, or
 * associated <label>) — a fast, mechanical proxy for "would a screen
 * reader announce something useful here", not a replacement for manual
 * review.
 */
export async function expectResponsiveAndNamed(page: Page) {
  const result = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    offenders: [...document.querySelectorAll<HTMLElement>("body *")].filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 1).slice(0, 8).map((element) => ({ tag: element.tagName, className: element.className, right: element.getBoundingClientRect().right })),
    unnamed: [...document.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea")].filter((element) => {
      if (element.hasAttribute("disabled") || element.getAttribute("aria-hidden") === "true") return false;
      // Two valid ways a <label> names a control: explicit for/id, or
      // implicit wrapping (<label>Text<input/></label>) — both are
      // W3C-valid and both are used throughout this codebase; only
      // checking the explicit form flags every implicitly-wrapped field
      // as a false positive.
      const explicitLabel = element.id ? document.querySelector(`label[for="${CSS.escape(element.id)}"]`)?.textContent : "";
      const implicitLabel = element.closest("label")?.textContent;
      return ![element.getAttribute("aria-label"), element.getAttribute("placeholder"), explicitLabel, implicitLabel, element.textContent].some((value) => value?.trim());
    }).map((element) => ({ tag: element.tagName, className: element.className })),
  }));
  expect(result.overflow, `horizontal overflow at ${JSON.stringify(result.offenders)}`).toBeLessThanOrEqual(1);
  expect(result.unnamed, `unnamed interactive elements: ${JSON.stringify(result.unnamed)}`).toEqual([]);
}

/** WS11's exact four required breakpoints. */
export const QA_VIEWPORTS = [
  { name: "390px phone", width: 390, height: 844 },
  { name: "820px tablet", width: 820, height: 1180 },
  { name: "1440px laptop", width: 1440, height: 900 },
  { name: "1920px desktop", width: 1920, height: 1080 },
] as const;

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(join(__dirname, "..", "templates", "tenant", "scrub-section.js"), "utf8");

class FakeElement {
  className = "";
  innerHTML = "";
  src = "";
  children: FakeElement[] = [];
  attributes = new Map<string, string>();
  properties = new Map<string, string>();
  classes = new Set<string>();
  style = {
    setProperty: (name: string, value: string) => void this.properties.set(name, value),
    removeProperty: (name: string) => void this.properties.delete(name),
  };
  classList = {
    add: (name: string) => void this.classes.add(name),
    remove: (name: string) => void this.classes.delete(name),
    toggle: (name: string, on: boolean) => void (on ? this.classes.add(name) : this.classes.delete(name)),
  };
  appendChild(child: FakeElement) {
    this.children.push(child);
    return child;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  addEventListener() {}
  getContext() {
    return { drawImage() {} };
  }
  getBoundingClientRect() {
    return { top: 0, width: 1000, height: 3000 };
  }
}

/** Mounts the template on a page whose images all load or all fail, one microtask after `src` is set. */
function mountPage(images: "load" | "fail") {
  const requests: string[] = [];
  const frames: (() => void)[] = [];
  let intersect: (isIntersecting: boolean) => void = () => {};

  class FakeImage {
    onload?: () => void;
    onerror?: () => void;
    naturalWidth = 1600;
    naturalHeight = 900;
    set src(url: string) {
      requests.push(url);
      queueMicrotask(() => (images === "load" ? this.onload?.() : this.onerror?.()));
    }
  }
  class FakeObserver {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      intersect = (isIntersecting) => callback([{ isIntersecting }]);
    }
    observe() {}
    disconnect() {}
  }

  const root = new FakeElement();
  const window: Record<string, unknown> = {
    innerWidth: 1000,
    innerHeight: 1000,
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame: (callback: () => void) => frames.push(callback),
    cancelAnimationFrame() {},
  };
  runInNewContext(SOURCE, {
    window,
    document: { createElement: () => new FakeElement(), scrollingElement: root, documentElement: root },
    Image: FakeImage,
    IntersectionObserver: FakeObserver,
  });

  const section = new FakeElement();
  const mount = window.mountScrubSection as (el: FakeElement, config: object) => () => void;
  const unmount = mount(section, {
    frames: "hq/",
    framesLQ: "lq/",
    frameCount: 40,
    beats: [{ title: "One", range: [0, 39] }],
  });
  return {
    section,
    requests,
    unmount,
    enter: () => intersect(true),
    leave: () => intersect(false),
    async play(ticks: number) {
      for (let i = 0; i < ticks; i++) {
        frames.splice(0).forEach((frame) => frame());
        await Promise.resolve();
      }
    },
  };
}

describe("scrub-section template", () => {
  it("asks for a missing frame once per visit instead of on every animation frame", async () => {
    const page = mountPage("fail");
    page.enter();
    await page.play(120);
    expect(page.requests.length).toBeGreaterThan(0);
    expect(new Set(page.requests).size).toBe(page.requests.length);

    const firstVisit = page.requests.length;
    page.leave();
    page.enter();
    await page.play(120);
    expect(page.requests.length).toBe(firstVisit * 2);
  });

  it("clears its marks on the section when unmounted, so the poster shows again", async () => {
    const page = mountPage("load");
    page.enter();
    await page.play(3);
    expect(page.section.classes).toContain("is-painted");
    expect(page.section.attributes.get("data-armed")).toBe("true");
    expect(page.section.properties.has("--scrub-progress")).toBe(true);

    page.unmount();
    expect(page.section.classes).not.toContain("is-painted");
    expect(page.section.attributes.has("data-armed")).toBe(false);
    expect(page.section.properties.has("--scrub-progress")).toBe(false);
  });
});

// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildPopup, sanitizeHtml } from "../src/ui/popup";

const html = (frag: DocumentFragment) => {
  const d = document.createElement("div");
  d.append(frag);
  return d.innerHTML;
};

describe("sanitizeHtml (KML descriptions)", () => {
  it("drops scripts, handlers, styles and images", () => {
    const out = html(
      sanitizeHtml(
        '<b onclick="x()">Bold</b><script>alert(1)</script><img src="http://t/x.png" onerror="y()"><style>*{}</style><p style="color:red">ok</p>',
      ),
    );
    expect(out).toBe("<b>Bold</b><p>ok</p>");
  });

  it("keeps only http(s)/mailto links, opened safely", () => {
    const out = html(sanitizeHtml('<a href="javascript:alert(1)">bad</a> <a href="https://example.com">good</a>'));
    expect(out).toContain("<a>bad</a>");
    expect(out).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer nofollow">good</a>');
  });

  it("renders plain-text descriptions as text, not HTML", () => {
    const el = buildPopup({ name: "A", description: "1 < 2 & 3 > 2" }, 0);
    expect(el.querySelector(".ly-popup-desc")!.textContent).toBe("1 < 2 & 3 > 2");
  });

  it("separates style properties from data", () => {
    const el = buildPopup({ name: "A", stroke: "#fff", height: 3, folder: "X / Y" }, 0);
    expect(el.querySelector(".ly-popup-folder")!.textContent).toBe("X / Y");
    expect(el.querySelector(".ly-props")!.textContent).toContain("height");
    expect(el.querySelector(".ly-popup-style")!.textContent).toContain("stroke");
  });
});

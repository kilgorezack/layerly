import { h } from "./format";

const STYLE_KEYS = new Set([
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "fill",
  "fill-opacity",
  "marker-color",
  "marker-size",
  "marker-symbol",
  "icon",
  "icon-color",
  "icon-opacity",
  "icon-scale",
  "icon-heading",
  "icon-offset",
  "icon-offset-units",
  "label-color",
  "label-opacity",
  "label-scale",
  "styleUrl",
  "styleHash",
  "styleMapHash",
]);

const ALLOWED_TAGS = new Set([
  "a", "b", "strong", "i", "em", "u", "br", "p", "div", "span", "small", "sub", "sup",
  "ul", "ol", "li", "table", "thead", "tbody", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6",
  "hr", "code", "pre", "font", "center", "blockquote",
]);

/**
 * Render KML description HTML safely: parse into an inert document and rebuild
 * only whitelisted tags as fresh nodes, with no attributes except safe link
 * hrefs. Scripts, event handlers, styles and images (which would fetch remote
 * URLs) are dropped.
 */
export function sanitizeHtml(html: string): DocumentFragment {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out = document.createDocumentFragment();
  const copy = (src: Node, dest: Node) => {
    for (const child of Array.from(src.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        dest.appendChild(document.createTextNode(child.textContent ?? ""));
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as Element;
        const tag = el.tagName.toLowerCase();
        if (tag === "script" || tag === "style" || tag === "iframe" || tag === "object") continue;
        if (!ALLOWED_TAGS.has(tag)) {
          copy(el, dest); // unwrap unknown tags, keep their text
          continue;
        }
        const clean = document.createElement(tag === "font" || tag === "center" ? "span" : tag);
        if (tag === "a") {
          const href = el.getAttribute("href") ?? "";
          if (/^(https?:|mailto:)/i.test(href.trim())) {
            clean.setAttribute("href", href.trim());
            clean.setAttribute("target", "_blank");
            clean.setAttribute("rel", "noopener noreferrer nofollow");
          }
        }
        if ((tag === "td" || tag === "th") && el.getAttribute("colspan")) {
          clean.setAttribute("colspan", String(parseInt(el.getAttribute("colspan")!, 10) || 1));
        }
        copy(el, clean);
        dest.appendChild(clean);
      }
    }
  };
  copy(doc.body, out);
  return out;
}

function formatValue(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export function buildPopup(props: Record<string, unknown>, id: number): HTMLElement {
  const name = typeof props.name === "string" && props.name.trim() ? props.name : null;
  const folder = typeof props.folder === "string" ? props.folder : null;
  const desc = typeof props.description === "string" ? props.description.trim() : "";

  const rows: HTMLElement[] = [];
  const styleRows: HTMLElement[] = [];
  for (const [k, v] of Object.entries(props)) {
    if (k === "name" || k === "description" || k === "folder") continue;
    const row = h("tr", {}, h("th", { scope: "row" }, k), h("td", {}, formatValue(v)));
    (STYLE_KEYS.has(k) ? styleRows : rows).push(row);
  }

  const looksHtml = /<[a-z][\s\S]*>/i.test(desc);
  const descEl = desc
    ? h("div", { class: "ly-popup-desc" }, looksHtml ? sanitizeHtml(desc) : desc)
    : null;

  return h(
    "div",
    { class: "ly-popup-body" },
    folder ? h("div", { class: "ly-popup-folder" }, folder) : null,
    h("div", { class: "ly-popup-title" }, name ?? `Feature ${id + 1}`),
    descEl,
    rows.length ? h("table", { class: "ly-props" }, h("tbody", {}, ...rows)) : null,
    styleRows.length
      ? h(
          "details",
          { class: "ly-popup-style" },
          h("summary", {}, `Style (${styleRows.length})`),
          h("table", { class: "ly-props" }, h("tbody", {}, ...styleRows)),
        )
      : null,
    !rows.length && !descEl && !styleRows.length ? h("div", { class: "ly-popup-empty" }, "No properties") : null,
  );
}

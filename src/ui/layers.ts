import type { LayerInfo } from "../lib/types";
import { h } from "./format";

export interface LayersPanelOptions {
  onChange: (visibleKeys: string[] | null) => void;
}

/**
 * Floating panel listing KML folders as toggleable layers. Hiding a folder also
 * hides its sub-folders. Only affects the map (and "Export visible layers").
 */
export class LayersPanel {
  readonly el: HTMLElement;
  private list: HTMLElement;
  private summary: HTMLElement;
  private layers: LayerInfo[] = [];
  private hidden = new Set<string>();
  private opts: LayersPanelOptions;

  constructor(opts: LayersPanelOptions) {
    this.opts = opts;
    this.summary = h("span", { class: "layers-count" });
    const toggleAll = h("button", { class: "link-btn", type: "button" }, "Show all");
    toggleAll.addEventListener("click", () => {
      if (this.hidden.size) this.hidden.clear();
      else this.layers.forEach((l) => l.parentKey === null && this.hidden.add(l.key));
      this.render();
      this.emit();
    });
    this.list = h("ul", { class: "layers-list", role: "list" });
    const collapse = h(
      "button",
      { class: "icon-btn layers-collapse", type: "button", "aria-expanded": "true", title: "Collapse layers" },
      h("span", { "aria-hidden": "true" }, "▾"),
    );
    this.el = h(
      "section",
      { class: "layers-panel", "aria-label": "Layers", hidden: true },
      h(
        "header",
        { class: "layers-head" },
        collapse,
        h("h2", {}, "Layers"),
        this.summary,
        toggleAll,
      ),
      this.list,
    );
    // On phones the panel would cover most of the map; start collapsed there.
    if (window.matchMedia("(max-width: 760px)").matches) {
      this.el.classList.add("collapsed");
      collapse.setAttribute("aria-expanded", "false");
    }
    collapse.addEventListener("click", () => {
      const open = this.el.classList.toggle("collapsed");
      collapse.setAttribute("aria-expanded", String(!open));
    });
    this.toggleAllBtn = toggleAll;
  }

  private toggleAllBtn: HTMLButtonElement;

  /** Replace the layer list, keeping hidden state for folders that still exist. */
  setLayers(layers: LayerInfo[], { reset = false } = {}) {
    this.layers = layers;
    const keys = new Set(layers.map((l) => l.key));
    if (reset) this.hidden.clear();
    for (const k of [...this.hidden]) if (!keys.has(k)) this.hidden.delete(k);
    // A single "(no folder)" bucket isn't worth a panel.
    const meaningful = layers.some((l) => l.key !== "");
    this.el.hidden = !meaningful;
    this.render();
    this.emit();
  }

  private isEffectivelyHidden(l: LayerInfo): boolean {
    const byKey = new Map(this.layers.map((x) => [x.key, x]));
    for (let cur: LayerInfo | undefined = l; cur; cur = cur.parentKey !== null ? byKey.get(cur.parentKey) : undefined) {
      if (this.hidden.has(cur.key)) return true;
    }
    return false;
  }

  /** Folder keys currently shown on the map, or null when nothing is hidden. */
  visibleKeys(): string[] | null {
    if (!this.hidden.size) return null;
    return this.layers.filter((l) => !this.isEffectivelyHidden(l)).map((l) => l.key);
  }

  hasHidden(): boolean {
    return this.hidden.size > 0;
  }

  private emit() {
    this.opts.onChange(this.visibleKeys());
  }

  private render() {
    const visible = new Set(this.visibleKeys() ?? this.layers.map((l) => l.key));
    const shownLayers = this.layers.filter((l) => visible.has(l.key)).length;
    this.summary.textContent = `${shownLayers}/${this.layers.length}`;
    this.toggleAllBtn.textContent = this.hidden.size ? "Show all" : "Hide all";
    this.list.replaceChildren(
      ...this.layers.map((l, i) => {
        const own = !this.hidden.has(l.key);
        const inherited = own && !visible.has(l.key);
        const id = `layer-${i}`;
        const input = h("input", { type: "checkbox", id, class: "diamond" }) as HTMLInputElement;
        input.checked = own;
        input.addEventListener("change", () => {
          if (input.checked) this.hidden.delete(l.key);
          else this.hidden.add(l.key);
          this.render();
          this.emit();
        });
        return h(
          "li",
          {
            class: `layer-row${inherited ? " inherited" : ""}${own ? "" : " off"}`,
            style: `--depth:${l.depth}`,
            title: l.key || "Features that aren't in any KML folder",
          },
          input,
          h("label", { for: id }, h("span", { class: "layer-name" }, l.key === "" ? "No folder" : l.name)),
          h("span", { class: "layer-n" }, l.total.toLocaleString()),
        );
      }),
    );
  }
}

import * as obsidianApi from "obsidian";
import type { MarkdownPostProcessorContext, MarkdownRenderChild } from "obsidian";
import { t } from "../../shared/i18n";

export function mermaidViewport(
  rawWidth: number,
  rawHeight: number,
  availableWidth: number
): { wide: boolean; width: number } {
  const available = Math.max(1, Number.isFinite(availableWidth) ? availableWidth : 1);
  const aspect = rawHeight > 0 && Number.isFinite(rawWidth / rawHeight)
    ? rawWidth / rawHeight
    : 1;
  const wide = aspect > 1.85;
  const width = wide
    ? Math.ceil(
        Math.min(1600, available * Math.min(2.2, Math.max(1.12, aspect / 1.55)))
      )
    : available;
  return { wide, width };
}

export function createMermaidRenderer() {
  const mutationObservers = new Set<MutationObserver>();
  const resizeObservers = new Set<ResizeObserver>();

  const bindToSection = (
    el: HTMLElement,
    ctx: MarkdownPostProcessorContext | undefined,
    cleanup: () => void
  ) => {
    if (!ctx) return;
    const RenderChild = Reflect.get(obsidianApi, "MarkdownRenderChild") as
      | (new (containerEl: HTMLElement) => MarkdownRenderChild)
      | undefined;
    if (!RenderChild) return;
    const child = new RenderChild(el);
    child.register(cleanup);
    ctx.addChild(child);
  };

  const enhance = (diagram: HTMLElement, ctx?: MarkdownPostProcessorContext) => {
    if (diagram.dataset.nfMermaidEnhanced === "true") return;
    diagram.dataset.nfMermaidEnhanced = "true";
    diagram.classList.add("nf-mermaid");
    diagram.setAttribute("role", "region");
    diagram.setAttribute("aria-label", t("Mermaid diagram"));

    const connectSvg = (): boolean => {
      const svg = diagram.querySelector<SVGSVGElement>(":scope > svg, svg");
      if (!svg || svg.dataset.nfMermaidEnhanced === "true") return !!svg;
      svg.dataset.nfMermaidEnhanced = "true";
      svg.classList.add("nf-mermaid-svg");
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");

      const sync = () => {
        if (!diagram.isConnected) return;
        const viewBox = svg.viewBox?.baseVal;
        const rawWidth = viewBox?.width || svg.getBoundingClientRect().width;
        const rawHeight = viewBox?.height || svg.getBoundingClientRect().height;
        const styles = diagram.ownerDocument.defaultView?.getComputedStyle(diagram);
        const padding =
          Number.parseFloat(styles?.paddingLeft ?? "0") +
          Number.parseFloat(styles?.paddingRight ?? "0");
        const available = Math.max(1, diagram.clientWidth - padding);
        const viewport = mermaidViewport(rawWidth, rawHeight, available);
        if (viewport.wide) {
          diagram.style.setProperty("--nf-mermaid-natural-width", `${viewport.width}px`);
        } else {
          diagram.style.removeProperty("--nf-mermaid-natural-width");
        }
        diagram.classList.toggle("is-wide", viewport.wide);
        if (viewport.wide) {
          diagram.tabIndex = 0;
          diagram.setAttribute("aria-label", t("Scrollable Mermaid diagram"));
        } else {
          diagram.removeAttribute("tabindex");
          diagram.setAttribute("aria-label", t("Mermaid diagram"));
        }
      };

      const ownerWindow = diagram.ownerDocument.defaultView as
        (Window & typeof globalThis) | null;
      const Observer = ownerWindow?.ResizeObserver;
      if (Observer) {
        const observer = new Observer(() => {
          if (diagram.isConnected) {
            sync();
          } else {
            observer.disconnect();
            resizeObservers.delete(observer);
          }
        });
        observer.observe(diagram);
        observer.observe(svg);
        resizeObservers.add(observer);
        bindToSection(diagram, ctx, () => {
          observer.disconnect();
          resizeObservers.delete(observer);
        });
      }
      ownerWindow?.requestAnimationFrame(sync);
      return true;
    };

    if (connectSvg()) return;
    const ownerWindow = diagram.ownerDocument.defaultView as
      (Window & typeof globalThis) | null;
    const Observer = ownerWindow?.MutationObserver;
    if (!Observer) return;
    const observer = new Observer(() => {
      if (connectSvg()) {
        observer.disconnect();
        mutationObservers.delete(observer);
      }
    });
    observer.observe(diagram, { childList: true, subtree: true });
    mutationObservers.add(observer);
    bindToSection(diagram, ctx, () => {
      observer.disconnect();
      mutationObservers.delete(observer);
    });
  };

  const watchSection = (el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
    const Observer = el.ownerDocument.defaultView?.MutationObserver;
    if (!Observer) return;
    const stop = () => {
      observer.disconnect();
      mutationObservers.delete(observer);
    };
    const observer = new Observer(() => {
      const diagrams = Array.from(el.querySelectorAll<HTMLElement>(".mermaid"));
      if (diagrams.length === 0) return;
      for (const diagram of diagrams) enhance(diagram, ctx);
      stop();
    });
    observer.observe(el, { childList: true, subtree: true });
    mutationObservers.add(observer);
    bindToSection(el, ctx, stop);
  };

  const dispose = () => {
    for (const observer of mutationObservers) observer.disconnect();
    mutationObservers.clear();
    for (const observer of resizeObservers) observer.disconnect();
    resizeObservers.clear();
  };

  return { enhance, watchSection, dispose };
}

import type { MarkdownPostProcessorContext, MarkdownRenderChild } from "obsidian";
import * as obsidianApi from "obsidian";
import { Text } from "@codemirror/state";

/** Fix the generated title without changing a user's own Callout title. */
export function fixDefaultTldrTitles(
  el: HTMLElement,
  ctx: MarkdownPostProcessorContext,
  deps: {
    cachedFences(doc: Text): unknown[];
    fenceAt(fences: unknown[], line: number): unknown | null;
    calloutHeaderAt(doc: Text, line: number): { type: string; foldAt: number; fold: string } | null;
  }
): void {
  const selector = '.callout[data-callout="tl;dr"]';
  const callouts = [
    ...(el.matches?.(selector) ? [el] : []),
    ...Array.from(el.querySelectorAll<HTMLElement>(selector)),
  ];
  if (!callouts.length) return;
  let section: ReturnType<MarkdownPostProcessorContext["getSectionInfo"]> = null;
  try { section = ctx.getSectionInfo(el); } catch { return; }
  if (!section) return;
  const doc = Text.of(section.text.split(/\r\n?|\n/));
  const fences = deps.cachedFences(doc);
  const emptyTitles: boolean[] = [];
  // Some render contexts supply section-local text even though lineStart
  // and lineEnd are offsets in the full note (not offsets in text).
  const localText = section.lineEnd >= doc.lines;
  const first = localText ? 1 : Math.max(1, section.lineStart + 1);
  const last = localText ? doc.lines : Math.min(doc.lines, section.lineEnd + 1);
  for (let lineNo = first; lineNo <= last; lineNo++) {
    if (deps.fenceAt(fences, lineNo)) continue;
    const header = deps.calloutHeaderAt(doc, lineNo);
    if (header?.type !== "tl;dr") continue;
    const line = doc.line(lineNo).text;
    emptyTitles.push(!line.slice(header.foldAt + header.fold.length).trim());
  }
  if (emptyTitles.length !== callouts.length) return;
  callouts.forEach((callout, index) => {
    if (!emptyTitles[index]) return;
    const title = callout.querySelector<HTMLElement>(":scope > .callout-title > .callout-title-inner");
    if (title?.textContent === "Tl;dr") title.textContent = "TL;DR";
  });
}

export function createMarkdownPostProcessor(deps: Record<string, any>) {
  const { annotateReadingListPhases, toggleHeadersInSection, calloutHeaderAt, t, setIcon, renderCodeFormattingTags, captionSourceTarget, editBlockCaption, captionOwnerIn, captionOwnedInSource, sectionLeadCaption, fenceAt, cachedFences, isMultitabsFence, codeFoldClick, codeCaptionMeta, bindCaptionOwner, setCommentTooltip, decodeCommentAttr, columnWidthPercent, COL_TYPE, columnPercentsFromWidths, startColumnResizeFromDOM, replaceRenderedColumnWidths, resizeColumnsFromKeyboard, openColumnMenuFromDOM, openColumnsMenuFromDOM, settleColumnControls, guard } = deps;

  function bindCaptionSeamLater(
    plugin: any,
    el: HTMLElement,
    ctx: MarkdownPostProcessorContext,
    attempt = 0
  ): void {
    const win = el.ownerDocument.defaultView ?? window;
    win.requestAnimationFrame(() => guard("caption seam", () => undefined, () => {
      if (!el.isConnected) {
        if (attempt < 3) bindCaptionSeamLater(plugin, el, ctx, attempt + 1);
        return;
      }
      const owned = (section: Element): boolean => {
        let info: { text: string; lineStart: number } | null = null;
        try {
          info = ctx.getSectionInfo(section as HTMLElement);
        } catch {
          info = null;
        }
        if (!info) return true;
        return captionOwnedInSource(info.text, info.lineStart);
      };
      const selector = "small.nf-caption.nf-rendered-caption[data-nf-kind]";
      const captions = [
        ...(el.matches(selector) ? [el] : []),
        ...Array.from(el.querySelectorAll<HTMLElement>(selector)),
      ];
      for (const caption of captions) {
        const captionBlock = caption.parentElement?.tagName === "P" ? caption.parentElement : caption;
        const owner = captionOwnerIn(captionBlock, caption.dataset.nfKind, el);
        if (!owner) continue;
        const acrossSeam = !el.contains(owner) &&
          (captionBlock === el || (captionBlock.parentElement === el && !captionBlock.previousElementSibling));
        if (acrossSeam && !owned(el)) continue;
        bindCaptionOwner(caption, captionBlock, owner);
      }
      const canOwnCaption = el.matches(".el-pre, .el-table, .image-embed, img") ||
        !!el.querySelector(".image-embed, img");
      const next = canOwnCaption ? el.nextElementSibling : null;
      const lead = sectionLeadCaption(next);
      if (next && lead && lead.caption.classList.contains("nf-rendered-caption")) {
        const owner = captionOwnerIn(lead.captionBlock, lead.caption.dataset.nfKind, next);
        if (owner && owned(next)) bindCaptionOwner(lead.caption, lead.captionBlock, owner);
      }
    }));
  }

  function bindToSection(
    el: HTMLElement,
    ctx: MarkdownPostProcessorContext | undefined,
    cleanup: () => void
  ): void {
    if (!ctx) return;
    const RenderChild = Reflect.get(obsidianApi, "MarkdownRenderChild") as
      | (new (containerEl: HTMLElement) => MarkdownRenderChild)
      | undefined;
    if (!RenderChild) return;
    const child = new RenderChild(el);
    child.register(cleanup);
    ctx.addChild(child);
  }
  return function processMarkdown(
    plugin: any,
    el: HTMLElement,
    ctx: MarkdownPostProcessorContext
  ): void {
      // Reading view has real nested list elements, so one shared phase
      // attribute gives UL bullets and OL numbers the same unlimited cycle,
      // including mixed unordered/ordered ancestry.
      annotateReadingListPhases(el);
      fixDefaultTldrTitles(el, ctx, { cachedFences, fenceAt, calloutHeaderAt });

      // Obsidian substitutes the type name for an empty Callout title. Use
      // the source, not that displayed name, to distinguish an empty toggle
      // from a user who actually named it "Nf toggle".
      if (plugin.settings.toggleBlocks) {
        const toggles = [
          ...(el.matches?.('.callout[data-callout="nf-toggle"]') ? [el] : []),
          ...Array.from(el.querySelectorAll<HTMLElement>('.callout[data-callout="nf-toggle"]')),
        ];
        let section: ReturnType<MarkdownPostProcessorContext["getSectionInfo"]> = null;
        try { section = ctx.getSectionInfo(el); } catch { /* no source for this render */ }
        if (section && toggles.length) {
          const headers = toggleHeadersInSection(section.text, section.lineStart, section.lineEnd);
          if (headers.length === toggles.length) toggles.forEach((toggle, i) => {
            toggle.classList.toggle("nf-toggle-empty-title", !headers[i].title.trim());
            const title = toggle.querySelector<HTMLElement>(":scope > .callout-title");
            if (!title || title.querySelector(":scope > .callout-fold")) return;
            toggle.classList.toggle("is-collapsed", headers[i].collapsed);
            const fold = title.createEl("button", {
              cls: "callout-fold nf-toggle-fallback-fold",
              attr: { type: "button", "aria-label": t(headers[i].collapsed ? "Expand" : "Collapse"), "aria-expanded": String(!headers[i].collapsed) },
            });
            setIcon(fold, "chevron-down");
            // In Live Preview the existing delegated handler persists the
            // marker. Reading view has no editor handler, so fold locally.
            fold.addEventListener("click", (event) => {
              if (toggle.closest(".markdown-source-view.is-live-preview")) return;
              event.preventDefault();
              event.stopPropagation();
              const collapsed = toggle.classList.toggle("is-collapsed");
              fold.setAttribute("aria-expanded", String(!collapsed));
              fold.setAttribute("aria-label", t(collapsed ? "Expand" : "Collapse"));
            });
          });
        }
      }

      // Mermaid can finish rendering asynchronously after this processor
      // runs. Enhance both already-rendered SVGs and late arrivals, then
      // keep wide-diagram behavior in sync with pane resizing. A late
      // arrival lands inside this section, so only a section that still
      // holds a code block is watched — never the document body.
      if (plugin.settings.cleanRendering) {
        const diagrams = [
          ...(el.matches(".mermaid") ? [el as HTMLElement] : []),
          ...Array.from(el.querySelectorAll<HTMLElement>(".mermaid")),
        ];
        for (const diagram of diagrams) plugin.mermaidRenderer.enhance(diagram, ctx);
        if (diagrams.length === 0 && (el.matches("pre") || el.querySelector("pre"))) {
          plugin.mermaidRenderer.watchSection(el, ctx);
        }
      }

      // Formatting tags written inside fenced code blocks render as
      // styled text instead of literal markup, matching Live Preview.
      if (plugin.settings.concealHtml) {
        for (const code of Array.from(
          el.querySelectorAll<HTMLElement>("pre:not(.frontmatter) > code")
        )) {
          renderCodeFormattingTags(code);
        }
      }

      // Portable caption rows render as real <small> elements everywhere.
      // Associate each one with the media block immediately above it, and
      // honor a code block's saved collapsed state in Reading view and in
      // rendered Callouts. Live Preview's editable top-level code uses the
      // CodeMirror widgets registered below instead.
      const captionSelector = 'small.nf-caption[data-nf-kind="code"], ' +
        'small.nf-caption[data-nf-kind="image"], small.nf-caption[data-nf-kind="table"]';
      let captionSeamPending = !!el.matches?.(".el-pre, .el-table, .image-embed, img") || !!el.querySelector(".image-embed, img");
      const captions = [
        ...(el.matches?.(captionSelector) ? [el] : []),
        ...Array.from(el.querySelectorAll<HTMLElement>(captionSelector)),
      ];
      for (const caption of captions) {
        caption.classList.add("nf-rendered-caption");
        const sourceTarget = () => captionSourceTarget(caption);
        if (caption.closest(".markdown-source-view.is-live-preview")) {
          caption.setAttribute("role", "button");
          caption.setAttribute("tabindex", "0");
          caption.setAttribute("title", t("Edit caption"));
          const edit = (evt: Event) => {
            if ((evt.target as Element | null)?.closest("button")) return;
            const target = sourceTarget();
            if (!target) return;
            evt.preventDefault();
            evt.stopPropagation();
            editBlockCaption(target.view, target.kind, target.ownerLine);
          };
          caption.addEventListener("click", edit);
          caption.addEventListener("keydown", (evt) => {
            if (evt.key === "Enter") edit(evt);
          });
        }
        const captionBlock =
          caption.parentElement?.tagName === "P"
            ? caption.parentElement
            : caption;
        const kind = caption.dataset.nfKind;
        const owner = captionOwnerIn(captionBlock, kind);
        const source = kind === "code" ? sourceTarget() : null;
        const sourceFence = source?.kind === "code" ? fenceAt(cachedFences(source.view.state.doc), source.ownerLine) : null;
        const tabsCaption = !!owner?.matches(".multitabs, .block-language-multitabs") ||
          !!(source && isMultitabsFence(source.view.state.doc, sourceFence));
        if (tabsCaption) caption.classList.add("nf-tabs-caption");
        const collapsed = kind === "code" && !tabsCaption && caption.dataset.nfCollapsed === "true";
        if (
          collapsed &&
          caption.closest(".markdown-source-view.is-live-preview") &&
          !caption.querySelector(":scope > .nf-inline-caption-fold")
        ) {
          caption.classList.add("nf-inline-code-caption-collapsed");
          const fold = caption.createEl("button", {
            cls: "nf-inline-caption-fold nf-rendered-code-fold is-collapsed",
            prepend: true,
            attr: {
              type: "button",
              "aria-label": t("Expand code block"),
              "aria-expanded": "false",
            },
          });
          setIcon(fold, "chevron-right");
          const code = caption.createSpan({
            cls: "nf-inline-caption-code",
            text: t("Code"),
            prepend: true,
          });
          caption.insertBefore(fold, code);
          fold.addEventListener("click", (evt) => {
            evt.preventDefault();
            evt.stopPropagation();
            const target = sourceTarget();
            if (!target || target.kind !== "code") return;
            const doc = target.view.state.doc;
            const fence = fenceAt(cachedFences(doc), target.ownerLine);
            if (!fence) return;
            codeFoldClick(
              target.view,
              fence.startLine,
              codeCaptionMeta(doc, fence)?.caption ?? "",
              false
            );
          });
        }
        bindCaptionOwner(caption, captionBlock, owner);
        // Reading view: a caption that opens its own section waits for the
        // section above it, and an image embed may still be loading.
        if (
          !owner &&
          (((captionBlock === el || captionBlock.parentElement === el) && !captionBlock.previousElementSibling) ||
            (kind === "image" && !!captionBlock.querySelector(".internal-embed")))
        ) {
          captionSeamPending = true;
        }
      }
      if (captionSeamPending) bindCaptionSeamLater(plugin, el, ctx);

      // Comment anchors in rendered Markdown (Reading view and Live
      // Preview callout content): Notion-style highlight + the hover card,
      // or a plain tooltip when the card is off. The note text only ever
      // becomes text content or a tooltip — inert.
      if (plugin.settings.commenting) {
        for (const cmt of Array.from(
          el.querySelectorAll<HTMLElement>('span.nf-cmt[data-nf-cmt]')
        )) {
          cmt.classList.add("nf-cmt-anchor");
          if (plugin.settings.commentHoverCard) {
            plugin.comments.attachReadingHover(cmt);
          } else {
            setCommentTooltip(cmt, decodeCommentAttr(cmt.getAttribute("data-nf-cmt") ?? ""));
          }
        }
      }

      // Pinned column widths: "[!nf-col|30]" → flex-basis 30%. The value
      // is validated to a bare integer percentage before it touches CSS.
      if (plugin.settings.columnLayout) {
        for (const col of Array.from(
          el.querySelectorAll<HTMLElement>('.callout[data-callout="nf-col"]')
        )) {
          const width = columnWidthPercent(col.getAttribute("data-callout-metadata"));
          if (width != null) {
            col.classList.add("nf-col-sized");
            col.style.setProperty("--nf-col-w", `${width}%`);
          }
        }
        // Every rendered columns row carries a ⋯ button — the discoverable
        // entry to add/resize/unwrap. Its own listeners run in the target
        // phase, ahead of anything the surrounding widget does; Reading
        // view hides the button via CSS and the handler no-ops there.
        for (const cols of Array.from(
          el.querySelectorAll<HTMLElement>('.callout[data-callout="nf-cols"]')
        )) {
          // Visual-column sibling previews are deliberately inert. Adding
          // row menus or resize handles there would create nested editing
          // controls inside a button-like preview and duplicate listeners
          // every time MarkdownRenderer refreshes it.
          if (
            cols.closest(
              ".nf-columns-editor, .nf-columns-editor-preview-stage"
            )
          ) continue;
          const content = Array.from(cols.children).find(
            (child) => child.classList.contains("callout-content")
          ) as HTMLElement | undefined;
          const columns = content
            ? Array.from(content.children).filter(
                (child) => (child as HTMLElement).dataset.callout === COL_TYPE
              ) as HTMLElement[]
            : [];
          // Live Preview renders the Callout before it is attached, so
          // whether these controls are reachable is only known once it
          // is: every control starts in the Tab order and leaves it in the
          // next frame unless it sits in Live Preview (Reading view keeps
          // them hidden and inert).
          const controls: HTMLElement[] = [];

          for (let index = 0; index < columns.length; index++) {
            const column = columns[index];
            if (column.querySelector(":scope > .nf-col-menu")) continue;
            const columnButton = column.createEl("button", {
              cls: "nf-col-menu",
              attr: {
                type: "button",
                tabindex: "0",
                "aria-label": t("Column actions"),
              },
            });
            controls.push(columnButton);
            columnButton.dataset.nfColumnIndex = String(index);
            setIcon(columnButton, "more-horizontal");
            columnButton.addEventListener("mousedown", (evt) => {
              evt.preventDefault();
              evt.stopPropagation();
            });
            columnButton.addEventListener("click", (evt) => {
              evt.preventDefault();
              evt.stopPropagation();
              openColumnMenuFromDOM(columnButton, evt, plugin);
            });
          }

          // A real gutter between each direct child column: pointer drag
          // previews widths live and commits once; arrows adjust by 1%
          // (Shift = 5%), while double-click restores equal tracks.
          if (content && columns.length >= 2 && columns.length <= 10) {
            const currentPercents = columnPercentsFromWidths(
              columns.map(
                (column) =>
                  columnWidthPercent(
                    column.getAttribute("data-callout-metadata")
                  ) ?? 100 / columns.length
              )
            );
            for (const old of Array.from(
              content.querySelectorAll<HTMLElement>(":scope > .nf-col-resizer")
            )) old.remove();
            for (let index = 0; index < columns.length - 1; index++) {
              const handle = content.createDiv({
                cls: "nf-col-resizer",
                attr: {
                  role: "separator",
                  tabindex: "0",
                  "aria-orientation": "vertical",
                  // The usage hint was previously a `title`, which stacked a
                  // native tooltip on top of Obsidian's. Keep the richer
                  // wording and let the single aria-label tooltip carry it.
                  "aria-label": t("Drag to resize; double-click to distribute evenly"),
                  "aria-valuemin": "10",
                  "aria-valuemax": "90",
                  "aria-valuenow": String(currentPercents[index]),
                },
              });
              handle.dataset.nfColumnDivider = String(index);
              controls.push(handle);
              content.insertBefore(handle, columns[index + 1]);
              // The metadata only estimates the split (an auto column is
              // not an even share once another is pinned): report what is
              // on screen whenever the gutter is about to be used.
              const syncValue = () => {
                try {
                  const widths = columns.map((column) => column.getBoundingClientRect().width);
                  if (widths.some((width) => width <= 0)) return;
                  handle.setAttribute(
                    "aria-valuenow",
                    String(columnPercentsFromWidths(widths)[index])
                  );
                } catch {
                  // Detached: keep the estimate.
                }
              };
              handle.addEventListener("focus", syncValue);
              handle.addEventListener("pointerenter", syncValue);
              handle.addEventListener("pointerdown", (evt) => {
                startColumnResizeFromDOM(handle, evt);
              });
              handle.addEventListener("dblclick", (evt) => {
                evt.preventDefault();
                evt.stopPropagation();
                replaceRenderedColumnWidths(
                  handle,
                  Array<number | null>(columns.length).fill(null)
                );
              });
              handle.addEventListener("keydown", (evt) => {
                resizeColumnsFromKeyboard(handle, evt);
              });
            }
          }

          if (!cols.querySelector(":scope > .nf-cols-menu")) {
            const btn = cols.createEl("button", {
              cls: "nf-cols-menu",
              attr: {
                type: "button",
                tabindex: "0",
                "aria-label": t("Column options"),
              },
            });
            controls.push(btn);
            setIcon(btn, "columns-2");
            btn.addEventListener("mousedown", (evt) => {
              evt.preventDefault();
              evt.stopPropagation();
            });
            btn.addEventListener("click", (evt) => {
              evt.preventDefault();
              evt.stopPropagation();
              openColumnsMenuFromDOM(btn, evt);
            });
          }
          settleColumnControls(cols, controls);
        }
      }

      const tables = [
        ...(el.matches("table") ? [el as HTMLTableElement] : []),
        ...Array.from(el.querySelectorAll<HTMLTableElement>("table")),
      ];
      for (const table of tables) {
        if (
          table.closest(
            ".nf-table-scroll, .table-wrapper, .cm-table-widget, .markdown-source-view, " +
              ".block-language-dataview, .block-language-dataviewjs"
          ) ||
          table.classList.contains("table-view-table")
        )
          continue;
        const parent = table.parentElement;
        if (!parent) continue;
        const ownerDocument = table.ownerDocument;
        const wrapper = ownerDocument.createElement("div");
        wrapper.className = "nf-table-scroll";
        parent.insertBefore(wrapper, table);
        wrapper.appendChild(table);

        // A narrow table should not add a redundant landmark or Tab stop.
        // Keep those semantics in sync with real horizontal overflow as the
        // pane, font, or table content changes.
        const syncAccessibility = () => {
          const scrollable = wrapper.scrollWidth > wrapper.clientWidth + 1;
          if (scrollable) {
            wrapper.tabIndex = 0;
            wrapper.setAttribute("role", "region");
            wrapper.setAttribute("aria-label", t("Scrollable table"));
          } else {
            wrapper.removeAttribute("tabindex");
            wrapper.removeAttribute("role");
            wrapper.removeAttribute("aria-label");
          }
        };
        const ownerWindow = ownerDocument.defaultView as (Window & typeof globalThis) | null;
        const Observer = ownerWindow?.ResizeObserver;
        if (Observer) {
          let wasConnected = wrapper.isConnected;
          const observer = new Observer(() => {
            if (wrapper.isConnected) {
              wasConnected = true;
              syncAccessibility();
              return;
            }
            // Postprocessors may run on a fragment just before attachment;
            // only treat disconnection as cleanup after the wrapper has
            // actually appeared in a document once.
            if (wasConnected) {
              observer.disconnect();
              plugin.tableScrollObservers.delete(observer);
            }
          });
          observer.observe(wrapper);
          observer.observe(table);
          plugin.tableScrollObservers.add(observer);
          // A wrapper that never reaches a document never fires the
          // observer, which would then hold its (pop-out) window forever.
          // Obsidian unloads the section's render child with the section.
          bindToSection(wrapper, ctx, () => {
            observer.disconnect();
            plugin.tableScrollObservers.delete(observer);
          });
        }
        ownerWindow?.requestAnimationFrame(syncAccessibility);
      }
  };
}

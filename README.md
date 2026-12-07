# Notion Operation

Notion Operation brings a Notion-inspired editing experience to Obsidian. It adds block-based controls, slash commands, a floating formatting toolbar, and richer ways to organize and edit notes while keeping their contents in your vault as Markdown and HTML.

The plugin is designed for **Obsidian desktop 1.15.1 or later**. Many visual editing controls are intended for Live Preview; some enhancements also appear in Reading view.

## Installation

### Manual installation

1. Build the plugin with `npm install` and `npm run build`, or obtain the built plugin files.
2. Create a `notion-operation` folder inside your vault's `.obsidian/plugins/` directory.
3. Copy `main.js`, `manifest.json`, and `styles.css` into that folder.
4. Reload Obsidian, then enable **Notion Operation** under **Settings → Community plugins**.

## Getting started

1. Open a note in Live Preview and hover over a block. Drag the handle to move the block, click it to open the block menu, or click **+** to insert a block below.
2. Type `/` and search for an item such as `/h2`, `/todo`, `/callout`, `/table`, or `/toc`.
3. Select text to open the formatting toolbar.
4. Open the command palette and run **Open shortcut guide** to see the available shortcuts. You can change command hotkeys in **Settings → Hotkeys**.

## Features

### Block editing

- Drag paragraphs, headings, lists, quotes, callouts, tables, code blocks, and other supported blocks to rearrange them. Blocks can also be moved or duplicated with commands.
- Use the block menu to insert, duplicate, delete, color, or convert blocks. Supported conversions include text, headings, lists, to-dos, quotes, callouts, toggles, code blocks, and equations.
- Press `Escape` to select the current block, use the arrow keys to move the selection, and hold `Shift` to extend it. Press `Enter` to return to editing.
- Use `Tab` and `Shift+Tab` to indent or outdent supported blocks. Lists, tables, and code blocks retain their respective indentation or navigation behavior.
- Add captions to images, tables, and code blocks. Image controls also offer width options.

### Slash commands

Type `/` in a note to search and insert content without leaving the keyboard. The menu includes:

- Text, headings, bulleted and numbered lists, to-dos, quotes, dividers, callouts, and toggles.
- Tables, two- or three-column layouts, tabs, code blocks, and a table of contents.
- Inline and block equations, Mermaid diagrams, images or embeds, videos, and internal links.
- Interactive HTML webpages with `/html-embed` or `/网页`.
- The current date or time, yesterday, and tomorrow.
- Block text and background colors, such as `/red` and `/blue background`.
- Templates from Obsidian's core Templates plugin when available.

### Formatting and appearance

- Select text to show a floating toolbar for common formatting, links, text colors, highlights, and comments. A table toolbar offers actions for the active cell.
- Apply colors to an entire block from its handle menu or the slash menu. Commands can reapply the last used text or highlight color.
- Enable **Marathon Faction Colors** in the plugin settings to add six faction colors to the text, highlight, and block color menus. Existing faction-colored content remains visible when the option is turned off.
- Hide supported Markdown and HTML formatting markers in Live Preview while keeping the source editable. Source mode retains the underlying syntax.
- Enjoy cleaner rendering for headings, quotes, dividers, tasks, inline code, tables, and Mermaid diagrams. List markers vary with nesting depth.

### Tables

- Navigate table cells with `Tab` and `Enter`, and add a row automatically when navigating past the end.
- Insert, delete, and move rows or columns; duplicate rows; sort a column; adjust alignment; and format a table through available table controls and commands.
- Apply table and cell background colors and add a caption.
- Paste tab-separated spreadsheet cells onto an empty line to create a Markdown table. The **Table: paste clipboard as table** command is also available.

### Columns

Create side-by-side layouts with `/columns`, the block menu, or by dragging a block to the right edge of another block. Columns can be edited and resized, and individual widths can be recorded in the note.

Columns use nested `[!nf-cols]` and `[!nf-col]` callouts. Other Markdown applications can still display their contents as quoted text, although the side-by-side layout requires the plugin.

### Toggles and callouts

- Insert `/toggle` or convert a block into a toggle to create a foldable section. Its open or closed state is stored in the note. Commands are available to fold or expand toggles and foldable callouts throughout a note.
- Insert callouts with `/callout`, a specific type such as `/warning`, or the `>!` typing shorthand. A trailing `+` or `-` on the shorthand creates a foldable callout.
- Change a callout's type, color, or icon from its block menu. Choose a built-in icon or an emoji.
- Enhanced editing keeps quoted content together when typing or pasting and provides convenient Enter and Backspace behavior.

### Tabs

Use `/tabs` to insert a tabbed block. Switch between panels and use the tab controls to manage labels and tabs. A basic tab group is stored in the note like this:

````markdown
```multitabs
tab: First
Content for the first tab.
tab: Second
Content for the second tab.
```
````

### Code blocks and diagrams

- Create fenced code blocks with the slash menu or Markdown syntax. Pick a language for syntax highlighting.
- Enter preserves indentation, Backspace removes an indentation level at the start of code, and an unfinished opening fence can be automatically closed.
- Press `Cmd/Ctrl+Shift+Enter` to exit a code block below it. Code blocks can also have captions.
- Insert Mermaid diagram blocks from the slash menu and view their rendered diagrams.

### Web embeds

Insert a webpage with `/html-embed`, `/网页`, or the **Insert HTML Embed** command. The URL-only form remains valid:

````markdown
```html-embed
https://example.com
width: 600
height: 400
```
````

Drag the right or bottom edge to resize one dimension, or drag the bottom-right corner to resize both. The dimensions are saved in the note; press Escape while dragging to cancel. Without explicit dimensions, the block fills the available width and is 500 pixels high. HTML Embed can be enabled or disabled in plugin settings. Some websites may not load inside Obsidian. If another HTML embed plugin is installed, disable it to avoid both plugins registering the same `html-embed` block.

### Links

- Use the link card to insert or edit a link's text and destination, open a link, or remove it.
- Paste a URL over selected text to create a Markdown link.
- Paste a bare URL to fetch its page title in the background and turn it into a titled link. If the page cannot be reached, the original URL remains.

### Comments

Select text and use the toolbar, **Add comment** command, or `Cmd/Ctrl+Shift+M` to attach a comment. Click or hover over the highlighted anchor to read, edit, or resolve it. **Show comments in this note** lists the note's comments and lets you jump to or resolve them.

Comments are stored in the note as HTML attributes; they are not a remote collaboration or notification system.

### Table of contents

Use `/toc` to generate a nested list of links to the note's headings. Refresh it with the control in Live Preview or the **Refresh table of contents** command after changing headings. The list is written as Markdown links, with a marker that identifies it for future refreshes.

### Page icon, cover, and style

Hover above a note's title to add an emoji icon or a cover. Covers can use an image, a color, or a built-in gradient. The icon and cover information is saved in the note's frontmatter.

Use the note's **⋯ → Page style** menu to choose a font, small text, or full width for that note. These choices are stored as frontmatter CSS classes.

### Lists and typing shortcuts

- Type `[]` followed by a space to start a to-do.
- Backspace at the start of a list item, to-do, or heading removes its marker in one step.
- Empty headings and list items show placeholders, and nested lists receive visual indentation and marker styling.

## Data and compatibility

Your notes remain files in your Obsidian vault. Standard content uses Markdown; some features add HTML, frontmatter, custom callouts, or `multitabs` fenced blocks. Their source remains in the note, but plugin-specific presentation and interactions may not be available in other Markdown editors or when the plugin is disabled.

The page header yields to supported banner or icon plugins when they are enabled. Fetching a pasted URL's title requires access to the destination page.

## Development

```bash
npm install
npm run build       # Bundle the plugin into main.js
npm run typecheck   # Check TypeScript types
npm test            # Run type checking and the test suites
npm run build:release  # Build and copy release files to dist/notion-operation
```

## License

[MIT](LICENSE)

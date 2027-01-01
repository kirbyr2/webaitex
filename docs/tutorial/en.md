# WebAiTeX: mouse, trackpad and keyboard

**Languages:** [English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md) · [Русский](ru.md)

This guide lists the **installation defaults**. To see or change the bindings that are active on your installation, open **Settings → Shortcuts and gestures**. That page always shows the current bindings, and **Restore default gestures** brings back the defaults described here.

## Where to click

| Where | Left-click | Right-click |
| --- | --- | --- |
| PDF or Markdown preview in **Pointer** mode | Read, follow links, select text | Write a Note at once: inside selected text it quotes the selection, elsewhere it inserts a Note at that point (a middle-click does the same) |
| TeX or Markdown source in **Normal editing** | Place the caret, select text | The browser’s own menu. Source Notes use the middle button and **Shift** (see below) |
| Blue quotation in an expanded Note | Select and copy text. On a compiled PDF the quotation is the TeX source, trimmed to the selection: drag the handles at its ends inward to send less, or press one to see the text around it and drag outward to send more; **⟲ Reset** restores it. | Edit the code in place at the word under the pointer (rest the pointer on a word to see this) |
| Elsewhere in an expanded Note | Each part keeps its own action; the empty part of the header collapses the card or hides the popup | Nothing special: a Note never collapses on a right-click |
| **Send** button in the chat | Send the draft (chevron: send options) | Open the send options |
| Model control in the chat | Model, effort and speed | The full model list |
| A conversation in the history list | Continue the conversation | **Pin**, **Rename**, **Copy terminal resume command**, **Open containing repository**, **Hide conversation** |
| A file in the file tree | Open it | New file, rename, delete, **Download to device** |
| A document tab | Show the tab | **Move to other pane**, **Reveal in file tree**, **Copy relative path**, **Close other tabs** |
| **Build** button | Build (chevron: build menu) | **Automatic build**, **Force full rebuild**, **View build log**, **Build Diagnostics** |
| PDF page-number field | Type a page and press Enter | **Copy current page number**, **Copy page as image** |
| A build diagnostic | Jump to the source line | **Copy error**, **Add error to chat draft** |
| Sidebar icon row | Switch panel; drag an icon to reorder it; drag empty space to the other side to swap the sidebar and the document | **Panel icon layout** |

**Click or drag?** A press becomes a drag only after the pointer moves about 5 pixels; anything shorter is a click. A right-button drag never opens a menu as well.

**Trackpad.** A secondary click (two-finger click, or Control-click on a Mac) is a right-click everywhere in this guide. A trackpad has no middle button and no right-button drag: use **Shift + left-click** for a Note at a point or on a selection, **Shift + left-drag** to quote text and, in the PDF, **Space + left-drag** for a rectangle.

**Mouse wheel on the icon row.** When the sidebar icons do not fit, a scrollbar appears beneath them; scrolling the wheel down over the row reveals the icons on the right, scrolling up brings back the left ones.

## Default Note gestures

These defaults apply in PDF or Markdown preview **Pointer** mode and in source **Normal editing**.

| Action | Preview, mouse only | Source, mouse only | Keyboard with the left button |
| --- | --- | --- | --- |
| Ordinary click | Left-click to read or follow a link | Left-click to place the caret | No key needed |
| Select text | Left-drag | Left-drag | No key needed |
| Select a word | Double left-click on text | Double left-click on a word (matching text in view is highlighted) | No key needed; a double-click never opens a Note |
| Insert a Note at a point | Middle- or right-click outside the selection | Middle-click outside the selection | **Shift + left-click** at the point, in either pane |
| Quote an existing selection | Middle- or right-click inside it | Middle-click inside it | **Shift + left-click** inside it, in either pane |
| Quote a new text range | Middle-drag across text | Middle-drag across text | **Shift + left-drag**, in either pane |
| Draw a rectangle Note | Right-drag | No rectangle tool | **Space + left-drag** in the PDF |

The preview’s **Create Note** click is **Right and middle click** by default. In Settings you can choose **Right-click** or **Middle-click** alone; either opens the Note at once with its prompt focused — there is no intermediate menu. A button that no gesture uses keeps its ordinary behaviour. A double-click always selects a word. Turn off **Shift + left-click** on the **Create Note** and **Note at a click** rows if you want Shift-click to extend a selection instead.

The explicit toolbar modes also work with the left button alone: in PDF **Text Note** and source **Write Note**, click to insert or drag to quote; in PDF **Rectangle Note**, click to insert or drag a rectangle. In Split, the pane where the gesture starts decides what it does.

Hover any button for a moment: its tooltip names both the left-click and the right-click action.

## Practical tasks

### Quote a sentence or frame an equation in the PDF or Markdown preview

Stay in **Pointer** mode.

1. **Quote a sentence:** drag across it with the middle button, or hold **Shift** and drag with the left button. The text is highlighted as you go; release to open its Note. To quote text you have already selected, right-click, middle-click or **Shift + left-click** inside it; on unselected space the same click inserts a Note at that point.
2. **Frame an equation:** drag a box with the right button, or hold **Space** and drag with the left button. The rectangle follows the pointer; release to open its Note. Holding Space does not scroll the page. On a compiled PDF its quotation is the TeX source of the words inside the rectangle, trimmed the same way as a text Note's.
3. **The key can come later.** Start an ordinary left drag from A to B, then press **Shift**: the text from A to B is highlighted at once, even if the pointer is still. Press **Space** instead and the rectangle A–B appears. Once the gesture has started, releasing the key early does not cancel it.
4. **Cancel** with **Esc** before releasing the button. Nothing is created.

The **Text Note** and **Rectangle Note** toolbar modes still work as before; the shortcuts simply save switching modes. In Split, the gesture applies to the pane where the drag starts.

### Write a Note in TeX or Markdown source

Stay in **Normal editing**. The right button belongs to the browser here (its menu, spelling suggestions), so source Notes use the middle button and **Shift**:

- **Middle-drag** (hold the wheel) or **Shift + left-drag** across text: the range is highlighted, and releasing opens one Note quoting it.
- **Middle-click** or **Shift + left-click inside a selection:** the selection stays and a Note quoting it opens.
- **Middle-click** or **Shift + left-click elsewhere:** an insertion Note opens at that line and column, even if something else is selected.
- **Double left-click** selects a word and highlights its other occurrences in view, as usual. It never opens a Note.

In Split, the source side uses these source gestures and the PDF or preview side uses the preview gestures above.

### Edit the source from a Note, or put the Note away

- **Right-click a word** in the blue quotation, or click the pencil (**Edit code**) in the Note's header: the quotation becomes an editor of the TeX file itself, with the caret at that word. What you type shows in the TeX tab at once, and the other way round; ⌘Z (Ctrl+Z) undoes in both, and **Esc** ends the editing. Rest the pointer on a word for a moment and a tooltip names both ways; while the pointer is on a word, ⌘⌃J (Ctrl+Alt+J) does the same, even with the caret still in the prompt. From the keyboard, press **Tab** until a word of the quotation has focus, move between words with **←** and **→**, and press ⌘⌃J (Ctrl+Alt+J).
- **Left-drag** in the blue quotation selects text for copying.
- **Click the header** of an expanded Note (its empty part darkens under the pointer) to collapse the chat card or hide the PDF popup; click a collapsed card to expand it. In the PDF, pressing any mouse button on the page outside an open popup also hides it, and the same press still selects, drags, follows a link or opens another Note. Your question and images are kept and come back when you reopen it. A right-click inside a Note never collapses it.

### Review an agent’s changes

In **Review** mode, **Other changes** lists every change of the round as cards in one list: scroll to browse them, and click a card’s header (its number or empty space) to collapse or expand it. On a pending change, click anywhere on the red **Before** excerpt to reject it or on the green **After** excerpt to accept it; the row darkens under the pointer. The ✓ and × buttons in the header do the same, and the file link opens the source.

### Chat, history, files and the toolbar

- **Send options:** right-click anywhere on **Send** (or click its chevron) for **Preview & edit message**, **Goal ›** (set, edit or clear the agent’s goal), **Task notification settings…** (while a task runs) and **Delete current draft** (closes it at once; **Reopen** in its notice or ⌘⇧T / Ctrl+Shift+T brings it back); with several drafts, also **Merge into another draft**. Opening the menu never sends.
- **Full model list:** right-click the compact model control in the composer.
- **Note popups** have no send buttons: **Enter** in a popup is a new line. Choosing **Text Note** or **Rectangle Note**, or starting a Note in a document, opens the leftmost visible agent of the icon row unless an agent panel is already open; send the Note from its prompt box on the left.
- **While an agent is working:** **Send** (or Enter) queues the message: it appears above the composer as **Queued** and the composer clears. When the reply finishes, queued messages are sent in order, one per turn. **Steer** delivers a queued message to the running reply at once, so the agent can use it while it keeps working.
- **Composer keys:** **↑** in the empty composer brings back your last prompt in this conversation for editing. A faint suggested next message is accepted only with **Tab**; clicking it simply places the caret, so you can type or paste over it.
- **New repository with an agent:** opening Codex, Claude Code or Antigravity from the Repositories screen, or **Create with an agent**, fills the composer with an editable request that includes the `.gitignore` and `.latexmkrc` templates. Nothing is sent until you press **Send**.
- **Conversation tabs:** open conversations are tabs along the top of the agent panel; double-click or **F2** renames, a right-click opens the same menu as the history, and **＋** starts a new conversation, whose empty page lists the recent chat history.
- **History:** on a new conversation's page, right-click a row to **Pin**, **Rename**, **Copy terminal resume command**, **Open containing repository** or **Hide conversation**. **Hidden** lists hidden conversations with **Restore**.
- **Download a file:** right-click it in the file tree and choose **Download to device**. The **…** menu of an open document offers **Download source** and **Download PDF**.
- **Toolbar layout:** drag a sidebar icon to reorder it, or drop it on **Hide from toolbar**. Right-click the icon row for **Panel icon layout**.

### Tabs, builds, pages and diagnostics

- **Document tab:** right-click it for **Move to other pane**, **Reveal in file tree**, **Copy relative path** or **Close other tabs**.
- **Build:** right-click the button, or click its chevron, for **Force full rebuild** (`latexmk -g`), **View build log** and **Build Diagnostics**, a panel at the bottom of the document. **Automatic build** there switches this document only; the Changes button’s chevron has **Review each change** the same way.
- **Page number:** right-click the page field for **Copy current page number** or **Copy page as image** (the whole page, not just the visible part).
- **Add a compiler error to a draft:** open **Build Diagnostics**, right-click the error and choose **Add error to chat draft**. If several agents are visible, choose which one. The error is appended to that agent’s draft; existing text, Notes and images stay, and nothing is sent until you press **Send**.

## Keyboard shortcuts

| macOS | Windows / Linux | Where | Effect |
| --- | --- | --- | --- |
| ⌘⌃J (Cmd+Control+J) | Ctrl+Alt+J | TeX, PDF and Markdown views | Jump between source and preview |
| ⌘⌃J (Cmd+Control+J) | Ctrl+Alt+J | A focused word of a Note quotation | Edit the code in place at that word (like right-clicking it) |
| ⌘⌃J (Cmd+Control+J) | Ctrl+Alt+J | The word under the pointer in a Note quotation | Edit the code in place at that word, even while the prompt has focus |
| ⌘⌃A / ⌘⌃S (Cmd+Control+A / S) | Alt+Shift+A / S | Document tabs, or draft tabs while the agent panel has focus | Previous / next tab |
| ⌘⌃⌥A / ⌘⌃⌥S (Cmd+Control+Option+A / S) | Alt+Shift+1 / 2 | Agent panel | Previous / next conversation tab (also Ctrl+Tab / Ctrl+Shift+Tab while the conversation has focus) |
| ⌘T / ⌘⇧T (Cmd+T / Cmd+Shift+T) | Ctrl+T / Ctrl+Shift+T | Anywhere (the agent panel opens if needed); the desktop app, as browsers keep these keys | New draft tab / reopen the last closed draft |
| ⌘⌃M (Cmd+Control+M) | Alt+Shift+M | The Note that is open, else the current agent panel's prompt (agents that can listen: Codex and Antigravity) | Start / end a recording |
| ⌘⌃X / ⌘⌃C / ⌘⌃V (Cmd+Control+X / C / V) | Alt+Shift+X / C / V | TeX, Markdown and HTML tabs | Show source / preview / split view |
| ⌘⌃Z (Cmd+Control+Z) | Alt+Shift+Z | Chat history and document readers | Swap with the return position |
| ⌘⌃E (Cmd+Control+E) | Alt+Shift+E | Document workspace | Toggle document full screen |
| ⌘⌃R (Cmd+Control+R) | Alt+Shift+R | Document workspace | Toggle Focus mode |
| ↑ | ↑ | Empty chat composer | Recall the last prompt you sent in this conversation |
| Tab | Tab | Chat composer showing a suggestion | Accept the suggested next message |
| ⌘-click | Ctrl+click | Compiled PDF | Inverse SyncTeX: show the source of a point |
| ⌘F | Ctrl+F | PDF, TeX and Markdown views | Find |
| ⌘S | Ctrl+S | TeX and Markdown source | Save the focused source editor |
| Esc | Esc | Note popups, gestures | Hide the Note popup; cancel an unfinished gesture |

**Worked example of ⌘⌃J / Ctrl+Alt+J.**

1. In a paper’s TeX view, place the caret in a sentence and press ⌘⌃J (Ctrl+Alt+J). The view opens Split if needed, and the sentence is highlighted in the compiled PDF.
2. In the PDF, select a few words of a passage and press the shortcut again: the source opens at that passage.
3. In a Markdown file, the same shortcut jumps from the caret in the source to the matching block in the preview, and from a selection in the preview back to the source.

You can rebind this shortcut under **Settings → Shortcuts and gestures → Keyboard shortcuts**; the page warns about conflicts and offers **Restore default**.

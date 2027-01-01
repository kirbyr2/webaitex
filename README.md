# WebAiTeX

WebAiTeX is a self-hosted, PDF-first LaTeX workbench for mathematicians. It runs on your own computer or server, and you use it in its desktop app or a web browser. It supports Linux (x64 and ARM64), macOS (Intel and Apple Silicon) and Windows through WSL 2.

You read the typeset paper, mark a step of a proof, and ask **Codex** or **Claude Code** about it. The agent can then edit the source, and you review the typeset result without leaving the PDF.

WebAiTeX drives the official `codex` and `claude` command-line tools you already have. It adds no prompt of its own (only a short text about the environment: [what agents are told](#what-agents-are-told)), and it keeps no chat database: conversations are the CLIs' own history, so you can continue any of them in a terminal.

The interface is available in English, 简体中文, 繁體中文, 日本語, Français, Deutsch and Русский.

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Operating modes](#operating-modes)
- [Signing in](#signing-in)
- [Remote access](#remote-access)
- [Agents](#agents)
- [Configuration](#configuration)
- [Security model](#security-model)
- [Development](#development)
- [Author and credits](#author-and-credits)
- [License](#license)

## Demo

![Ask where you point, in the paper and in the reply](https://github.com/kirbyr2/webaitex/raw/demo/note.gif)
Ask where you point, in the paper and in the reply: a box around the matrix formula (2) quotes its TeX source, and the quotation's handles trim it to the whole formula; in the chat, formulas show typeset, with the paper's own macros. Then a phrase of the agent's reply, quoted in a Note, asks the next question.

![Speaking a question instead of typing it](https://github.com/kirbyr2/webaitex/raw/demo/voice.gif)
Speaking a question instead of typing it, here to Codex: each Note gets its own recording, on Lemma 1 and on Theorem 2, and the reply answers place by place. With nothing written, the Send button is a microphone: one click records, the next sends. The recordings stay in the conversation and can be played. (The subtitles are only in the animation, which has no sound.)

![The review](https://github.com/kirbyr2/webaitex/raw/demo/review.gif)
The review: the agent's edit of formula (1) is built and shown before and after, side by side, and one click accepts it.

![Several Notes across draft tabs, and the agent's suggestion as a new tab](https://github.com/kirbyr2/webaitex/raw/demo/drafts.gif)
Several Notes across draft tabs, and the agent's suggestion as a new tab: two Notes selected together go onto ＋ as a draft of their own and one comes back; after the reply, the suggested next message opens in a new tab and the Notes stay where they are.

![Dragging along the two navigation rails, and returning to the text](https://github.com/kirbyr2/webaitex/raw/demo/navigation.gif)
Dragging along the two navigation rails: one press from a rail's button onto the rail lists what is there, and the view follows until you let go. First the prompts of a long conversation, to a reply whose link moves the PDF to Theorem 2; then the paper's sections and theorems, back to Theorem 1. The return control comes back to the line you were reading.

![A reply's explanations in the PDF](https://github.com/kirbyr2/webaitex/raw/demo/explain.gif)
A reply's explanations in the PDF: asked how Section 2 proves Theorem 1, Claude names three places, and the words it quotes are underlined, each with a small bubble beside it. Resting on a link or on the end of its line shows the whole explanation, a click on the link leads to the words, and a click on a bubble opens the explanation next to the lines it is about. **Ask a follow-up** quotes it in a Note.

![A Mermaid diagram in the chat, with formulas in its labels](https://github.com/kirbyr2/webaitex/raw/demo/diagram.gif)
A Mermaid diagram of how the paper's results depend on each other, with formulas in its labels: the source turns into a drawing as soon as the reply has it complete, a button switches between the two, and a click enlarges it.

![An interactive page that explains a formula](https://github.com/kirbyr2/webaitex/raw/demo/interactive.gif)
An interactive page that explains a formula: asked how the map (3) opens the slit, Claude writes a page and links it, and a click runs it beside the chat. The slider lengthens the piece of the slit and its image on the circle together, the arc length and the harmonic measure are computed as it moves, and the page's link to formula (3) leads to the PDF.

![All projects in one table](https://github.com/kirbyr2/webaitex/raw/demo/projects.gif)
All projects in one table, whatever folder they are in: three get a tag at once, a click on the tag and one more condition leave two papers, and the filter is saved as a file that stands with the recently opened repositories. Then the paper opens, and the small button between TeX and PDF shows both.

![One backend, several devices and agents](https://github.com/kirbyr2/webaitex/raw/demo/devices.gif)
The backend runs apart from its windows: a question to GPT (Codex) from the phone shows on the computer at once, and Claude keeps its own conversation.

The animations are recorded by `scripts/demo-gifs.mjs` (`npm run build && npm run demo-gifs`) on a generated demo paper among made-up projects, with the agents' replies and the interactive page replayed from fixed scripts, the long conversation written as a fixed transcript, and a synthetic sound in place of a voice. They live on the `demo` branch, not on `main` (see [Development](#development)).

## Features

### Papers and PDFs

- **Repositories.** Each paper project is a Git repository on the server. A repository browser lets you open existing repositories, create new ones (or let an agent create one), and upload, download, move and extract files. A new repository is a LaTeX paper, Markdown notes, or code or other: the type chosen at the top of the form fills in its `.gitignore` (for a paper the template in Settings, which leaves out PDFs and other build output; for the others only what never belongs in Git) and, for a paper, a `.latexmkrc`. Everything can be seen and changed before it is created, and files the folder has already are kept. Files and folders dragged in from the computer go where the highlight says (**Upload to figures/**): in an open repository's file tree into the folder under the pointer (a file's row means the folder it is in; a collapsed folder opens when you rest on it), in the repository browser into a folder's row, in the list or the sidebar, or anywhere else into the folder shown.
- **Projects.** **Folders | Projects** at the right end of the repository browser's path shows, as a table, every project below the folder at any depth, with its name, tags, type, location, when its sources last changed and when it was last opened; sort, filter and search it as you would a database in Obsidian. Every repository opened with WebAiTeX is a project; **Make WebAiTeX Project** in the menu of selected folders adds others. **Edit Tags…** in a row's menu sets tags, and **Save Filter…** keeps a filter as a file ([details](#project-entries)). For an open repository, **Settings → This Project** has its type, its tags and **Reset WebAiTeX state**.
- **Builds.** Builds use `latexmk` and honour the project's `.latexmkrc` and `% !TeX program` directive. They can be automatic after every change or manual: **Automatic build** in the menu of the Build button (its chevron) switches the open document, on every device that has it open, until it is closed everywhere; the default is **Settings → LaTeX → Build mode**. **Build Diagnostics** in the same menu opens a panel at the bottom of the document with the errors and warnings (a click goes to the source line) and the full log. When a build of the open document fails, the panel opens by itself: 3 seconds after your own edit, and at the end of the turn when an agent made it; the number on the Build button counts the errors. A failure in another document open here in a tab is a notification at the bottom right, which opens it. The same errors are reported once, until a build succeeds or another error appears; the number still counts them. A paper is watched and built only while some device has it open, also when its main file or an included one is a link to a file outside the repository (a note in Obsidian, say): once it is closed everywhere, changes wait until it is opened again, and only the build that a review of an agent's changes needs still runs. WebAiTeX builds where `.latexmkrc` says (its `$out_dir`, else beside the main file), the same files a `latexmk` of your own would write. While an agent runs its own build of the paper (a `latexmk`, `pdflatex`, `xelatex`, `lualatex` or `tectonic` command not aimed at a temporary directory), WebAiTeX doesn't build: changes meanwhile wait, a build already running is stopped, and builds resume when the agent's command ends. Agents are told to check compilation in their own temporary directory. If a compiled PDF can't be opened (two programs wrote it at once, say your own `latexmk` in a terminal), the viewer waits for the next change of the file and tries once more; then it says the PDF is damaged and offers **Delete PDF** (the PDF and its SyncTeX file are deleted and the paper is built again) and **Copy a prompt for the agent**, a message telling an agent not to build the paper itself.
- **SyncTeX in both directions.** Cmd/Ctrl+click in the PDF jumps to the source. Cmd+Control+J (macOS) or Ctrl+Alt+J (Windows/Linux) jumps from the source to the PDF.
- **Views.** TeX, PDF, or both side by side (**Split**), with optional synchronized scrolling; for a Markdown or HTML file the source `</>` and its preview, an eye. The small button between the two shows both and lights up with them; a further click on it swaps the sides, and a click on one of the two shows only that one. In the document's “…” menu, every on/off choice (Sync scrolling, Show line numbers, Word wrap…) is a switch, and every row starts at the same left edge (no empty space where a checkbox would be): clicking the row toggles it and the menu stays open; the arrow keys move between rows and Space or Enter toggles. When the document toolbar is too narrow, its groups go into the “…” menu one at a time: first Find, then the Note selection tools (one row in the menu), Zoom, Changes and the build status, and last Undo/Redo and the page number; they come back in reverse order as it widens. **Settings → Reader defaults** chooses the view a paper opens in (PDF, Source or Split; a paper without a PDF yet opens in Split) and the view of Markdown and HTML files (Preview, Source or Split). It applies to plain opens (the file tree, the repository overview, Open Recent, a project entry); a link or SyncTeX to a line, a Note and an open tab keep their own view, and a `.tex` file other than the paper's root opens in its source.
- **Quick hints.** Actions that aren't visible (right-click menus, drags, middle-click) are explained by a hint that appears quickly when the pointer rests on the control, or when it is reached with the keyboard. A tab's hint names all three clicks, including **Middle-click: close this tab**.
- **Navigation rail of a document.** A button at the top of the document's scroll bar, as wide as the bar, expands a rail beside the page and collapses it; it stays in place in every view and at every zoom, and in full screen. With the sidebar on the right, or scroll bars that show only while scrolling, it stands in the toolbar instead, at the end away from the chat. The rail has a paper's sections, theorems (everything declared like them, without proofs) and numbered or tagged formulas in the order of the paper, through all its included files, or a Markdown file's headings. It works like [the chat's](#agents): hovering previews the entry, a click jumps, pressing lists all entries, dragging scrubs, a line marks where you are reading.
  - Entries read as in the PDF ("Theorem 3.2 (Parseval)" and its first words), with formulas typeset. Three small buttons at the top choose sections, theorems and formulas; at first sections and theorems are shown, and the choice is remembered on the device.
  - What you write shows at once, without a build. Numbers and places in the PDF are those of the last build; numbers without a label are read from the PDF, and what isn't found there has none.
  - A jump keeps the view: the PDF goes to the exact place, the source to the line, Split to both, and the return control goes back. The rail opens and closes only by its button, for each document on its own; after a reload it is closed.
  - Not for phones, HTML files, or PDFs and DjVu files without source.
  - The two rails stand on opposite sides, between the page and the scroll bar. Note numbers stand between a rail and the text, narrower if need be, and a source leaves room for a rail on either side.
- **Hover previews.** Hovering a link, a reference or an entry of a navigation rail previews where it leads. Move the mouse onto the preview, slantwise or across other links if need be, and scroll it to read what comes before and after:
  - A link in a PDF scrolls through the whole PDF; a `\ref`, `\cite` or a theorem, formula or citation number through the PDF around it, or the source file when it isn't in the PDF yet; a link to lines through the PDF (TeX and PDF files) or the whole file; a link to a heading through its file; a link to a reply through the whole reply. An entry of a rail opens the conversation or the document below its name, also messages not loaded yet.
  - At the first scroll a small preview grows and the text under the mouse stays where it is; the passage is lightly marked, and in a PDF the corner shows the page. The document behind, its selection and the cursor don't move. In a Markdown or HTML file, long code and formulas scroll sideways by themselves (sideways on a trackpad, Shift + wheel, or their scroll bar).
  - It closes shortly after the mouse has left both, with Esc, or with the wheel elsewhere. A PDF opened through a share link has these previews too; touch screens have none.
- **PDF reader.** Space and Shift+Space don't page the PDF (Space is a Note gesture key); scroll with the wheel, trackpad or Page Up/Down. Page thumbnails, the document outline, zoom, find, internal links with a return position (after a link, in every kind of document, a **Return** button stays for 30 seconds of looking at the document, then fades; the shortcut still returns), and standalone reader tabs for any PDF. **Outline and pages** in the document's “…” menu opens the outline, or the page thumbnails when the PDF has no outline (a drop-down switches between them; a close button), for PDF and DjVu; nothing floats over the page. PDF and DjVu views use the system's own scroll bars, unstyled: when they show follows the operating system (on a Mac, System Settings → Appearance → Show scroll bars), and dragging, Shift+wheel, trackpad swipes and touch are the browser's own. Hovering a link to a PDF in an agent reply shows its page (`#page=N`, else the first) as an image.
- **Images.** An image file in a tab, and an image of a draft or the chat enlarged by a click, zooms from its fitted size to 800%: a trackpad pinch or Ctrl/⌘ + wheel around the pointer, two fingers on a phone, the buttons and the keys **+**, **−** and **0** (Fit). Double-click (double-tap) switches between Fit and the actual size; dragging or scrolling moves a zoomed image. **Download** saves the whole image under its own name; on an iPhone or iPad it opens the share sheet, which can put it into Photos.
- **A compiled PDF opens as its paper.** Opening a paper's build output anywhere (the file tree, a link in an agent reply, Open Recent, a drop, the desktop app's Open) opens that paper's tab, with Source, Preview and Split, in Preview, instead of a second, plain PDF tab. It is recognized as an open paper's PDF, or by the SyncTeX file beside it naming a paper that builds to it. A link's `#page=N` goes to that page (in any PDF), and `x.pdf:120` is line 120 of the main TeX file.
- **Trimmed reading.** Each PDF page is shown without its white margins, running heads, running feet and page numbers, so the text is larger. It works on any PDF, not only TeX output:
  - A low-resolution render finds the ink; the text finds the running heads and feet: the outermost line at the top or bottom, set off by a gap, recurring at the same height on most pages, and a page number (`12`, `xii`, `Page 12`, `12 / 40`), starting or ending with one, or repeated. Only that line (and a rule next to it) is hidden; footnotes never are. Text turned 90° in a side margin on only one page or a few (an arXiv identifier) is hidden too. When nothing is recognized, only the white margins go.
  - Only the top and bottom are trimmed unless asked. The PDF tab's “…” menu (on phones too) has a **Trim** row of three buttons: **Trim top and bottom** (two chevrons, the default), **Trim all sides** (four chevrons pushing in) and **No trim** (four chevrons pointing out: the whole page). Each clears the edges set by hand, and the menu stays open. A PDF with nothing saved opens with **Default trim for new PDFs** in **Settings → Reader defaults**, the same for every PDF in every repository. The button matching the current margins has a blue border; none does after an edge is dragged by hand, and clicking the lit one changes nothing. A two-sided layout is recognized by where the text sits on each page, so an inserted blank page doesn't flip the mirroring; the first time one is opened, its sides are trimmed just enough for the text to line up from page to page, with a notice and **Undo**.
  - Twoside documents get boxes of the same size for left and right pages, mirrored; oneside documents one box. A page whose content goes further (a wide figure, a margin note) shows it: content is never cut. Slides, landscape and differently sized pages stay whole. The first pages give the box at once, the rest are analysed in the background, and the result is cached per PDF version. At fit width the usual page fills the width; a page that shows more has the same scale (the same text size) and is wider, centred, and the view scrolls sideways.
  - A blue line marks each page break where something is hidden; hovering it explains it. Click it (tap on a phone) to show that break; a faint dashed line stays there, and clicking it hides it again. Drag a page's edge (on a phone: long-press, then drag) to adjust the margins of every page; it snaps to the automatic position and to the page's edge, and in a twoside document the left and right edges mirror between facing pages. A trimmed side shows a blue line; an untrimmed one shows a faint line when the pointer comes near it. An edge set by hand is where you put it on every page, even if that cuts into the text (line numbers, a watermark, marks in the margin); edges you have not dragged stay automatic, and one dragged back to its automatic position is automatic again. Adjusted margins belong to the PDF (`.webaitex-local/pdf-margins.json`, the same on every device, kept after rebuilds); Trim top and bottom or Trim all sides returns to the automatic ones.
  - Everything keeps page coordinates: Notes, find, SyncTeX in both directions, links and the reading position. A target in a hidden part (a match in a running head) shows its page whole. Print, Download and Open in the system app use the original PDF.
- **Other documents.**
  - Markdown files open with Source, Preview and Split views and two-way navigation.
  - In a Markdown or HTML preview, **A−** and **A+** change the text size, which breaks the lines anew; a trackpad pinch, Ctrl/⌘ + wheel or two fingers on a touch screen zoom the page as a whole around that point (50–300%, on a phone 100–300%), and no line breaks elsewhere. Each document remembers both, a phone its own page zoom; the **…** menu resets them. A Note's box stays around what it was drawn around, at any size.
  - **Mermaid diagrams**: a code block marked `mermaid` is drawn in the Markdown preview, in the chat (replies, your own messages and Send preview), in shared pages and in print, in the light or dark theme's colours, with formulas (`$$…$$`) in labels.
    - The buttons on it switch between the drawing and its source and copy the source. A click enlarges it like an image; Download there saves an SVG. Find finds its words.
    - A diagram that can't be drawn shows its source, with the reason and the line above it. While you edit in Split, the last good drawing stays; in a reply being written, a diagram is source until its block is complete.
    - A box Note on it sends the whole block or a screenshot; in a reply it is quoted whole.
    - Mermaid is part of WebAiTeX, works offline and loads only when a diagram is shown. A diagram can't run scripts or load anything from the internet.
  - Static HTML files open with a sandboxed preview; **Run** runs the scripts of one that has any (see [Agents](#agents), Interactive pages).
  - DjVu files open with their text layer and outline.
  - Plain text files open in the source editor.
- **Document layout.**
  - Drag a tab to show two documents side by side.
  - Swap the sidebar and the document area.
  - Switch to document full screen or Focus mode.
  - Reopened tabs restore their reading positions.
- **Source editor.** CodeMirror 6 with LaTeX completion, previews of `\ref` and `\cite` targets on hover, find and replace, and selectable file encodings.
- **Undo and redo.**
  - ⌘Z / Ctrl+Z (or the toolbar) undoes the newest change to the file, whoever made it: you, an agent, or another program. Everything an agent writes to a file in one turn is one step.
  - The history is kept on the server, so undo still works after a reload, on another device or after a restart, without a Git commit.
  - When the undone turn also changed other files, WebAiTeX offers to undo it there too.
  - A rejected change can be undone as well: it is pending review again.
  - Only source files have a history, not build output, images or other binary files. It takes at most 100 MB per repository and 1 GB on the server; the oldest steps go first.

### Notes: asking about a precise place in the paper

- In the PDF or a preview, a **Note** quotes text, frames a rectangle (a formula, a diagram), or marks a point. In the source editor, it quotes a range or marks a position.
- Mouse and trackpad shortcuts create Notes without changing tools, for example a middle-drag, a right-drag, or Shift and Space with the left button. Every gesture can be rebound in Settings.
- A rectangle over a displayed formula quotes the whole display from the source.
- On a compiled PDF a text or rectangle Note quotes the TeX source of exactly the selected words (shown and sent as is); drag the handles at its ends to send less, or press one to see the source around it and drag outward to send more. A handle stops at any character, also inside a formula, a command, a link or `**bold**`, and exactly that is sent (arrow keys move it by a character, with Ctrl or Option by a word); **⟲ Reset** restores it.
- Text selected in a Markdown preview quotes its Markdown source, exactly the part selected (part of a bold phrase or of a link's label too; a formula whole at first), with the same handles and **Code** / **Preview**; when its source can't be found exactly, it quotes the text shown. A Note on an agent reply has the handles in its sidebar card once the card is active: they reach the start and the end of that reply, and the first line sent leads to the adjusted passage.
- A Note on a paper sends its code by default. **Code | PDF | Screenshot** in its header sends the text as it appears in the PDF (`[12]` and "Theorem 3" instead of `\cite{…}` and `\ref{…}`) or a screenshot of the selection instead; the choice is kept. A standalone PDF offers PDF and Screenshot, and a box with no text is a screenshot.
- A page or column break makes no difference to a Note on a PDF: a passage can be selected across it, or a box drawn across it as one frame, and the Note marks and quotes the text from its first word to its last. Running heads, feet, footnotes, figures and tables that stand in between are left out (a footnote selected itself is quoted), a word divided at the break is joined, and a screenshot shows the lines as if they stood on one page. Copying a selection from a PDF gives the same text.
- Each Note is sent with its source location from SyncTeX (`File: path:line`) and the quoted passage.
- Notes are numbered and can carry screenshots and images. They live in **drafts**: one draft per message, with tabs, drag-and-drop between drafts, and **Preview & edit message** to see exactly what will be sent. With one draft the row of tabs opens when you hover over the message box's upper edge; on a touch screen it comes by itself as soon as the draft holds something. **Prompt: New tab** (⌘T on macOS, Ctrl+T elsewhere) opens a draft from anywhere. After a draft is sent, you go on in a new empty one; the other drafts stay as they are and none is opened. Closing a draft (×, a middle click, Delete current draft) never asks: a notice offers **Reopen**, and **Prompt: Reopen closed tab** (⌘⇧T / Ctrl+Shift+T) brings back the last 10 closed drafts, newest first, with their text, images and Notes. They are kept with the drafts on the server. In a browser, Chrome and Safari keep both keys for their own tabs; they always work in the desktop app, and Settings can bind other keys. Every window and device open on the repository shows the same drafts: a Note written or deleted in one appears or goes in the others at once, and a device that was asleep or offline catches up when it is back. What is written on two of them at the same time is all kept: when it was the same draft, or one that was sent elsewhere meanwhile, the second text goes on as a draft of its own.
- **A Note's quoted code is edited in place.** The pencil in its header (or a right-click, or the sync shortcut, on a word of the quote) turns the quote into an editor of the TeX file itself: what you type shows in the TeX tab at once and the other way round, Cmd/Ctrl+Z undoes in both, and Esc ends the editing. The file is saved as usual. Edited code stays the Note's quote (text typed at its ends included); a quote deleted whole leaves a point Note at that place. After the paper is rebuilt, the Note's box in the PDF goes (its place in the old PDF no longer applies), and it sends Code only. When it opens, the quote box shows the sent part from its top, however many excluded lines come before it.
- A Note's popup has no send buttons: Enter in it is a new line. Messages go from the prompt box on the left, which holds the Note.
- A Note's popup is always shown whole, next to its selection where there is room. When the room there is too small, it covers the selection instead of being cut off; as you scroll to make room, it slides off the selection step by step, and it never moves back over it.
- One Note's popup can be resized (its edges and corners, or the grip at its bottom right; at least 280 × 160) and moved (drag its header) within the document view. That Note's popup then keeps that size and place next to its Note (also while the document scrolls, and when closed and opened again), and a taller popup gives its extra height to the quote box, so more of the quote shows (a screenshot is scaled to fit); other Notes are placed automatically, and a reload brings back automatic placement. Not on phones. A Note moves to another draft only from the prompt box, not from its popup or its number in the document.
- In a Markdown or HTML preview and in the source view, every Note of the current draft keeps its mark and number, not only the open one: the others are lighter, numbers at the same height sit side by side, and clicking a number opens that Note (Cmd/Ctrl-click selects it).
- Notes and prompts take PNG, JPEG, GIF and WebP images (pasted, dropped, attached or picked from the repository). On a phone, and on a tablet without a mouse or trackpad, the picture button in the chat and in a Note's question field opens the photo library and the camera, for several photos at once. HEIC/HEIF photos, as an iPhone takes them, are converted to JPEG on the server; other formats are refused with a message. Each image shows at once with its upload progress, then **Processing** while the server converts it; × cancels it, and one that failed says why and offers **Retry**. Send doesn't wait for them: the message joins its conversation's queue at once, marked **Uploading images, sends when done** with each image's progress, and goes to the agent by itself, complete, when the last one is in, also with another conversation, document or repository open; later messages of that conversation wait behind it, and until then it can go back to editing or be removed. A cut connection doesn't lose an upload: it goes on when the connection is back. If an image can't be uploaded, the message stays, **Not sent**, with the reason and **Retry**, **Send without this image** and **Back to editing**. The images are only in this browser tab until they are uploaded, so leaving the page meanwhile asks first; if it goes anyway, the message keeps its text and the images that were in, and the missing one can be added again. Only rewriting an earlier message still waits for its images. An image added in this browser tab shows from the local file until the tab is reloaded, also once it is sent; otherwise it loads from the server, once per browser.
- **Voice messages.** Codex and Antigravity can listen: a recording goes to the agent as it is, like an image, not turned into text. The microphone in the prompt box and in a Note's question field attaches one (shortcut ⌘⌃M, elsewhere Alt+Shift+M); with an empty draft the Send button itself records a whole message. At most 5 minutes each. It needs a model that takes recordings (at present GPT-6.3-Astra in Codex and the Gemini models in Antigravity); Claude takes none. Browsers record only over HTTPS or on this computer's own address (`http://localhost`); in the desktop app it works on every server.

### Agents

- **Codex**, **Claude Code** and **Antigravity** each have their own panel with the conversation and a composer. Open conversations are tabs along the panel's top, like document and draft tabs (running dot, pin, ×; double-click or F2 renames, right-click for the menu; drag to reorder; **＋** for a new conversation, whose empty page lists the recent chat history). **Conversations: Previous tab** and **Next tab** (⌘⌃⌥A / ⌘⌃⌥S on macOS, Alt+Shift+1 / Alt+Shift+2 elsewhere) step through them, and Ctrl+Tab does so while a conversation is focused. Conversations can be renamed, pinned or hidden, and their terminal resume command can be copied.
- **Opened mid-reply** (another device, the page opened again, a phone unlocked), a conversation shows its history and what the running reply has shown so far; after a lost connection it catches up by itself. A history that could not be loaded says so, and **Retry** reads it again without sending anything.
- **Long conversations** open at their latest batch, and earlier batches load above as you scroll up, keeping the line you are reading in place; the scroll bar covers what is loaded. From two prompts on, a button at the top of the chat's scroll bar (in the row of conversation tabs with the sidebar on the right beside a document, or with scroll bars that show only while scrolling) expands a **navigation rail** just outside the sidebar, on the document side (left of a sidebar on the right), as high as the document beside it (inside the chat at its right edge with the document area hidden), and collapses it again. Nothing else opens or closes it: expanded, it stays in every conversation until the next click, or until the page is reloaded. Pressing the button and dragging onto the rail shows it only for that one drag: on release you are at the prompt last pointed to, and the rail is as it was before. The rail counts your prompts, evenly spaced, and a line marks where you are reading, moving down within a turn's slot as you read its replies. Hovering previews the prompt of the turn under the pointer ("Prompt k of N", its time and first lines; ↑ ↓ step, Enter jumps) over the document area, and pressing the rail lists every prompt's first line beside its mark (some of them when they don't fit), the one under the pointer highlighted, until you release. A message that starts with a Note is called by what you wrote in it, or by the quoted place; links show their short names and formulas are typeset. Releasing where you pressed jumps there, loading only the part around it; dragging scrubs the chat (parts not loaded yet load after a short pause or on release) and leaves it at the last prompt pointed to. When marks are too dense, arrows at both ends step one prompt (hold to keep stepping). There is neither button nor rail with the sidebar hidden or on a phone.
- **Times.** A bubble shows its time at the lower left together with its buttons, when the pointer or the focus is on it, or after a tap; while the navigation rail is open, every bubble shows it. A message has the time it was sent, a reply the time it was finished or stopped, and the last reply of a turn also how long it took since the prompt (`14:35 · 3 min`). A line between bubbles names the day where it changes, and the day floats at the top while you scroll. Times are this device's local time in the interface language, with the full date on hover; they are not copied, quoted or found. Where a CLI's own history lacks a time (Antigravity's, Codex's replies), WebAiTeX records it; an older message whose time isn't known shows none.
- **Model, effort and speed** for each conversation, read from the installed CLIs. Every setting belongs to its conversation: model, effort, speed, the permission mode, Codex's working mode and the network switches. Changing one never changes other conversations. A new conversation starts from **Settings → Agent defaults** (model, effort, speed; anything not set there is the CLI's own default), with the permission mode at *Native session setting* and both network switches on. While a conversation is empty, a notice in its history shows the settings it will use.
- **Permissions.** The shield button under the composer shows the conversation's mode as an icon (gray for the asking modes, Accept edits, Auto and Deny all; a clipboard for Plan; amber for Allow all; a red warning for Full access). Each mode is listed once:
  - Codex: a working mode (Default, or Plan, which is read-only) and an approval policy: *Ask for untrusted commands* (`untrusted`), *Ask when needed* (`on-request`), **Allow all (in sandbox)**, **Deny all** (`never`) and **Full access (no sandbox)**.
  - Claude Code: the CLI's own permission modes, with `bypassPermissions` as **Allow all (in sandbox)** and `dontAsk` as **Deny all**, plus **Full access (no sandbox)**.
  - **Allow all (in sandbox)** keeps the agent in its sandbox and approves requests without asking. Claude Code runs in `bypassPermissions` inside WebAiTeX's bubblewrap sandbox; it is unavailable without the sandbox or when a Claude Code policy turns `bypassPermissions` off. Codex keeps `on-request` and its workspace-write sandbox, and WebAiTeX approves every request; Codex's requests are mostly sandbox escalations, so an approved command runs outside the sandbox.
  - **Full access (no sandbox)** is the agent's own unrestricted mode: Claude Code's `bypassPermissions` without bubblewrap, Codex's `never` with `danger-full-access`. The agent can then change anything the account can, including WebAiTeX's settings, its service and `~/.claude`, so WebAiTeX asks for confirmation once per conversation. It takes effect from the next turn.
  - Tool and command approvals appear in the chat. A card offers the agent's own answers (Claude Code: Allow, **Remember this rule** when the CLI suggests one, Deny; Codex: Allow, Allow for session, Deny) and **Chat permissions ▾**, the same menu as the shield button.
  - **Changing the mode while the agent works.** The task, its history and open requests stay. Allow all and Deny all apply at once: WebAiTeX answers the open requests and the later ones of the running turn itself, and each automatic answer leaves a line in the chat ("Allowed automatically: Bash · Allow all (in sandbox)"). Questions to you (AskUserQuestion, Codex's questions) are never answered automatically. Claude Code's other modes switch the running process with its `set_permission_mode` request; Full access, leaving it, and Codex's approval policy apply from the next turn, and the menu shows both the mode of this turn and the one selected for the next. A switch that fails is reported in the chat, and the previous mode stays.
- **Network.** Codex: **Allow network access** (on by default) sets the workspace-write sandbox's network access; Plan stays offline, and Full access always has network. Claude Code: **Web tools (WebFetch, WebSearch)** (on by default) disables only these two tools when off, in every mode; shell commands can still reach the network, since Claude Code itself needs it for its API calls. Both apply from the next turn.
- **While an agent works:**
  - **Send** reads **Queue** (with the Notes' count: **Queue (3)**) and queues the next message, which is delivered when the reply ends. Queued messages go out one per turn, in order; the back arrow on one puts it back in the composer, and × removes it (**Reopen** brings it back, as for a closed draft). Send also reads Queue while anything is left in the queue (a failed item, for example), since a message then goes behind it.
  - **Steer** hands a queued message to the running reply.
  - **BTW** (Claude Code) asks a side question, while Claude is replying in a conversation with an id and the draft isn't empty. It sends text only (disabled with "Text only" when the draft holds an image).
  - **Stop** ends the turn.
- **The queue is kept by the server**, one per conversation, the same on every device. It is sent with every browser closed and survives a server restart.
- **Usage limits.** When an agent reports a usage limit (Claude Code's `rate_limit_event`, Codex's `rate_limits`, Antigravity's "Individual quota reached … Resets in 163h53m53s"), the conversation stays busy until the reset, and its queue goes out by itself one minute after it. The time is an absolute instant: the agent's text and the time zones of the server, the browser or the phone never move it; each device shows it in its own local time. Antigravity names only the time left: it is counted once, from the moment the warning arrives in a running reply, never from history or a quotation.
  - **Queued automatically**, at the head of the queue: when the limited turn had already done work, Claude Code's continuation ("Your usage limit has reset. Continue the task you were working on…"), for every agent; when it was refused before doing anything, your message again.
  - While messages wait, a line above the queue reads "1 message sends at 11:51 PM · in 3 h 20 min" (the count includes the continuation and a refused message), with **Force send now** for when the limit is already gone (another account, an upgrade, an early reset), and Send reads **Queue**. The time can't be edited. Clicking it opens this hold's two switches, **Notify me when it starts** and **Notify me when it finishes**.
  - With nothing waiting (the last message taken back), the agent is still limited: the line reads "Usage limit reached · resets at 11:51 PM · in 3 h 20 min" in a muted style, without Force send now or the switches, and Send reads **Send at 11:51 PM** (a message written now is held). After the reset the line goes. Emptying a paused queue unpauses it the same way.
  - A message refused again with a later reset goes back to the head with the new time; after three refusals in a row the queue pauses ("Paused after 3 rejected tries") until Force send now. A forced send does not count.
  - Notices: the event **Usage limit** in Settings → Notifications (Telegram on by default; its help text says when each fires) sends *limit hit* (once per agent and reset, naming where it happened first, with the limit, the start time and the queue's first line; a limit without a reset time also notifies, at most once per agent per hour), *started* (not when the queue was emptied) and *paused*; *finished* goes through the channels of Long task finished. Each names the agent, repository and conversation, with a link that opens it, and shows times as "11:51 PM (in 3 h 20 min)" in the time zone of the browser last used with the server.
  - A limit without a reset time is shown, and nothing is held. WebAiTeX never lets the CLI wait inside a request (`CLAUDE_CODE_RETRY_WATCHDOG` is removed from its environment), so every limit ends the turn.
  - Queued messages use the conversation's settings at the moment they go out. For runs that should finish unattended, choose **Allow all (in sandbox)**: a request that needs approval otherwise waits for you, with the usual notification.
- **Send to Claude / Send to Codex / Send to Gemini** in the file tree's context menu (also for several items picked with ⌘/Ctrl-click or Shift-click, and for folders) puts each path into the prompt as a link (`[name](<path>)`), at the cursor of the agent's last focused prompt or Note, else at the end of the prompt. The agent reads the files itself; nothing is attached.
- **Goals.** The agents' native goal mode (`/goal`): set a completion condition and the agent keeps working until it is met. An indicator shows the goal's state, and the Goal menu sets, edits or clears it (Codex goals can also be paused and resumed).
- **Suggestions.** A suggested next message after each reply; press **Tab** to accept it, also while you read the document or the chat. A draft that holds something stays; the suggestion then opens in a draft tab of its own. It shows formulas, references and file links as a reply does, with their previews, and inserts the complete source. This can be turned off per agent.
- **Just type.** On a computer, what you type while reading a PDF, a preview or the chat goes to the Prompt, input methods included, and the document stays where it is. After a reply the Prompt has the focus again if you had stayed there. Settings → UI → **Automatically focus the Prompt** turns both off.
- **Editing, retrying and branching.** Edit and resend an earlier message, retry a reply with another model or effort (both rewind the conversation natively), branch a conversation from a reply, or recall your last prompt with ↑. The last button below a reply reads it aloud with a voice of the device itself, so the text isn't sent anywhere; it shows where the device has a voice for the reply's language.
- **Images.** Images an agent returns as image content (for example a generated image, or a picture a tool showed it) are previewed inline and can be downloaded. File paths in a reply are links that open the file (a paper's built PDF opens as the paper).
- **File links.** A Note's first line, as the agent gets it, links to the source lines (`[intro.tex:214-218](<sections/intro.tex:214-218>)`); to the PDF page when the lines aren't known, and to both when the source belongs to several papers. In the chat such a link, also one in a reply or typed by you, shows only the file name; hovering shows the full path and lines with a preview, clicking goes there, and copying gives the whole link. An open document keeps its view: the PDF or the preview scrolls to the lines and marks them for a moment, the source goes to the line, Split does both, and the other view shows the same lines when you switch to it. The same holds for theorem, equation and citation numbers and for links to a heading. Where the view has nothing to show (a line of the preamble in the PDF), a message says so and offers **Show in Split**. A document not open yet opens in the view of **Settings → Reader defaults**; a link that names a page of the PDF shows the PDF.
- **Places a reply talks about.** When a reply finishes, the words its links quote are underlined in the current PDF or Markdown preview, each with a small bubble in the margin; click a bubble to read the explanation, and **Ask a follow-up** makes a Note of it. In the chat an explanation shows one line; rest on it, or click …, for all of it. The marks stay, also after a new build, until another reply has such links; the button below a reply shows or hides its marks. Words that aren't found or can't be told apart aren't marked; the button says how many.
- **Interactive pages.** When something is easier to see than to read, an agent can write an HTML page with sliders and buttons to `.webaitex-local/explain/` and link it; the link opens it in a tab, where it runs, with KaTeX at hand. It is shut in: it reaches neither WebAiTeX nor your files nor the network, and its links open places in the project only when you click them. Any other HTML file with scripts has a **Run** button in its preview for the same. To keep a page, ask the agent to copy it into the repository.
- **Links to replies.** The first line of a Note on a reply says whose it is, with the conversation's title when it goes to another conversation (`[GPT’s reply · Proof of the estimate](<codex/…#text=1473-1487>)`). Hovering shows the passage with the text around it; clicking opens that conversation, also another agent's, and highlights the passage. On a phone Back returns to where you were. A reply that no longer exists is grey.
- **Formulas and references** in a message show as the paper has them: its macros, equation numbers and citations, as links with a preview. Each Note uses the paper its first line names; anything else uses the paper you are reading, then the other open ones and the rest of the repository.

### Reviewing changes

- In **Direct** mode, agent edits are applied immediately. **Changes** compares the typeset paper before and after.
- In **Review** mode, every change waits for you. The changes view shows typeset Before and After excerpts, which you accept or reject one by one.
- **Settings → LaTeX → Building and review** has the default for documents as they open: **Build mode** and **Review mode**, for every repository or, with **Set for repository**, for one. An open document keeps its own: **Review each change** in the bar of the Changes panel, beside **PDF first / Source first**, and **Automatic build** in the Build button's menu (on a phone both are in the “…” menu) switch it on every device, until the document is closed everywhere.
- **Discard review rounds…** in a paper's “…” menu deletes the repository's saved review rounds (the before/after comparisons, with the changes still waiting for review). It first says how many rounds and pending changes it would remove; with none, it is disabled.

### Workspace and tools

- **Search** across the repository, with regular expressions.
- **Back and Forward** go through the files and repositories shown, one step each: the browser's buttons, the mouse's side buttons, `⌘[` and `⌘]` on a Mac, `Alt+←` and `Alt+→` on Windows and Linux (in the terminal those stay the shell's). A file comes back where it was read, with its tab opened again if it was closed, a file several papers include in the paper it was shown in. Moving between the PDF and the source of a paper is no step. On a phone Back first closes what lies over the document. In the source editor these keys no longer indent or move the cursor: Tab and Shift+Tab indent.
- **The address in the desktop app.** The title bar names the server, the repository and the open file. A click on the last two, or ⌘L (Ctrl+L on Windows and Linux, except in the terminal), opens the complete address as in a browser: copy it, copy it as a WebAiTeX link that opens in the app, or paste another one and press Enter. An address of another server opens in a window of that server, or the app asks whether to add it.
- **Switching repositories** reloads nothing. Unsaved edits are saved first (if that fails, WebAiTeX asks), images still uploading finish in the repository they were added in, agents and builds go on, and each repository keeps its terminal, with what runs in it, until the page is closed. The last repository chosen is the one shown, however slow the answers are; one that can't be opened leaves the open one as it is.
- **Server updates**: an open page (also a desktop app's window) notices that the server was updated when it reconnects. A visible page shows "WebAiTeX was updated to X · Reload" (Reload saves first); a hidden page reloads by itself when no editor has unsaved edits.
- **Deleting goes to a trash.** Delete in the file tree or the repository browser asks nothing; the toast that follows has **Undo**. Several picked rows in the file tree (⌘/Ctrl+click, Shift+click) go together: **Delete {n} items** in their menu, or the Delete key (⌘⌫ on the Mac) in the tree, with one toast and one Undo. **Recently Deleted** (the trash button above the file tree, and in the repository browser) lists what was deleted: who deleted it (you, or an agent and its conversation), when, its size and the days left, with a filter over the name and folder. Items have checkboxes and a select-all for **Restore** and **Delete Permanently** (one or several; a name taken again asks Replace, Keep Both or Cancel, with Apply to all), and **Empty Trash** empties it.
  - A repository's deletions go to its own `.webaitex-local/trash/`. Everything else (whole repositories, folders outside a repository, a folder workspace's files) goes to `trash/` in the server's configuration directory. Each item is a folder with `meta.json` and the content under its own name.
  - Items are removed 30 days after their deletion, and each trash is kept under 1 GB (oldest first). The server cleans up at start, daily for the recent repositories, and when a repository is opened. An entry larger than 1 GB can only be deleted permanently (WebAiTeX asks).
  - Files an agent deletes go to the trash too, from the snapshots WebAiTeX already takes of a task (nothing extra is read or scanned): Markdown files in any task, and text files up to 2 MB of the paper a turn targets. Not covered: other files deleted in a turn without a paper, binaries, files over 2 MB, files created and deleted in the same task, and anything outside the repository (Git still has what was committed). A terminal command's deletions don't go to the trash. Rejecting an agent's deletion in the review removes its trash item, and restoring it from the trash rejects it in the review.
- **A file deleted under an open tab** (by an agent, Git, another program) keeps its content readable: the tab title is struck through, and a bar says **This file was deleted**, with **Close** and **Restore**, which uses the first that applies: the tab's unsaved edits, the deletion's trash item, the text the tab holds, or the version at Git's `HEAD` (**Restore from Git**, also for PDFs and images); with none of these, only Close. Saving never writes a deleted file back by itself. The check runs about a second after the change, so editors that save by deleting and recreating aren't flagged. When the file comes back (Undo, `git checkout`, an agent), the bar goes and the tab reloads.
- **Panel icons**: the icons on the left (Files, Search, Codex, Claude Code, Terminal, Git) can be reordered and hidden by dragging, or in Settings. Each repository (and folder workspace) keeps its own layout in its `.webaitex-local/settings.json`, edited by dragging in the icon row or in **Settings → This repository** (the icon row's right-click **Panel icon layout** opens it), and everything that follows the layout uses it: the leftmost agent is that repository's main agent, and the agent lists for Notes, Send and the Files panel follow it. A repository opened for the first time copies the layout in **Settings → Defaults for new repositories**, which edits only that default; **Restore defaults** in Settings → This repository goes back to it.
- **Git**: stage, unstage, discard, commit, view history and restore, and create or switch branches.
- **Terminal**: an interactive shell in the repository. Buttons that sign in to, install or update a CLI only type the command at its prompt; it runs when you press Enter. Phones have no Terminal.
- **Agent CLI updates** are in **Settings → Agents → CLI version**: the installed, running and latest versions. **Update in Terminal** types the command that matches how the CLI was installed (npm, Homebrew, pnpm, Bun or its own updater) at the Terminal's prompt; it runs when you press Enter. **Copy** takes the command to another terminal instead; a line under it names the account to run it as. The commands reach the very program WebAiTeX uses: where your shell finds another one first, they name its path. A command that needs `sudo` cannot run in the built-in Terminal on Linux and WSL 2 (the service runs with `NoNewPrivileges`), so there only **Copy** is offered. On a computer, WebAiTeX never runs an update itself. After an update, there or in another terminal, **Reload** switches to the installed version; a conversation that is working switches once it is idle. On a phone, one tap on **Update to {version}** makes the server run the same command in the background and then reload the CLI; it goes on when you leave the page or lock the phone, and a failed update gives its reason and output. Where the command needs `sudo`, or the way of installation isn't recognized, the phone shows the command to run on the server instead.
- **Share links** (authenticated mode): give someone read-only access to a file without an account. Links have a lifetime and can be revoked.
- **Print…** (⌘P on macOS, Ctrl+P elsewhere; fixed, not configurable) in a tab's File menu, the desktop app's File menu and the phone's file menu. The page takes the key, so the browser never prints the workbench.
  - **PDF**: the PDF the tab shows opens on its own (a new browser tab with the browser's PDF viewer; in the desktop app the system's PDF app), to print with all the usual options. During a build, the last built PDF opens.
  - **Markdown**: the rendered document, with math, images, diagrams and code, dark on white, titled with the file name.
  - **HTML**: the page as authored, from the preview frame (or alone in a new tab, if the frame can't print).
  - DjVu, source files, images and diffs can't be printed (DjVu: download the file to print it).
- **Project entries**: a small `.webaitex` file opens its repository, and optionally one of its documents, from the repository browser's **Open** button or with a double-click on a desktop that has a WebAiTeX app ([details](#project-entries)).
- **Phones.**
  - A device whose screen is at most 500 px on its shorter side gets the phone layout, in portrait and landscape alike; a narrow window on a computer keeps the desktop layout. **Settings → UI → Screen layout** chooses **Phone mode (touch)** or **Desktop mode (mouse and keyboard)** for one browser.
  - One document fills the screen, under a single row with its title and tools. Opening another one replaces it; the tabs on your computer stay as they are.
  - A link in the chat to a document (a line, a theorem, a citation, another file) brings the document to its place behind the chat, which then slides away to it. Over a slow connection the chat closes after a second and the document says that it is loading. Back opens the chat again at the message, with the document behind it where it was before; the next Back closes the chat.
  - The files of a repository are sorted as on the computer: newest first, folders before files, each file with the time it was modified. The sort button offers name or time, in either direction; the list for choosing a repository has its own, by name at first. Both choices are remembered on this device.
  - Draw a rectangle with a finger to ask about it. Once the Note is sent, its conversation opens; Back (Android) or a swipe from the left edge (iPhone) returns to the same place in the document.
  - When an agent needs permission, **Waiting for approval** shows over the document; a tap opens the conversation at the request. There the command or file comes first, with the details and further choices to expand, and it can be answered while the messages still load.
  - After you sign in by hand on a phone, WebAiTeX offers once to be added to the Home Screen, with your browser's steps (Safari and Chrome on iPhone; Chrome, Firefox and Samsung Internet on Android) or its own **Install**. Opened from there it runs like an app, with the whole screen to itself. It needs HTTPS.
  - Turning the phone keeps the middle of the page in the middle, and the keyboard never pushes the layout off screen.
  - A two-finger pinch zooms a PDF, down to the whole page, a Markdown or HTML page, down to the screen's width, or an image, and nothing else. The **…** menu has Find (PDFs, compiled LaTeX, DjVu with a text layer, Markdown and HTML), zoom, trimming and rotation; in landscape Find and zoom are in the row.
  - The button on the left holds the files, the chat and the history.
- **Unreliable networks**: a request that gets no response or a gateway error (502, 503, 504) is retried twice by itself. The first retry is silent unless it hangs for 3 seconds, and a 2-second countdown precedes the second. Each write carries an idempotency key, so a request that did reach the server never runs twice (a message is never sent twice). Every such failure is written to the service log (`scripts/service.sh logs`) with its request, status, attempt, duration and outcome, to show where failures come from.
- **Notifications**: workbench popups, optional Telegram and e-mail (SMTP) messages for sign-in codes, sign-ins (a browser coming back counts only after more than 12 hours away or from another IP address; a reload never does), an agent waiting for your input, long tasks that have finished, and usage limits, and native system notifications in the [desktop app](#the-desktop-app).
- **Shortcuts**: every keyboard shortcut and Note gesture can be rebound under **Settings → Shortcuts and gestures**. The keyboard shortcuts come in two sets kept on the server, one for macOS (also iPadOS and iOS browsers) and one for Windows and Linux: a change, a single Restore default and **Restore All** apply only to the set of the computer you are on. Mouse gestures are shared.

### Appearance

Light or dark comes in two layers. **Settings → UI → Appearance** on the server is **Follow browser** by default, or Light or Dark for every device. Following the browser, WebAiTeX is light or dark as the browser says (`prefers-color-scheme`) and follows a switch at once: Chrome sets it under **Settings → Appearance → Mode**, Firefox under **Website appearance**; Safari and phone browsers follow the system. The desktop app has **View → Appearance** (Follow system, Light, Dark), saved on that computer for all its windows; when the server fixes the appearance, that menu says so, with **Open Settings…**. The server's `theme` is the UI style, and each style has both. PDF and DjVu pages keep their own colors.

### Language

The interface is in English, 简体中文, 繁體中文, 日本語, Français, Deutsch or Русский, chosen in two layers like the appearance. **Settings → UI → Language** on the server is **Follow browser** by default (the first of the browser's languages that WebAiTeX has, else English), or one language for every device, the sign-in and share pages included. Settings shows the language the device itself is using. The desktop app chooses its own under **View → Language** (Follow system, or one language), which counts as its browser language; when the server fixes the language, that menu says so, with **Open Settings…**. Guests on a share page follow the server's choice, else their browser's languages.

The [mouse, trackpad and keyboard guide](docs/tutorial/en.md) describes every gesture and shortcut. It is also available in [简体中文](docs/tutorial/zh.md), [繁體中文](docs/tutorial/zh-Hant.md), [日本語](docs/tutorial/ja.md), [Français](docs/tutorial/fr.md), [Deutsch](docs/tutorial/de.md) and [Русский](docs/tutorial/ru.md).

## Requirements

The WebAiTeX server runs on Linux, macOS and, on Windows, inside a WSL 2 distribution; native Windows and WSL 1 cannot run it. You use it in the [desktop app](#the-desktop-app) or in a web browser (on Windows, a Windows browser at `http://127.0.0.1:9328`).

- An ordinary (non-root) user account.
- Node.js 20 or newer (the `engines` field of `package.json`; the current LTS release is recommended), npm, Git and Python 3.9 or newer (for the built-in terminal). On Apple Silicon, use a native arm64 Node.js.
- TeX Live, MacTeX or TinyTeX with `latexmk` and `synctex`. The installer does not require them: if they are not on `PATH`, it finishes with a note, and you can set the TeX bin directory later in **Settings → LaTeX → LaTeX environment**.
- Optional:
  - The agents: [Codex CLI](https://github.com/openai/codex), [Claude Code](https://docs.anthropic.com/en/docs/claude-code) and/or the [Antigravity CLI](https://antigravity.google/) (`agy`).
  - `bubblewrap` (`bwrap`, Linux and WSL), which confines Claude Code's writes to the repository.

The server and the web app are installed from source: there are no prebuilt packages or installers for them, you build them on your own machine, which takes a minute. The desktop app is downloaded from this repository's [GitHub Releases](https://github.com/kirbyr2/webaitex/releases) and nowhere else. The core project has no Electron dependency.

## Installation

<!-- install-table: written by scripts/releasenotes.mjs docs -->
Only the **server** is required: it builds your papers and runs the agents and the terminal. The **desktop app** is optional: any browser, on a computer or a phone, can be used instead, with nothing to install.

**The server's computer needs Node.js, Git, Python 3 and TeX first; a coding agent with the prompt below installs them for you.**

| Server | Used from | Install, and what it needs |
| --- | --- | --- |
| **On this computer** | the desktop app on this computer, which starts and stops it, or a browser on this computer | [macOS](docs/install/en.md#this-computer-macos) <sub>Node.js, Git, MacTeX</sub><br>[Windows (in WSL 2)](docs/install/en.md#this-computer-windows) <sub>WSL 2, then Node.js, Git, Python 3, TeX Live in it</sub><br>[Linux](docs/install/en.md#this-computer-linux) <sub>Node.js, Git, Python 3, TeX Live</sub> |
| **On a VPS** | any browser (computer or phone) and/or the desktop app on your own computers; the VPS runs it as an always-on HTTPS service, with no app installed there | [Linux VPS](docs/install/en.md#vps-by-hand) <sub>Node.js, Git, Python 3, TeX Live</sub> |

A coding agent can install the server instead: the prompt is at the top of [2. A server on this computer](docs/install/en.md#this-computer) and [3. A server on a VPS](docs/install/en.md#vps).

| **Desktop app (optional)** | macOS | Windows | Linux |
| --- | --- | --- | --- |
| | [Apple Silicon](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-mac-arm64.zip) · [Intel](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-mac-x64.zip) | [x64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-win-x64-setup.exe) · [arm64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-win-arm64-setup.exe) | [x86_64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-linux-x86_64.tar.gz) · [aarch64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-linux-aarch64.tar.gz) |

Which one: on a Mac, **Apple menu → About This Mac** shows the chip (*Apple M…* is Apple Silicon); on Windows, **Settings → System → About → System type** says *x64-based processor* or *ARM-based processor*; on Linux, `uname -m` prints `x86_64` or `aarch64`.
<!-- /install-table -->

**Start with the install guide: [docs/install/en.md](docs/install/en.md)** (also in [简体中文](docs/install/zh.md), [繁體中文](docs/install/zh-Hant.md), [日本語](docs/install/ja.md), [Français](docs/install/fr.md), [Deutsch](docs/install/de.md) and [Русский](docs/install/ru.md)). It covers the app, a server on your computer, a server on a VPS and updating, each with a coding agent first and by hand after.

### With a coding agent

[INSTALL_AGENT.md](INSTALL_AGENT.md) is written for coding agents such as Claude Code or Codex. The app's **Set Up a Server** gives you the prompt to paste, for a server on this computer or on a VPS; the agent installs what is missing (Node.js, TeX, the AI CLIs, WSL 2 on Windows) with your consent, configures an optional proxy, verifies the result, and ends by telling you exactly what to enter in the app. You sign in to the AI CLIs yourself. The same guide covers switching the authentication mode and updates, which keep the current mode and settings.

### By hand

Install as the user who will run WebAiTeX. Nothing is installed system-wide, and the scripts never use `sudo`. On Windows, run these commands inside WSL 2.

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex
cd ~/.local/share/webaitex
scripts/install.sh --check              # what is installed and what is missing; changes nothing
scripts/install.sh                      # a server the desktop app runs (Add Server → This computer)
scripts/install.sh --service            # or: a background service in authenticated mode, for a VPS or a browser
```

A service always runs in authenticated mode (see [Operating modes](#operating-modes)); the installer ends by printing its address, by default <http://127.0.0.1:9328>. It can run alongside the server the desktop app starts, on another port.

The installer:

1. Detects the platform and architecture, and checks Node.js, npm, Git and Python. It also warns about an Intel Node.js under Rosetta on Apple Silicon, or a Windows `node` inside WSL.
2. Runs `npm ci` and `npm run build`.
3. Links the `webaitex` command into `~/.local/bin`. Set `WEBAITEX_BIN_DIR` to choose another directory.
4. With `--service`, installs, enables and (re)starts the background service through `scripts/service.sh`, and waits until it answers:
   - **Linux and WSL 2:** the systemd **user** unit `~/.config/systemd/user/webaitex.service`, with `NoNewPrivileges=yes`. It also enables lingering, so the service runs without a login session and starts at boot. Use `--no-linger` to skip that.
   - **macOS:** the LaunchAgent `~/Library/LaunchAgents/io.github.kirbyr2.webaitex.plist`. It starts at login, restarts after a crash, and logs to `~/Library/Logs/WebAiTeX/webaitex.log`.

`--port N` sets another port. Reinstalling without `--port` keeps the port of the existing service. `--local` and `--auth` are not options: a service always runs in authenticated mode.

The service copies your shell's `PATH`, so it finds `latexmk`, `claude` and `codex` the same way your shell does. On macOS it also adds `/Library/TeX/texbin` (MacTeX), and under WSL it leaves out the Windows directories (`/mnt/c/...`). Run the installer again after installing a new CLI somewhere else. For TeX alone, setting the TeX bin directory in **Settings → LaTeX → LaTeX environment** is enough.

On Windows, WSL starts the service when the distribution starts. [INSTALL_AGENT.md](INSTALL_AGENT.md#starting-with-windows-wsl-2) shows how to start it automatically when you sign in to Windows.

### The desktop app

One app, **WebAiTeX**, for every server: macOS (Apple Silicon and Intel), Windows (x64 and arm64) and Linux (x86_64 and aarch64), downloaded from [the latest GitHub Release](https://github.com/kirbyr2/webaitex/releases/latest) as described in the [install guide](docs/install/en.md#app). Each release that changes `electron/` carries six files, built by GitHub Actions (`.github/workflows/desktop.yml`). Every release's notes open with the install table, whose links download the files of the desktop version that release requires (`scripts/releasenotes.mjs`), and a release that builds the app adds a **Desktop app** section on what to do with each file. Nothing is typed to install the app: download the file with the browser and:

| File | What to do with it |
| --- | --- |
| `WebAiTeX-<version>-mac-arm64.zip`, `WebAiTeX-<version>-mac-x64.zip` | Unzip it, move `WebAiTeX.app` to Applications (or `~/Applications`) and open it |
| `WebAiTeX-<version>-win-x64-setup.exe`, `WebAiTeX-<version>-win-arm64-setup.exe` | Run the installer: `%LOCALAPPDATA%\Programs\WebAiTeX` by default, changeable during installation (per user, no admin rights; a desktop shortcut if chosen) |
| `WebAiTeX-<version>-linux-x86_64.tar.gz`, `WebAiTeX-<version>-linux-aarch64.tar.gz` | Unpack the folder anywhere (for example `~/.local/share/webaitex-desktop/app`) and start `webaitex-desktop` in it; at each start the app writes its own launcher in the applications menu, which also opens `webaitex://` links and `.webaitex` entries |

Which one: on Windows, Settings → System → About → System type says *x64-based processor* or *ARM-based processor*; on Linux, `uname -m` prints `x86_64` or `aarch64`, as in the file name; on a Mac, Apple menu → About This Mac shows the chip. The app's **Download** button picks by the machine, not by the running app, so an x64 app running on arm64 hardware (Rosetta, or emulation on Windows on Arm) gets the arm64 build next time. The arm64 files are built on GitHub's arm64 runners, and every file's architecture is checked when it is built.

None is signed by a developer ID: if macOS refuses to open the app, choose **Open Anyway** in System Settings → Privacy & Security; in Windows SmartScreen, choose *More info → Run anyway*. The app keeps its settings in `~/.config/webaitex-desktop` (`%APPDATA%\webaitex-desktop` on Windows).

**Servers.** The app keeps a list of servers. Each has a **kind**, chosen when it's added, which must match the mode the server reports (`mode` in `GET /api/auth`). The address never decides it: `127.0.0.1`, `localhost` and a hosts-file name for them are all the same, and an SSH tunnel to a VPS is `127.0.0.1` too. **+ Add Server** has one entry per kind, each with its own form; editing a server shows its kind's form, and changing the kind means removing the server and adding it again from the other entry. An empty port is the protocol's default (443 or 80):

- **This computer** (🖥): a backend in local mode that this app runs on this computer (or in WSL on it). The form has the address (`http://127.0.0.1:9328`) and *Run this server with the app* (on by default) with its checkout, and the **Root** with **Choose…**: the folder with your papers and notes, where the repository browser starts. It is the same value as Root in web Settings; without a choice it is the home folder. On a Mac, WebAiTeX needs access to that folder only, never Full Disk Access; saving the form reads it once, so macOS asks then, if it asks. One folder: its projects are this computer's files, so **File → Open Repository or Folder…** uses Finder or Explorer. The title bar and the server list show the backend's state (running, starting, stopped).
- **Another server** (🌐): a server in authenticated mode: a VPS, a computer on the LAN, a server through an SSH tunnel or WireGuard, or a service on this computer. The form has the address and, optionally, **this computer's root**, a folder here with the same tree as the server root (synced with Syncthing, say), used only for links: opening WebAiTeX links and project entries (`.webaitex`) found here, and Copy Link. WebAiTeX doesn't sync files. Sign-in is required, and its projects are opened on the server, in the repository browser, as in a browser. The title bar and the server list show the connection and its latency.

**Check first, then save.** Adding a server or saving its changes first starts the backend (This computer, run with the app; skipped when it's running), then asks the address for its mode; the server is saved only when the mode matches the kind. Otherwise nothing is saved, the form keeps what was entered, and the app says why: an authenticated-mode backend added as This computer is to be added as Another server, and a local-mode backend can only be used by this app as This computer. Every connection checks again: on a mismatch the window doesn't open the page and offers **Edit…** and **Remove…**.

Both show the **server root** read-only (the server's Settings → Root, read after signing in), with **Change on the Server…**. An empty port field means the default port, and addresses are shown without it. The Servers window opens on the list, even with no server; each row has **Connect** and a **⋯** menu (Edit…, Set as Default or No Default, Clear Cookies…, Remove…), a click on the address edits it, a double-click connects, and rows reorder by drag. **Set Up a Server…** under the list opens the setup guide, with a prompt for a coding agent (**Copy Prompt**) for this computer and for a VPS; × or Esc closes it. Each server has its own sign-in, cookies and storage (a separate session partition) and its own *Ignore This Version*. One server can be the **default**: opening the app and **File → New Window** connect to it; without one, they show the list. When only one server is left, it is the default. **File → Servers ▸** switches the focused window to another server, **File → New Window on Server ▸** opens one there, and **Manage Servers…** opens the list. The title bar shows each window's server. In macOS full screen the page shows no title bar and the workspace takes its room; the native menu bar at the top edge stands in for it (**File → Servers ▸**, **View → Reload**).

**Run this server with the app.** For a server on this computer, the app can start the server itself: when a window connects to it, the app checks the checkout (`~/.local/share/webaitex` by default; inside the default WSL distribution on Windows), reads your login shell's `PATH` and proxy variables (`$SHELL -l -i`, at most 10 seconds), checks Node.js against the checkout's `engines`, and starts `webaitex serve --local`. It stops the server 30 seconds after its last window closes, and when the app quits. If a local-mode server already answers at that address (started some other way), the app uses it and never stops it; a service, which runs in authenticated mode, is Another server instead. Anything missing is shown in the window with the command that fixes it and a link to the guide; **Help → Show Server Log** opens the log.

**Signing in.** You sign in on each server's own page, as in a browser, and certificates are checked normally. On an HTTPS server with passkeys, the passkey button is **Use a passkey in your browser** (the system browser confirms the passkey and the app receives the session); the in-page **Sign in with a passkey** isn't shown there, since Electron can't reach the system's passkeys (iCloud Keychain, Google Password Manager).

**Versions.** The server and the desktop app have separate versions. The server's is `version` in the root `package.json`, bumped at every release; the desktop app's is `version` in `electron/package.json`. The desktop version changes only in a release that changes something under `electron/` (tests under `electron/test/` do not count), and then it is set to that release's server version. So desktop versions skip numbers, and a desktop version names the release whose `electron/` code it is. **Each server requires exactly one desktop app version**: `electron/package.json`'s version in the server's own release, which the server reports as `desktopVersion` before sign-in (`GET /api/auth`) and `webaitex status` prints as *Required desktop app version*. The installed app must equal it exactly; nothing else is compared. Each server is checked on its own: with servers on different releases, only the windows on a mismatched server show the notice, and it names that server. About and the notice are one window: the versions (the app's, the focused window's server's, the required one, whether they match), the server's configuration directory, the latest version on GitHub, then either **OK** or, on a mismatch, what to update. Only updates are offered, never an older app. When the app is older than the server requires, **Download** (the default) opens that version's file for this computer in the browser, with a few words of what to do with it, next to **Open Release Page**, **Later** and **Ignore This Version** (per server); no commands are shown for the app. For a server the app runs, the notice also gives the server's own update command (`cd <checkout> && git pull --ff-only && scripts/install.sh`, in WSL from PowerShell on Windows) with **Copy Update Commands** (then restart the backend; on a Mac the confirmation offers **Open Terminal**), and **Update Guide…** opens the setup guide's This computer tab, titled *Update the Server*, with the line to copy for a coding agent. For another server that requires an older app, the server is the old one: the notice says it needs updating, and **Update Guide…** opens the guide's VPS tab. The notice opens by itself at launch, when the app comes back from the background and a window opens, and when a server's version or requirement changes. A browser loads the server's own web interface and needs no check.

**Menu bar.** The native menu bar runs the same actions as the page's keys, with the keys shown next to them (the shortcuts configured in **Settings → Shortcuts and gestures**; the menu only shows them, the page handles each key once). **File**: New Window, New Window on Server ▸, Open Repository or Folder…, Open Project Entry…, Open Recent, **Open Link…**, New Git Repository…, Create Project Entry…, Save, **Print…**, Settings (Windows, Linux; on macOS in the app menu), Servers ▸, **Root…**, the file manager integration, **Keep Running When the Window Is Closed** (macOS), **Open Projects in a New Window** and **Show System Notifications**. **Edit**: the usual items and Find. **View**: Back and Forward (never past the first place shown in the window), Show Source, Show Preview, Show Split View, Jump Between Source and Preview, Swap with the Return Position, **Appearance** (System, Light, Dark), **Language** (System Default and the six languages), reload and zoom. **Window**: Pin or Auto-Hide the Sidebar, Document Full Screen, Focus Mode, Previous Tab and Next Tab, the previous and next prompt tab, a new prompt tab, Reopen Closed Prompt Tab, and the previous and next conversation tab. **Help**: the guide, Report an Issue, Show Server Log. An item is disabled when it does not apply to the focused window.

**Multiple windows.** **File → New Window** (Command-N on macOS, Ctrl-Shift-N elsewhere; also in the Dock menu and the Windows taskbar's jump list) opens another window on the default server. A project opened from the system, Open Recent or a link goes to a window on the right server that already shows its repository, otherwise to the last used window there; with **Open Projects in a New Window** it gets a new window instead. Clicking the app icon brings back the last used window and never opens another one. Windows are not restored at the next start.

**Language and appearance.** **View → Language** and **View → Appearance** apply to every window at once and are kept in the app's settings on this computer, never on a server. Pages in the app take their language from the app; web Settings → Language, the sign-in page and share pages change the app's language there. The app keeps WebAiTeX's own context menus and keyboard shortcuts and uses the WebAiTeX logo. Its pages run sandboxed, with context isolation and without Node.js.

**Native notifications.** The app shows the workbench notifications (an agent waiting for input or approval, long tasks that finished or are still running) as system notifications only while no WebAiTeX window is in focus. While one is in focus, that window shows the usual workbench popup instead, never both. **Show System Notifications** in the File menu turns them off for this computer. They use the event selection, pauses and sound setting under **Settings → Notifications**. Clicking a notification opens the window that shows its repository, else the window that showed it, and opens the agent conversation it is about. There is no push service: notifications arrive only while the app runs and is connected. On Windows, notifications need the Start menu shortcut with the app ID `io.github.kirbyr2.webaitex`; the installer creates it, and the app recreates it at launch when it is missing or wrong.

**Closing and quitting.** On **Windows and Linux** the app behaves like Chrome: closing the last window quits it (there is no tray icon), and running the app again while it runs (the Start menu, a desktop shortcut, **WebAiTeX** in the taskbar button's menu, the command line) opens a new window in front. Once it has quit, no system notifications arrive. On **macOS**, closing the windows leaves the app in the Dock; with **Keep Running When the Window Is Closed** (on by default; in the File menu, or the menu bar icon's menu) it keeps running in the background with a menu bar icon and its notifications keep arriving; **Quit** (⌘Q, or in that icon's menu) stops it. Browser, Telegram and e-mail notifications are unchanged. Shutting down, restarting or logging out never waits for the app on any system: it quits at once without asking, and a server it started ends with it; conversations, queues and drafts are there at the next start.

**Opening projects.** A window without an open project shows the server's repository browser, as in a browser, for This computer too. On This computer the **File** menu also opens folders with the system's dialogs (Finder's on macOS, File Explorer's on Windows, the desktop's file chooser on Linux): **Open Repository or Folder…**, **Open Project Entry…**, **New Git Repository…** (the usual form with the repository's type, `.gitignore` and `.latexmkrc`; existing files are kept) and **Create Project Entry…**. **File → Open Recent** lists what was opened last on each server, the filter files before the repositories. A folder or entry from this computer (a dialog, a drop on a window or the Dock icon, the command line, a file manager) is resolved by a server: the app sends the native path, the path relative to that server's [local root](#server-root-and-local-root) and, for an entry, its contents, and the server answers with its own path (POST `/api/desktop/resolve`): the native path if it lies inside the server root (on Windows, `C:\…` and `\\wsl.localhost\<distro>\…` paths are translated when the server runs in that WSL distribution), else the relative path under the server root, else an error. The focused window's server is asked first, then the other windows' servers by last use, then the default server; if none sees it, one message names the folder and each server's roots. Inside a repository, the file tree and everything else work as before.

**Opening from the system.** The app opens a folder or a `.webaitex` entry that you drop on its window, or on its icon where the system supports it, that you pass on the command line, or that a file manager hands over. If the app is already running, that instance comes to the front; the open waits until the page is loaded and, if needed, signed in. **File → Show “Open in WebAiTeX” in …** adds, on request, explicit actions to the file manager and removes them again: **Open in WebAiTeX** and **Copy WebAiTeX Link** (see [Links](#links)) as Finder Quick Actions on macOS (`~/Library/Services`), context-menu commands and an *Open with* handler for `.webaitex` files on Windows (in `HKCU\Software\Classes`), and Nautilus scripts, a Dolphin service menu and Nemo actions on Linux, with a MIME type for `.webaitex` files. The same switch registers the `webaitex://` link handler. How folders open by default is not changed; `.webaitex` files and `webaitex://` links get the app as their default only where no other program is.

Platform notes, honestly stated: notification delivery, permissions, click handling, the native dialogs, drops, the file-manager actions and `open-file` events were tested with automated tests that stand in for Electron, not on real macOS, Windows or Linux desktops. Whether a given Linux file manager or desktop offers the actions depends on that desktop.

For development, `npm run start` in `electron/` runs the app from source and `npm run package` builds it for this computer into `electron/out/` (`npm ci` there first; Node.js 22.12 or newer).

### Managing the service

```sh
scripts/service.sh status               # service manager state, version, mode and address
scripts/service.sh restart | stop | start
scripts/service.sh logs [-f]            # journalctl (Linux, WSL) or the log file (macOS)
scripts/service.sh install [--port N]   # rewrite the service definition and restart it
scripts/service.sh uninstall
```

You can also run the server in the foreground, for example to try it:

```sh
webaitex serve                          # authenticated mode, 127.0.0.1:9328
webaitex serve --local --port 9400      # local mode on another port
```

WebAiTeX refuses to run as root. On Linux, it also re-executes itself with `no_new_privs` (via `setpriv`), so neither the server nor the agents it starts can gain privileges through `sudo` or setuid programs.

### Proxy

To let the AI CLIs, Git and the terminal reach the internet through a proxy, put the variables in `~/.config/webaitex/environment` and restart the service:

```sh
HTTPS_PROXY=http://proxy.example:3128
HTTP_PROXY=http://proxy.example:3128
```

The server loads this file at startup and adds `localhost,127.0.0.1,::1` to `NO_PROXY`. Variables that are already set in the service's environment take precedence. The file works the same with systemd and launchd, and it is kept across updates.

### Upgrading

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh --service
```

WebAiTeX doesn't migrate data from older versions. If something left by an older version misbehaves, reinstall and delete the `.webaitex-local/` folder in each repository (or use **Reset WebAiTeX state…** in the repository overview or on the repository's entry in Recent). `.webaitex` project entries are your own files and stay.

**Settings → About** (in the desktop app, the menu bar's About) shows the latest version on GitHub: "A new version X is available" with links to its release notes and to this section, or "Up to date". The server checks the project's latest GitHub Release every 6 hours, with no user information in the request; if the check fails, nothing is shown.

Leave out `--service` for a server the desktop app runs. The installer keeps the service's mode and port. `webaitex status` shows the version that is running. The desktop app needs a new copy only when a server requires another version: it says so for that server, with **Download** (see *Versions* under [The desktop app](#the-desktop-app)); each release's notes also have an **Update the server** section with both commands, and the desktop app's download links when the release builds it; its servers, sign-ins and local roots are kept, and so is a file-manager integration you added. See [docs/install/en.md](docs/install/en.md#update) and [INSTALL_AGENT.md](INSTALL_AGENT.md#9-update).

### Uninstalling

```sh
scripts/service.sh uninstall
rm ~/.local/bin/webaitex
rm -rf ~/.local/share/webaitex      # the program
rm -rf ~/.config/webaitex           # settings and sign-in sessions
```

Each repository keeps its WebAiTeX state in `.webaitex-local/`; delete those folders as well if you want. `.webaitex` project entries are ordinary files of your repositories and stay. Before removing the desktop app, turn off **File → Show “Open in WebAiTeX” in …** if you turned it on ([INSTALL_AGENT.md](INSTALL_AGENT.md#10-uninstall) lists the files and registry keys).

### Command-line reference

```
webaitex [serve] [--host HOST] [--port PORT] [--local]
                                               Start the server (default 127.0.0.1:9328);
                                               --local (or WEBAITEX_MODE=local): local mode
webaitex status                                Show whether the server runs, its mode and where it listens
webaitex login <request-code>                  Inspect and approve a browser sign-in
webaitex sessions                              List signed-in browser sessions
webaitex revoke <session-id>... | --all        Revoke sessions (takes effect immediately)
webaitex passkeys                              List registered passkeys and the passkey domain
webaitex passkeys revoke <passkey-id>... | --all
                                               Remove passkeys and end the sessions signed in with them
webaitex config                                Show the configuration file location and its contents
webaitex config get|set|unset <key> [<value>]  Read or change one setting, checked like web Settings
webaitex --version
```

## Operating modes

The same code runs in two modes. The mode is chosen when the server starts: `webaitex serve --local` or `WEBAITEX_MODE=local` for local mode, which the desktop app uses for a server it runs; a service always runs in authenticated mode. It cannot be changed from the browser. In the desktop app, **This computer** must be a local-mode server and **Another server** an authenticated-mode one; the app checks the mode before saving a server and on every connection.

| | Authenticated mode (default) | Local mode (`--local`) |
| --- | --- | --- |
| For | Services, VPSs, shared machines, any remote access, browsers and the desktop app alike (Another server) | A server the desktop app runs on this computer (This computer) |
| Sign-in | Browser sign-in approved from a terminal ([below](#signing-in)) | None |
| Reachable from | Wherever you expose it (SSH tunnel, HTTPS reverse proxy) | This computer only |
| Share links | Yes | No (nobody else could open them); direct and WebAiTeX links work |

In local mode, WebAiTeX:

- Listens on a loopback address only. It refuses to start with `--host` set to another address, and a non-loopback `host` saved for authenticated mode is replaced by `127.0.0.1`.
- Accepts connections only from loopback addresses, and only with a `Host` header that names this computer: `localhost` (and `*.localhost`), `127.0.0.0/8`, `[::1]`, or an internal name (`.internal`, `.local`, `.home.arpa`, `.test`) that this computer's hosts file maps to loopback. This protects against DNS rebinding.
- Gives workbench data (API calls, repository files, WebSockets) only to a page opened at such an address: the workbench and the desktop app report the address they use (`X-WebAiTeX-Page`; WebSockets: the browser's `Origin`). A proxy or tunnel that rewrites the `Host` to `127.0.0.1` gets a refusal page that says why, with no way through. The address is reported by the client, so this explains a misconfiguration; listening on loopback only is what keeps other computers out.
- Prints a prominent warning when it starts where it looks like a server: in an SSH session, on Linux without a desktop (not WSL), or with a TLS certificate configured.
- Refuses any request that carries reverse-proxy headers (`X-Forwarded-For`, `Forwarded`, …), so it cannot be published through a proxy by mistake.
- Refuses API calls and WebSocket connections that the browser marks as coming from another website (`Origin`, `Sec-Fetch-Site`).
- On Linux and WSL, also refuses connections from processes of other user accounts on the same machine.
- Has no sign-in pages, sessions or verification codes. **Settings → Login and Security** shows the mode instead.

Local mode trusts every program running as your user on the computer, and the Terminal panel is a real shell. Use authenticated mode on any machine that other people use.

## Project entries

A project entry is a file with the extension `.webaitex` that opens a repository in WebAiTeX (one that holds `projects` is a filter instead, see the end of this section):

- **Empty** (zero bytes): opens the directory that contains it. **New Git Repository** creates an empty `.webaitex` at the repository root by default (a checkbox in its form; an existing one is kept).
- **A document entry** is JSON with two relative paths: `{"repository": ".", "open": "main.tex"}`. `repository` is resolved from the directory that contains the entry, then `open` from that repository's root. An entry with `open` must also have `repository`; `{"repository": ".."}` alone opens a repository without a document.

If the repository is missing or not a Git repository, WebAiTeX says so and opens nothing. If the repository is valid but the document is missing or outside it, the repository opens with a message about the document.

**Create Project Entry…** is in the repository browser's toolbar and its menus, in the file tree's menu (right-click empty space: the open repository, even when a subfolder is selected; right-click a file: **Create WebAiTeX Entry for This File…**), and in the desktop app's File menu. It suggests a name from the document or the folder, saves at the repository root unless you choose another folder (then `repository` is recalculated from there), shows the repository and document it will open and its exact contents, and never replaces an existing file: with a name that is taken it suggests another one, such as `main 2.webaitex`. A repository can have several named entries.

Nested repositories work as expected. With `Papers/` and `Papers/Algebra/` both Git repositories and the entry in `Papers/Algebra/`, `{"repository":".","open":"main.tex"}` opens the `Algebra` workspace and `{"repository":"..","open":"Algebra/main.tex"}` opens the `Papers` workspace; both show the same document.

The same rules apply to the repository browser's **Open** button (and a double-click on the entry there), and to a double-click or drop in the desktop app, which the server resolves through the [local root](#server-root-and-local-root). Entries contain only relative paths, so they keep working when the folder is synced to another computer or moved as a whole.

**A filter file** has the same extension and is opened in the same ways. **Save Filter…** in the repository browser's Projects view writes it into the folder shown, as many as you like, and it lists the projects below the folder it is in, on whatever server that is. It is JSON and holds the conditions, not a list of projects:

```json
{"projects": {
  "match": "all",
  "filters": [
    ["type", "is", "paper"],
    ["tags", "contains", "exercise"],
    ["location", "does not contain", "scratch"],
    ["changed", "within days", 30]
  ],
  "sort": [["type", "asc"], ["changed", "desc"]]
}}
```

`match` is `all`, `any` or `none`. `name` and `location` take `contains`, `does not contain`, `is` and `is not`; `tags` takes `contains`, `does not contain`, `is empty` and `is not empty`; `type` takes `is` and `is not` with `paper`, `notes` or `code`; `changed` and `opened` take `within days` and `not within days` with a number. Without `filters` everything is listed, and without `sort` the newest is on top.

## Server root and local root

**Root** in web Settings (`fileBrowserRoot`) is the root of your WebAiTeX tree on the server. Links and entries store paths relative to it, and the repository browser starts there; empty means the service user's home directory. In the desktop app, the form of This computer sets the same value with **Choose…**. To move a tree, move the folder on the server, then change the root: relative links and entries keep working.

The root is not a security boundary: AI agents can read anything the WebAiTeX user can, and the Terminal is an unrestricted shell. Files outside the root open normally; only their link, share and entry items are disabled. Everything else (browsing, every file operation, opening repositories and files, the recent list) is unrestricted, so you can move a downloaded file from `~/Downloads` into the tree, or move a repository in with **Move into the root…** in its menu.

The desktop app has a second root per server, this computer's **local root** (**File → Root…**, or the server's form in Manage Servers): the folder on this computer that holds the same tree, for example a folder synced with Syncthing or Nextcloud. When it is not set, it is the server root itself if that folder exists on this computer (a server on this computer, or a tree synced to the same path). With both set, `papers/algebra/main.tex` names the same file everywhere, and different computers can use different local roots. WebAiTeX does not sync files itself.

Each value has one place where it is set, and each place shows the others read-only: web Settings → Root (the server root; in the app it also shows the local root with **Set this computer's root…**), and the server's form in the app (for Another server the local root with **Choose…** and **Clear**, and the server root read-only, as last seen, with **Change on the Server…**). The app's copy of the server root is filled after sign-in and updated whenever the page sees another value.

## Links

| Kind | Looks like | Opens in | Use it for |
| --- | --- | --- | --- |
| Direct link | `https://latex.example.org/#/papers/algebra//main.tex` | any browser, or the desktop app | the general form; works on every device, including phones |
| `webaitex://` link | `webaitex://latex.example.org:443/open?repo=papers%2Falgebra&file=main.tex` | the desktop app | notes (Obsidian and similar) on a computer with the app |
| Share link | `https://…/s/<token>` | any browser, without signing in | letting someone read one file |
| `.webaitex` entry | a file next to the project | the app that opens the file | double-clicking in a file manager |

**Addresses.** The page's address is a direct link to what is shown: the repository, then `//`, then the file, `https://latex.example.org/#/papers/algebra//sections/intro.tex`; in a split view it names the side in front, and `/` alone is the repository list. A refresh, a bookmark or a copied address leads back there, at the reading position. A link can also name a line, lines, a line and column, or a PDF page: `…//main.tex:L128`, `:L214-218`, `:L128:24`, `…//main.pdf:P12`. The **…** menu copies them as **Copy link to this line** and **Copy link to this page**; the address itself keeps only the file. A repository outside the server root is written with its absolute path (`/#//srv/papers/algebra`), the root itself as `/#/.`. In a file or folder name, `:`, `#`, `?`, `%` and spaces are percent-encoded.

Direct and `webaitex://` links name the server and a repository and file relative to the server root, so they keep working when the tree moves. Each context menu that offers **Copy direct link** (the file tree for files and folders, the repository name, the document tab's **…** menu, the repository list) also offers **Copy WebAiTeX link**, each also as Markdown, for example `[main.tex](webaitex://…) ([web](https://…))`: the link is percent-encoded so that Markdown editors treat it as one URL, and the `https://` part works on a phone. In the file manager, **Copy WebAiTeX Link** does the same for a file or folder on this computer, relative to the local root of the focused window's server (else the default server's), so a link copied from a synced folder names the server copy. Items outside the root have no link.

**Which window opens a link.** The system gives a `webaitex://` link to the app. A link for a server that a window shows opens in the most recently used window on it; for a saved server without a window, in a new window on it; for a server that isn't in the list, the app offers **Add Server** (prefilled with its address) or **Open in Browser**, and never adds or switches servers silently. `localhost`, `127.0.0.1` and `::1` count as one host. A link to a server whose session expired goes through sign-in first.

**In the app.** **File → Open Link…** takes a direct link or a `webaitex://` link (or drop one on a window). A share link or another site is explained and not opened.

**In a browser.** When a browser opens a direct link from outside, a small prompt offers **Open in app**, **Always open in the app** and **Don't show again**. It disappears after about ten seconds, never on phones and tablets, and never inside the desktop app. With **Always open in the app**, later direct links hand off to the app automatically; the tab then offers **Stay in the browser** and **Stop opening links in the app**. Telegram and email notification links stay `https://`, so they work everywhere.

**Synced folders and Obsidian.** With the tree synced between the server and this computer and the local root set in the app, links copied from the web file tree or from the local file manager both name the server copy. Pasted into an Obsidian note as Markdown, they open that copy in the app.

Examples: with a window on this computer's server, right-click `main.tex` in Finder → **Copy WebAiTeX Link** gives `webaitex://127.0.0.1:9328/open?repo=papers%2Falgebra&file=main.tex`. With a window on a VPS whose local root is `~/Sync/Tree`, the same action on `~/Sync/Tree/papers/algebra/main.tex` gives `webaitex://latex.example.org:443/open?repo=papers%2Falgebra&file=main.tex`.

## Signing in

This section applies to authenticated mode. WebAiTeX has no passwords. A browser, phone or the desktop app signs in with a one-time code approved from a shell on the server, or with a [passkey](#passkeys). Both give the same kind of session.

### One-time code

1. Open WebAiTeX. The sign-in page shows a command such as `webaitex login 7K3M9R2DXP` and the account to run it as. The request expires after five minutes.
2. Run that command over SSH as the WebAiTeX user. It shows the request time, the browser's reported outbound IP address and its device details. Type `y` to approve.
3. Paste the response code into the browser that made the request. The code works once, only in that browser, and expires within 60 seconds.

### Passkeys

A passkey signs you in with Face ID, Touch ID, Windows Hello, a device PIN or a security key, without SSH and without a user name. WebAiTeX uses standard WebAuthn: discoverable credentials, user verification required, no attestation. The server stores each passkey's public key, name and dates (`passkeys.json` in the configuration directory); the private key and the biometric check stay with your credential provider (iCloud Keychain, Google Password Manager, Windows Hello, a password manager or a security key).

**Set up** (once, in **Settings → Login and Security → Passkeys**):

1. Passkeys need HTTPS and a domain name (`http://localhost` also works, for testing). Enter the **passkey domain** (RP ID), such as `latex.example.org`, and every **origin** that browsers use to open WebAiTeX, such as `https://latex.example.org`. Behind a [reverse proxy](#remote-access) these are the public name and address, not the backend's. On a port other than 443 the origin includes the port, for example `https://latex.example.org:4443`. The settings are saved as `"passkey": { "rpId": …, "origins": [ … ] }` in `config.json`. A page opened at any other address, such as an IP address or an SSH tunnel, keeps the one-time code.
2. **Add a passkey** within five minutes of signing in. Later, adding one needs a fresh authorization first: confirm with a passkey you already have, or approve the request in a terminal with `webaitex login <code>` (the terminal shows that the request is for adding a passkey, and it cannot sign anyone in).

The domain cannot be changed later without making the existing passkeys unusable: a passkey belongs to the domain it was created for.

**Sign in:** choose **Sign in with a passkey** on the sign-in page (in the desktop app: **Use a passkey in your browser**). With a provider that syncs passkeys, a passkey created on one device is offered on your others: with iCloud Keychain, one created on a Mac is offered on an iPhone or iPad signed in to the same Apple Account, which confirms it with Face ID or Touch ID. The one-time code stays on the sign-in page for devices, browsers and addresses without passkeys.

**Manage:** the list shows each passkey's name, creation date, last use and how many sessions it signed in. **Remove** deletes the passkey on the server and ends the sessions signed in with it at once (also `webaitex passkeys revoke <id>` on the server). Deleting a passkey from a device's password manager does **not** remove it on the server or sign anything out, so remove it in WebAiTeX as well. Where the browser supports it, removing a passkey in WebAiTeX also tells that browser's provider that it no longer exists.

What was tested: registration, sign-in with a synced copy on a second device, re-authorization, removal, expiry and the one-time-code fallback, with software authenticators in automated tests and Chrome's virtual authenticator. Real iCloud Keychain sync, Face ID and Touch ID, Windows Hello and Android were not tested. The desktop app adds **Use a passkey in your browser**: the app opens the server's page in your default browser, both show the same short code (such as `K7-42`), you approve with your passkey there, and the app signs in. Nothing comes back through a URL or a local listener; the app asks the server about every two seconds with a secret that never leaves it, and the server sets the app's session cookie in that answer. The request expires after five minutes. Only the app is signed in; the browser stays as it was. The one-time code remains available.

### Sessions

- After sign-in, the browser holds an HttpOnly, SameSite=Strict session cookie. The cookie is marked Secure over HTTPS.
- Sessions last 180 days by default.
- A browser that has not been used for 30 days must verify again before access is restored. It can verify with a code sent through Telegram or e-mail, if configured, with the SSH approval again, or by signing in with a passkey.
- Sign-in requests and attempts are rate-limited. Pending requests are discarded when the server restarts.
- **Settings → Login and Security → Signed-in devices** lists your sessions with their recent activity. You can revoke one session, all others, or all of them, or use `webaitex sessions` and `webaitex revoke` on the server.
- Revocation takes effect immediately, including for open live connections and terminals.

## Remote access

Remote access requires authenticated mode. WebAiTeX listens on `127.0.0.1:9328` by default. To use it from another computer, either:

- **SSH tunnel**: run `ssh -N -L 9328:127.0.0.1:9328 you@your-server`, then open <http://127.0.0.1:9328>.
- **Reverse proxy**: keep WebAiTeX on loopback and put a TLS-terminating reverse proxy in front of it.
  - The proxy must forward WebSocket upgrades for `/ws`, which carries live updates and the terminal.
  - WebAiTeX accepts `X-Forwarded-For` and `X-Forwarded-Proto` only from the addresses in `trustedProxies` (loopback by default).
  - Set the Host header to the public host name and port, overwrite any incoming forwarding headers, and keep the backend port private. On a port other than 443, a `Host` header without the port makes every write request, sign-in included, fail with 403 `Cross-origin request rejected`; WebAiTeX then shows the cause and the nginx line on the sign-in page.

Caddy:

```
latex.example.org {
  reverse_proxy 127.0.0.1:9328
}
```

nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:9328;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $http_host;   # keeps the port; $host drops it
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header X-Forwarded-For $remote_addr;
}
```

To serve HTTPS directly instead, set `tlsCert` and `tlsKey` (paths to PEM files).

In a browser, open the proxy's address. In [the desktop app](#the-desktop-app), add it as a server (for example `https://latex.example.org`), or `http://127.0.0.1:<port>` for an SSH tunnel, as **Another server**. The certificate must be one that the operating system trusts.

## Agents

Each CLI handles its own sign-in, so sign in once on the server over SSH:

```sh
claude                    # follow the login prompt
codex login --device-auth
agy login --no-browser    # Antigravity
```

The agent panels and Settings show whether each CLI is signed in. **Settings → Agents** also shows whether each is installed: when a CLI isn't, its page offers the install command (copy it, or have it typed into the Terminal) and **Check again**; then **Sign in in the Terminal** types the CLI's sign-in command, such as `agy login --no-browser`, for you to run with Enter.

- **Antigravity** (Google's Antigravity CLI, `agy`) talks to WebAiTeX over the Agent Client Protocol (`agy acp`), one process per conversation. Its panel works like the others: new conversations, the history (`session/list`), resuming after a reload or in a terminal (`agy --conversation <id>`), streamed replies and thinking, tool cards, approve/deny cards with the CLI's own options (Allow, Always allow, Deny), Stop, the queue and steering, Notes, screenshots, attachments and prompt tabs; its edits go through automatic builds and the before/after review. The models, their effort levels and the modes (Default, Accept edits, Auto, Plan) are the ones the installed CLI reports. **Allow all (in sandbox)** runs it as `agy acp --sandbox` in its Auto mode, or in Accept edits where Auto isn't offered, and approves what it still asks (where the system can't provide `agy`'s sandbox, for example when it restricts user namespaces, `--sandbox` has no effect); **Full access (no sandbox)** is `--dangerously-skip-permissions`. ACP has no rewind, branch, goal, compaction or side questions, so those controls aren't shown for it, and it has no network switch (its own settings, `~/.gemini/antigravity-cli/settings.json`, decide). Its send buttons, the Note's send button, the chat's jump arrows, the effort slider and the running dot use its blue–violet–red gradient (brighter in the dark theme), with violet for the effort name, the speed toggle and borders. A CLI error or an expired sign-in ends the turn with the error in the conversation. Its version is checked like the others' (against Antigravity's release manifest), and the update command is `agy update`.

- **Messages are exactly what you see.** **Send ▾ → Preview & edit message** shows the Markdown and images that will be sent. The only thing WebAiTeX adds to the agents' instructions is a short text about the environment they work in ([what agents are told](#what-agents-are-told)); the new conversation page shows it.
  - A Note is a link to its place (`[main.tex:12-14](<main.tex:12-14>)`), the quoted passage as `> ` lines and your question.
  - Several Notes are separated by `---`, and an optional general message comes last.
- **History is the CLIs' own**: Claude Code sessions in `~/.claude/projects/`, Codex threads through `codex app-server`, and Antigravity's conversations through `agy acp`.
  - A conversation started in the browser can be continued in a terminal, and the other way round. The history menu copies the exact resume command.
  - A Codex conversation is released after each turn, so the terminal can resume it. Codex lets one program at a time use a conversation: while ChatGPT (or Codex in a terminal) has it open, it cannot be used in WebAiTeX, and the other way round. A message sent meanwhile is kept with its Notes and images, and a notice above the input says what to do: quit the other program completely (⌘Q on a Mac; closing its window is not enough) and press **Retry**, or press **Branch conversation**, which opens a new conversation with the history up to the last finished reply and the same settings and sends the waiting messages there; the original stays as it is. The notice keeps up while it shows: **Branch conversation** appears once there is a finished reply, and it says when the conversation is free again; nothing is sent or branched by itself. On Linux, its **Details** list every Codex running in a terminal under the service's account, with its start time, its folder and the command that ends only that one; WebAiTeX never runs it. After you quit, Codex may keep the conversation for about a minute.
- **Third-party models.** A compatible model provider, endpoint and credentials configured in the native CLI on the server (for example Claude Code with another Anthropic-compatible endpoint, or a Codex model provider) work in that harness's panel as they do in a terminal. **Settings → Agents → Codex / Claude Code → Customize third-party model name and icon** (off by default) gives the harness a display name and an icon, such as *Qwen* with Qwen's logo: the icon replaces the model's icon in the sidebar, the panel, the phone layout and beside its replies, and the name appears in the chat panel, tooltips, accessible labels and send actions (**Send to Qwen**); the Settings list shows **Codex + Qwen**, each with its icon. **Upload…** takes an SVG, PNG, JPEG or WebP of up to 5 MB (an SVG logo from an open icon library such as [LobeHub Icons](https://lobehub.com/icons) works well); the browser turns it into a 256 × 256 PNG, which the server keeps in its settings directory (`icons/`), so every device shows the same. **Remove** brings back the native icon. It changes appearance only: sign-in, models, execution and conversations stay the harness's. Blank values use the native name and icon; switching it off restores them and keeps the values.
- **The model beside the input** is the one the next message uses: the conversation's choice, else the model the CLI reports, else **Follow CLI default**.
- **Model, effort and speed** are passed to the CLI natively:
  - Codex: `turn/start` parameters.
  - Claude Code: `--model`, `--effort` and fast mode.
  - Values you have not set leave the CLI's own defaults.
- **Working directory and sandbox.** Agents run in the repository root. They can read anywhere the WebAiTeX user can, but they can write only inside the repository.
  - Claude Code runs inside `bwrap` with a read-only root file system; the repository and the CLI's own state directories are writable.
  - Codex uses its native `workspace-write` sandbox, with the repository as the only writable root; network access follows the conversation's switch (on by default).
  - Plan mode is read-only.
  - **Full access (no sandbox)**, chosen per conversation, removes both: Claude Code runs without `bwrap`, Codex with `danger-full-access`.
  - Without a working `bwrap`, Claude Code runs unconfined. That is always the case on macOS, where bubblewrap does not exist. The shield (permissions) menu of the Claude Code panel says which applies.
  - Codex's native sandbox works on Linux, WSL 2 and macOS.
- A running task stays bound to the paper it started from, even if you switch tabs.

### What agents are told

An agent doesn't know by itself that you read its replies beside the document. WebAiTeX tells it with a short text about its environment, and nothing else. Which one goes by the [type of the repository](#configuration):

| Type | Text |
|---|---|
| LaTeX paper | for papers |
| Markdown notes | for notes |
| Code or other, and folders without Git | for code or other |

For papers:

```text
The user reads this project in WebAiTeX, next to your replies. Replies render math, mermaid, the paper's own macros, \eqref{…}, \ref{…} and \cite{…}.
- Give places in files as links with the path from the project root, not as bare line numbers: [proof of Lemma 2](<sections/intro.tex:120-135>), [main estimate](<main.pdf#page=3>).
- To mark words in the PDF, copy them exactly from the source into the link's title: [by orthogonality: the cross term in $\|u+v\|^2$ vanishes because $\langle u,v\rangle=0$](<sections/intro.tex:135> "orthogonal"). The text in the brackets opens beside them; in your reply, only its first line shows. Add the colon and an explanation only where one is needed; explain, don't restate.
- When interaction would explain better than text, write a self-contained page to .webaitex-local/explain/<name>.html and link it. Its scripts run without network, and KaTeX is already loaded as `katex`. In it, link the passages it explains by the same paths: href="sections/intro.tex:120".
- When editing, don't reflow text you don't change.
- WebAiTeX compiles the paper by itself; to check a compile yourself, run latexmk with -outdir in $TMPDIR.
```

For notes:

```text
The user reads this project in WebAiTeX, next to your replies. Replies and Markdown files render math ($…$, $$…$$) and mermaid.
- Give places in files as links with the path from the project root, not as bare line numbers: [definition of capacity](<notes/capacity.md:40-52>).
- To mark words in the preview of a Markdown file, copy them exactly from the source into the link's title: [by countable subadditivity: the union has capacity zero because every term in the upper bound $\sum_n \operatorname{cap}(E_n)$ is zero](<notes/capacity.md:46> "is negligible"). The text in the brackets opens beside them; in your reply, only its first line shows. Add the colon and an explanation only where one is needed; explain, don't restate.
- When interaction would explain better than text, write a self-contained page to .webaitex-local/explain/<name>.html and link it. Its scripts run without network, and KaTeX is already loaded as `katex`. In it, link the passages it explains by the same paths: href="notes/capacity.md:40".
- When editing, don't reflow text you don't change.
```

For code or other:

```text
The user reads this project in WebAiTeX, next to your replies. Replies render math and mermaid.
- Give places in files as links with the path from the project root, not as bare line numbers: [the parser](<src/parse.js:120-135>).
- When interaction would explain better than text, write a self-contained page to .webaitex-local/explain/<name>.html and link it. Its scripts run without network, and KaTeX is already loaded as `katex`. In it, link the passages it explains by the same paths: href="src/parse.js:120".
- When editing, don't reflow text you don't change.
```

| | Claude Code | Codex | Antigravity |
|---|---|---|---|
| New conversation | appended to the system prompt | as developer instructions | at the start of the first message, hidden in the interface |
| Conversation that exists already | at every start of the process, by the type the repository has then | keeps the text it was started with | not sent |

A conversation has one copy; it doesn't grow with each message. The new conversation page shows the text a project gets and, in a repository, the type it is for; a click there leads to **Settings → This Project**, where the type can be changed.

The texts can't be edited. Your own rules belong in the repository's `AGENTS.md` and `CLAUDE.md`, or in each CLI's personal global file; WebAiTeX neither creates nor changes those files.

## Where settings live

- **Web Settings** hold the server's settings (`config.json` on the server): the same in every browser and in the desktop app. The language is the exception: it is kept on each device (see below).
- **The desktop app** keeps this computer's settings (`~/.config/webaitex-desktop`): the saved servers and, per server, the local root, Run this server with the app and Ignore This Version; the language, the appearance, Keep Running When the Window Is Closed (macOS), the file manager integration, Open Projects in a New Window and Show System Notifications.
- **Each repository's `.webaitex-local/`** holds its tabs and their views (the “…” menu's choices, such as word wrap or sync scrolling), drafts and per-document state, such as adjusted PDF margins, and its trash.
- **This browser** keeps only its own switches: the language, desktop notifications for a background tab and **Always open in the app**.

## Configuration

Global settings are stored in `~/.config/webaitex/config.json` (or `$XDG_CONFIG_HOME/webaitex`, or `$WEBAITEX_CONFIG_DIR`). Most of them can be changed in **Settings**. `webaitex config` prints the file's location. The same directory can hold an `environment` file with variables for the server and the programs it starts, such as a [proxy](#proxy).

Edit the file by hand only while the server is stopped, because the server keeps the configuration in memory and rewrites the file. Over SSH, `webaitex config get <key>`, `webaitex config set <key> <value>` and `webaitex config unset <key>` check values like web Settings, print the old and new value and say whether a restart is needed (`unset` restores the default; `passkey` takes JSON).

In the table, **restart** marks keys that apply after a restart, and **lockout** keys whose wrong value can lock you out. Web Settings show what will happen before saving one of those and how to undo it, for example `webaitex config set port 9328` over SSH, then `scripts/service.sh restart`; each command there has a Copy button, so keep it before you save.

| Key | Default | Meaning |
| --- | --- | --- |
| `host`, `port` | `127.0.0.1`, `9328` | **Restart, lockout.** Listening address. `WEBAITEX_HOST`/`WEBAITEX_PORT` and `--host`/`--port` override them. In local mode the host must be a loopback address. |
| `theme` | `default` | The UI style, shared by every device (currently only `default`). Independent of light and dark, which each device chooses ([Appearance](#appearance)); every style has both. |
| `autoBuild` | `true` | Build mode a document opens with (automatic or manual). |
| `reviewMode` | `direct` | Review mode a document opens with: `direct` or `review`. |
| `trimDefault` | `whole` | Default for newly opened repositories: how a PDF with no margins saved opens, `whole` (Trim top and bottom), `auto` (Trim all sides) or `none` (No trim). A PDF outside any repository uses it too. |
| `texmfHome` | — | A personal texmf tree for builds (`TEXMFHOME`), for example with your own packages and a shared `.bib` file. |
| `bibInputs` | — | Extra BibTeX search directories (`BIBINPUTS`). |
| `texBinDir` | — | A TeX bin directory put first on `PATH` for builds, SyncTeX, formula previews and `kpsewhich` (Settings → LaTeX → LaTeX environment). Empty uses the service's `PATH`. |
| `fileBrowserRoot` | home directory | The [root](#server-root-and-local-root) (Settings → Root): links and entries are relative to it, and the repository browser starts here. |
| `agentDefaults` | CLI defaults | `{ model, effort, speed }` per agent for new conversations. Each conversation's own settings are saved with the repository's workspace. |
| `predictNext` | on for both | Suggested next messages, per agent. |
| `agentAppearance` | off for both | `{ enabled, name, icon }` per agent: the custom display name and uploaded icon ([Agents](#agents)). Appearance only. |
| `userAvatar` | `default` | The avatar on your chat messages (Settings → UI → Avatar): `default`, `null` for none, or an uploaded image. |
| `sandbox` | `auto` | `auto` confines Claude Code with `bwrap` when `bwrap` works on the machine; `off` never uses it. |
| `sessionDays` | `180` | **Lockout.** Lifetime of sign-in sessions (authenticated mode). |
| `passkey` | not set | **Lockout.** `{ "rpId": "latex.example.org", "origins": ["https://latex.example.org"] }`: the passkey domain and the origins where passkeys work (Settings → Login and Security). |
| `cookieSecure` | `auto` | **Lockout.** `auto`, `true` or `false`. |
| `httpWarning`, `httpWarningDismissed` | `true`, `[]` | A banner when a page is opened over plain HTTP at an address that isn't the server's computer (Settings → Login and Security → Warn about unencrypted HTTP connections), and the exact addresses (`http://host:port`) where someone signed in chose **Don't show again**. Turning the warning on again forgets them. |
| `trustProxy`, `trustedProxies` | `true`, `["127.0.0.1", "::1"]` | **Lockout.** Which peers may send `X-Forwarded-*` headers. |
| `tlsCert`, `tlsKey` | — | **Restart.** Serve HTTPS directly. |
| `latexmkPath`, `synctexPath`, `claudePath`, `codexPath` | command names | Alternative executables. |
| `notifications` | off | Telegram and SMTP channels and the events each one receives (Settings → Notifications). |

`webaitex status` shows the address the running server actually listens on. It also shows the saved configuration when that differs, for example after a change in Settings.

A repository can set `autoBuild`, `reviewMode`, `trimDefault` and the other settings of the UI and LaTeX pages for itself (**Set for repository**). `autoBuild` and `reviewMode` are where a document starts: once open, its own modes are kept in the server's memory and changed from its toolbar.

**Settings → This Project** is there while a repository is open and has what belongs only to it: its **Project type** (LaTeX paper, Markdown notes, or code or other), its tags and **Reset WebAiTeX state for this repository…**. The type is the one chosen in New Git Repository. A repository without one gets it when it is opened: a `.tex` file with `\documentclass` or a `.latexmkrc` makes a paper, more Markdown files than other text files makes notes (files that start with a dot or that Git ignores don't count), and everything else is code or other. It is saved and not worked out again; only you change it. While a repository has no content yet, nothing is saved and it counts as code or other.

Each repository keeps its local state in `.webaitex-local/`, and a folder that has one is listed under Projects. It holds the repository's own settings, its type and tags and when it was last opened (`project.json`), open tabs and layout, drafts, comparison PDFs, attachments, the trash (`trash/`), the interactive pages agents wrote (`explain/`, never cleaned up by itself), and an index of the papers' files, macros and labels (`tex-index.json`, at most 20 MiB per repository and 200 MiB on the server; `texIndexMiB` in `config.json` changes the limits), which can be deleted at any time. WebAiTeX adds `.webaitex-local` to Git's own exclude file (`.git/info/exclude`; a worktree's and a submodule's too), and to `.stignore` when the repository is synced with Syncthing, so this state is never committed or synced. **Reset WebAiTeX state** empties the folder and keeps it, so the project stays in the list.

## Security model

WebAiTeX gives a signed-in browser the same power as an SSH session for the WebAiTeX user. In particular, the Terminal panel is an unsandboxed shell. Treat browser sessions accordingly:

- Run WebAiTeX as a dedicated, unprivileged user if the machine is shared, and use authenticated mode there.
- Keep it on loopback behind an SSH tunnel or an HTTPS reverse proxy.
- Revoke sessions you no longer use.

The desktop app holds a signed-in session per server like a browser does; sign out on the server's page to end it, or use **Clear Cookies** in its form under Manage Servers.

In local mode, any browser and any program of your user account on the computer has that power without signing in. The checks under [Operating modes](#operating-modes) keep out other computers, other websites and (on Linux) other accounts. Local mode is not a substitute for authenticated mode on a shared or remotely reachable machine.

An interactive page of an agent's, or an HTML file you **Run**, has an origin of its own and may load nothing but KaTeX and, for a file of the repository, the scripts, styles, images and fonts it refers to. What is left is the browser's: such a page can still tell a server that it exists, by a connection that carries no data but the server's name.

The agents are sandboxed as described under [Agents](#agents). Share links give read-only access to the single file they were created for, until they expire or are revoked.

## Development

```sh
npm ci
npm run build                                  # bundle web/ into dist/
WEBAITEX_CONFIG_DIR=/tmp/webaitex-dev node bin/webaitex.js serve --port 9400
```

Use a separate `WEBAITEX_CONFIG_DIR` for a development server, so that its sessions and settings stay apart from your own installation. Approve the development browser with `WEBAITEX_CONFIG_DIR=/tmp/webaitex-dev node bin/webaitex.js login <code>`, or add `--local` to skip sign-in.

```sh
npm test                                       # tests (node:test): operating modes, environment file, the desktop app
```

The desktop app's tests (`electron/test/`) need no Electron; `smoke.test.js` loads its main process with a stand-in `electron` module, so a broken import or a missing name fails there. `test/e2e.test.js` drives the web interface in headless Chrome or Chromium from the system (`$CHROME`, else found on `PATH`; skipped without one) against a local server and a stand-in Claude Code, also with a phone's touch screen; its SyncTeX test needs `latexmk`. `test/trim.test.js` checks trimmed reading on the PDFs in `test/fixtures/trim/` (each built from the `.tex` beside it) with pdf.js and `@napi-rs/canvas` (pdfjs-dist's optional dependency). To run the app from the source tree:

```sh
cd electron && npm ci
npm run start                                  # the app, with its settings in ~/.config/webaitex-desktop
WEBAITEX_DESKTOP_CONFIG_DIR=/tmp/wtx-desktop npm run start   # with separate settings
```

To try the service scripts without touching your own service, give the instance another name and configuration directory. Keep the directory path short, because the control socket inside it must fit the Unix socket path limit:

```sh
WEBAITEX_SERVICE_NAME=webaitex-dev WEBAITEX_CONFIG_DIR=~/.cache/wtx-dev scripts/service.sh install --port 9400 --no-linger
WEBAITEX_SERVICE_NAME=webaitex-dev scripts/service.sh uninstall
```

The README's animations (`docs/demo/*.gif`, ignored on `main`) are kept on the orphan branch `demo`, in a single commit that each new recording replaces, so the branch never holds more than the current ten. To record them and replace that commit:

```sh
npm run build && npm run demo-gifs             # into docs/demo/ (scripts/demo-gifs.mjs)
git worktree add /tmp/webaitex-demo demo       # the demo branch, beside this checkout
cp docs/demo/*.gif /tmp/webaitex-demo/
git -C /tmp/webaitex-demo add -A && git -C /tmp/webaitex-demo commit --amend -m "Demo animations"
git push --force origin demo
git worktree remove /tmp/webaitex-demo
```

`main` is never rewritten (installed servers update with `git pull --ff-only`); the desktop workflow builds `v*` tags only.

Release checklist:

1. Bump `version` in the root `package.json` (and `package-lock.json`).
2. When something under `electron/` other than `electron/test/` changed since the last release, set `electron/package.json` (and `electron/package-lock.json`) to the new server version; otherwise leave it. `npm test` fails when `electron/` changed and the desktop version is not the server version.
3. Nothing else declares desktop compatibility: the server requires exactly the desktop version in its `electron/package.json`. `npm test` also fails when that version is greater than the server version. When step 2 changed the desktop version, the release's GitHub Actions run builds the six app files; say in the release notes that the app must be updated. Before tagging, `gh workflow run desktop.yml -f ref=<branch>` makes a trial build of the six files from a branch (kept as workflow artifacts for 3 days, no release).
4. `npm run sync-shared` after changing `shared/links.js`; `node scripts/releasenotes.mjs docs` after changing the desktop version (the download links in Installation and the install guides); then `npm test` and `npm run build`.
5. Commit the release as one commit, tag it `v<server version>` (`git tag -a v0.2.8 -m "Release 0.2.8"`), and push the commit and the tag together: `git push origin main --tags`.

Code layout:

- `bin/webaitex.js`: the command-line entry point.
- `scripts/install.sh`, `scripts/service.sh`: the installer and the systemd/launchd service management.
- `scripts/releasenotes.mjs`: the release notes of every GitHub Release, and the install table of README and the install guides.
- `scripts/demo-gifs.mjs`: the README's animations (`scripts/demo-slit-map.html` is the interactive page in one of them).
- `test/`: automated tests (`npm test`).
- `electron/`: the desktop app (a separate npm project): `src/shared/` (the app, saved servers, running a server, menus, languages, window and security policy, preload), `src/pages/` (the server list and Set Up a Server), `scripts/` (packaging, icons, the Windows installer).
- `INSTALL_AGENT.md`: installation, update and verification steps for coding agents.
- `server/`: the Node.js HTTP and WebSocket server, builds, SyncTeX, Git, files, sign-in and local mode (`localmode.js`), notifications, and the Codex (`codex app-server`) and Claude Code (`claude -p --input-format stream-json`) drivers.
- `shared/`: code used by both the server and the client, such as the message format and TeX parsing helpers.
- `web/`: the Preact client, with pdf.js, CodeMirror 6, xterm.js, KaTeX and Mermaid. `scripts/build.js` bundles it with esbuild; Mermaid is a bundle of its own in `dist/assets/mermaid/`, loaded with the first diagram.
- `web/locales/`: interface translations. English strings are the keys.
- `docs/tutorial/`: the mouse, trackpad and keyboard guide.
- `docs/install/`: the install guide for people.
- `branding/`: the logo and model marks. `node branding/build-logo.cjs` and `node branding/build-model-icons.cjs` regenerate them. Both scripts need Chrome and `npm install --no-save puppeteer-core`.

## Author and credits

WebAiTeX is written and maintained by [kirbyr2](https://github.com/kirbyr2). Questions, bug reports and suggestions are welcome as [GitHub issues](https://github.com/kirbyr2/webaitex/issues).

Thanks to Claude, which wrote all of WebAiTeX's code with [Claude Code](https://claude.com/claude-code), Anthropic's agentic coding tool, and to [Oracle Cloud](https://www.oracle.com/cloud/), which provides the development machine.

OpenAI, Codex, Claude, Claude Code, Google, Gemini and Antigravity are trademarks of their respective owners. WebAiTeX is an independent project and is not affiliated with or endorsed by OpenAI, Anthropic or Google. The small agent marks in the interface only show which tool wrote a reply, and they are not covered by the MIT license.

## License

MIT. Copyright (c) 2026 kirbyr2. See [LICENSE](LICENSE).

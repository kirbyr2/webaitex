# WebAiTeX: Maus, Trackpad und Tastatur

**Sprachen:** [English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md) · [Русский](ru.md)

Diese Anleitung beschreibt die **Standards der Installation**. Um die aktiven Belegungen anzusehen oder zu ändern, öffnen Sie **Einstellungen → Tastenkürzel und Gesten**. Diese Seite zeigt immer die aktuellen Belegungen; **Standardgesten wiederherstellen** stellt die hier beschriebenen wieder her.

## Wohin klicken

| Wo | Linksklick | Rechtsklick |
| --- | --- | --- |
| PDF- oder Markdown-Vorschau im Modus **Zeiger** | Lesen, Links folgen, Text auswählen | Sofort eine Notiz schreiben: in markiertem Text zitiert sie die Auswahl, anderswo fügt sie an dieser Stelle eine Notiz ein (ein Mittelklick ebenso) |
| TeX- oder Markdown-Quelltext in **Normales Bearbeiten** | Cursor setzen, Text auswählen | Das eigene Menü des Browsers. Quelltext-Notizen nutzen die mittlere Taste und **Umschalt** (siehe unten) |
| Blaues Zitat einer ausgeklappten Notiz | Text auswählen und kopieren. Bei einem kompilierten PDF ist das Zitat der TeX-Quelltext, auf die Auswahl gekürzt: Ziehen Sie die Griffe an seinen Enden nach innen, um weniger zu senden, oder drücken Sie einen, um den Text darum zu sehen, und ziehen Sie nach außen, um mehr zu senden; **⟲ Zurücksetzen** stellt es wieder her. | Den Code beim Wort unter dem Zeiger direkt bearbeiten (Zeiger kurz auf einem Wort ruhen lassen, um das zu sehen) |
| Rest einer ausgeklappten Notiz | Jeder Teil behält seine Aktion; der leere Teil der Kopfzeile klappt die Karte ein bzw. blendet das Popup aus | Nichts Besonderes: Ein Rechtsklick klappt eine Notiz nie ein |
| Schaltfläche **Senden** im Chat | Entwurf senden (Pfeil: Sendeoptionen) | Sendeoptionen öffnen |
| Modellauswahl im Chat | Modell, Aufwand und Geschwindigkeit | Vollständige Modellliste |
| Unterhaltung im Verlauf | Unterhaltung fortsetzen | **Anheften**, **Umbenennen**, **Terminal-Fortsetzungsbefehl kopieren**, **Zugehöriges Repository öffnen**, **Unterhaltung ausblenden** |
| Datei im Dateibaum | Öffnen | Neu, umbenennen, löschen, **Auf das Gerät herunterladen** |
| Dokument-Tab | Tab anzeigen | **In den anderen Bereich verschieben**, **Im Dateibaum anzeigen**, **Relativen Pfad kopieren**, **Andere Tabs schließen** |
| Schaltfläche **Kompilieren** | Kompilieren (Pfeil: Build-Menü) | **Automatisch kompilieren**, **Vollständigen Neuaufbau erzwingen**, **Build-Protokoll anzeigen**, **Kompilierdiagnose** |
| Seitenzahlfeld im PDF | Seite eingeben und Enter drücken | **Aktuelle Seitenzahl kopieren**, **Seite als Bild kopieren** |
| Build-Diagnose | Zur Quellzeile springen | **Fehler kopieren**, **Fehler zum Chat-Entwurf hinzufügen** |
| Symbolleiste der Seitenleiste | Bereich wechseln; Symbol ziehen zum Umordnen; leere Fläche auf die andere Seite ziehen, um Seitenleiste und Dokument zu tauschen | **Layout der Bereichssymbole** |

**Klick oder Ziehen?** Ein Druck wird erst zum Ziehen, wenn sich der Zeiger etwa 5 Pixel bewegt; alles darunter ist ein Klick. Ziehen mit der rechten Taste öffnet nie zusätzlich ein Menü.

**Trackpad.** Ein Sekundärklick (Zwei-Finger-Klick oder Ctrl-Klick auf dem Mac) gilt in dieser Anleitung überall als Rechtsklick. Ein Trackpad hat keine mittlere Taste und kein bequemes Ziehen mit rechts: Verwenden Sie **Umschalt + Linksklick** für eine Notiz an einer Stelle oder zu einer Auswahl, **Umschalt + Ziehen mit links** zum Zitieren und im PDF **Leertaste + Ziehen mit links** für ein Rechteck.

**Mausrad auf der Symbolleiste.** Passen die Symbole der Seitenleiste nicht hinein, erscheint darunter eine Bildlaufleiste; das Mausrad nach unten über der Leiste zeigt die Symbole rechts, nach oben wieder die linken.

## Standardgesten für Notizen

Diese Standards gelten im Modus **Zeiger** der PDF- oder Markdown-Vorschau und in **Normales Bearbeiten** des Quelltexts.

| Aktion | Vorschau, nur Maus | Quelltext, nur Maus | Tastatur mit linker Taste |
| --- | --- | --- | --- |
| Gewöhnlicher Klick | Linksklick zum Lesen oder Folgen eines Links | Linksklick setzt den Cursor | Keine Taste nötig |
| Text auswählen | Ziehen mit links | Ziehen mit links | Keine Taste nötig |
| Ein Wort auswählen | Doppelter Linksklick auf Text | Doppelter Linksklick auf ein Wort (gleicher sichtbarer Text wird hervorgehoben) | Keine Taste nötig; ein Doppelklick öffnet nie eine Notiz |
| Notiz an einer Stelle einfügen | Mittel- oder Rechtsklick außerhalb der Auswahl | Mittelklick außerhalb der Auswahl | **Umschalt + Linksklick** an der Stelle, in beiden Bereichen |
| Vorhandene Auswahl zitieren | Mittel- oder Rechtsklick in die Auswahl | Mittelklick in die Auswahl | **Umschalt + Linksklick** in die Auswahl, in beiden Bereichen |
| Neuen Textbereich zitieren | Mit mittlerer Taste über Text ziehen | Mit mittlerer Taste über Text ziehen | **Umschalt + Ziehen mit links**, in beiden Bereichen |
| Rechteck-Notiz zeichnen | Ziehen mit rechts | Kein Rechteckwerkzeug | **Leertaste + Ziehen mit links** im PDF |

Der Klick **Notiz erstellen** der Vorschau ist standardmäßig **Rechts- und Mittelklick**. In den Einstellungen können Sie auch nur **Rechtsklick** oder **Mittelklick** wählen; beide öffnen die Notiz sofort mit fokussiertem Eingabefeld – ohne Zwischenmenü. Eine Maustaste, die keine Geste verwendet, verhält sich wie gewohnt. Ein Doppelklick markiert immer ein Wort. Schalten Sie **Umschalt + Linksklick** in den Zeilen **Notiz erstellen** und **Notiz per Klick** aus, wenn Umschalt-Klick stattdessen die Auswahl erweitern soll.

Die ausdrücklichen Modi der Werkzeugleiste funktionieren auch nur mit der linken Taste: In **Text-Notiz** (PDF) und **Notiz schreiben** (Quelltext) klicken Sie zum Einfügen oder ziehen zum Zitieren; in **Rechteck-Notiz** (PDF) klicken Sie zum Einfügen oder ziehen ein Rechteck. In **Geteilt** entscheidet der Bereich, in dem die Geste beginnt.

Halten Sie den Zeiger kurz über eine Schaltfläche: Der Tooltip nennt die Aktion für Links- und Rechtsklick.

## Praktische Aufgaben

### Einen Satz zitieren oder eine Formel einrahmen (PDF oder Markdown-Vorschau)

Bleiben Sie im Modus **Zeiger**.

1. **Einen Satz zitieren:** Ziehen Sie mit der mittleren Taste darüber oder halten Sie **Umschalt** und ziehen mit der linken Taste. Der Text wird beim Ziehen hervorgehoben; beim Loslassen öffnet sich seine Notiz. Um bereits markierten Text zu zitieren, klicken Sie rechts, mit der Mitte oder mit **Umschalt + Linksklick** hinein; außerhalb der Auswahl fügt derselbe Klick an dieser Stelle eine Notiz ein.
2. **Formel einrahmen:** mit der rechten Taste einen Rahmen ziehen, oder die **Leertaste** halten und mit links ziehen. Das Rechteck folgt dem Zeiger; beim Loslassen öffnet sich seine Notiz. Das Halten der Leertaste scrollt die Seite nicht. Bei einem kompilierten PDF ist ihr Zitat der TeX-Quelltext der Wörter im Rechteck, genauso gekürzt wie bei einer Text-Notiz.
3. **Die Taste darf später kommen.** Ziehen Sie normal mit links von A nach B und drücken Sie dann **Umschalt**: Der Text von A bis B wird sofort hervorgehoben, auch wenn der Zeiger stillsteht. Mit der **Leertaste** erscheint stattdessen das Rechteck A–B. Ist die Geste gestartet, bricht ein frühes Loslassen der Taste sie nicht ab.
4. **Abbrechen** mit **Esc**, bevor Sie die Maustaste loslassen. Es wird nichts erstellt.

Die Modi **Text-Notiz** und **Rechteck-Notiz** der Werkzeugleiste funktionieren wie bisher; die Kurzbefehle ersparen nur den Moduswechsel. In der Ansicht **Geteilt** gilt die Geste für den Bereich, in dem das Ziehen beginnt.

### Eine Notiz im TeX- oder Markdown-Quelltext schreiben

Bleiben Sie in **Normales Bearbeiten**. Die rechte Taste gehört hier dem Browser (sein Menü, Rechtschreibvorschläge); Quelltext-Notizen nutzen daher die mittlere Taste und **Umschalt**:

- **Mit mittlerer Taste ziehen** (Rad gedrückt) oder **Umschalt + Ziehen mit links** über Text: Der Bereich wird hervorgehoben; beim Loslassen öffnet sich eine Notiz, die ihn zitiert.
- **Mittelklick** oder **Umschalt + Linksklick in eine Auswahl:** Die Auswahl bleibt, und eine Notiz mit diesem Zitat öffnet sich.
- **Mittelklick** oder **Umschalt + Linksklick an anderer Stelle:** Eine Einfügenotiz öffnet sich in dieser Zeile und Spalte, auch wenn etwas anderes ausgewählt ist.
- Ein **doppelter Linksklick** wählt wie gewohnt ein Wort aus und hebt seine weiteren sichtbaren Vorkommen hervor. Er öffnet nie eine Notiz.

In **Geteilt** gelten auf der Quelltextseite diese Gesten und auf der PDF- oder Vorschauseite die Vorschaugesten oben.

### Den Quelltext aus einer Notiz bearbeiten oder die Notiz wegräumen

- **Rechtsklick auf ein Wort** im blauen Zitat oder Klick auf den Stift (**Code bearbeiten**) im Kopf der Notiz: Das Zitat wird zu einem Editor der TeX-Datei selbst, mit der Einfügemarke bei diesem Wort. Was Sie tippen, erscheint sofort im TeX-Tab und umgekehrt; ⌘Z (Ctrl+Z) macht es in beiden rückgängig, und **Esc** beendet die Bearbeitung. Lassen Sie den Zeiger kurz auf einem Wort ruhen, nennt ein Tooltip beide Wege; solange der Zeiger auf einem Wort steht, bewirkt ⌘⌃J (Ctrl+Alt+J) dasselbe, auch wenn die Einfügemarke noch im Eingabefeld steht. Mit der Tastatur: **Tab** drücken, bis ein Wort des Zitats den Fokus hat, mit **←** und **→** zwischen Wörtern wechseln und ⌘⌃J (Ctrl+Alt+J) drücken.
- **Mit links ziehen** im blauen Zitat wählt Text zum Kopieren aus.
- **Klicken Sie auf die Kopfzeile** einer ausgeklappten Notiz (ihr leerer Teil wird unter dem Zeiger dunkler), um die Chat-Karte einzuklappen bzw. das PDF-Popup auszublenden; ein Klick auf eine eingeklappte Karte klappt sie auf. Im PDF blendet auch jeder Maustastendruck auf die Seite außerhalb eines offenen Popups dieses aus, und derselbe Druck markiert, zieht, folgt einem Link oder öffnet eine andere Notiz wie gewohnt. Ihre Frage und Bilder bleiben erhalten und kehren beim erneuten Öffnen zurück. Ein Rechtsklick in einer Notiz klappt sie nie ein.

### Änderungen eines Agenten prüfen

Im Modus **Prüfen** listet **Weitere Änderungen** alle Änderungen der Runde als Karten in einer Liste: Scrollen Sie, um sie durchzugehen, und klicken Sie auf die Kopfzeile einer Karte (Nummer oder leere Fläche), um sie ein- oder auszuklappen. Bei einer offenen Änderung lehnt ein Klick irgendwo auf den roten Ausschnitt **Vorher** sie ab, ein Klick auf den grünen Ausschnitt **Nachher** nimmt sie an; die Zeile wird unter dem Zeiger dunkler. Die Schaltflächen ✓ und × in der Kopfzeile tun dasselbe, der Dateilink öffnet die Quelle.

### Chat, Verlauf, Dateien und Werkzeugleiste

- **Sendeoptionen:** Rechtsklick irgendwo auf **Senden** (oder Klick auf den Pfeil) für **Nachricht ansehen und bearbeiten**, **Ziel ›** (Ziel des Agenten festlegen, bearbeiten oder löschen), **Aufgaben-Benachrichtigungseinstellungen …** (während eine Aufgabe läuft) und **Aktuellen Entwurf löschen**; bei mehreren Entwürfen auch **In einen anderen Entwurf zusammenführen**. Das Öffnen des Menüs sendet nie.
- **Vollständige Modellliste:** Rechtsklick auf die kompakte Modellauswahl unter dem Eingabefeld.
- **Notiz-Popups** haben keine Senden-Schaltflächen: **Enter** in einem Popup ist ein Zeilenumbruch. Wählen Sie **Text-Notiz** oder **Rechteck-Notiz** oder beginnen Sie eine Notiz in einem Dokument, öffnet sich der am weitesten links sichtbare Agent der Symbolleiste, sofern noch kein Agentenbereich offen ist; gesendet wird die Notiz aus dessen Eingabefeld links.
- **Während ein Agent arbeitet:** **Senden** (oder Enter) reiht die Nachricht ein: Sie erscheint über dem Eingabefeld als **In Warteschlange**, und das Feld wird geleert. Ist die Antwort fertig, werden die eingereihten Nachrichten der Reihe nach gesendet, eine pro Runde. **Steuern** liefert eine eingereihte Nachricht sofort an die laufende Antwort, sodass der Agent sie beim Weiterarbeiten nutzen kann.
- **Tasten im Eingabefeld:** **↑** im leeren Eingabefeld holt Ihre letzte Eingabe dieser Unterhaltung zum Bearbeiten zurück. Ein blass angezeigter Vorschlag für die nächste Nachricht wird nur mit **Tab** übernommen; ein Klick darauf setzt nur den Cursor, sodass Sie tippen oder einfügen können.
- **Neues Repository mit einem Agenten:** Öffnen Sie Codex, Claude Code oder Antigravity im Bildschirm **Repositorys** oder über **Mit einem Agenten erstellen**, enthält das Eingabefeld eine bearbeitbare Anfrage mit den Vorlagen `.gitignore` und `.latexmkrc`. Gesendet wird erst, wenn Sie **Senden** drücken.
- **Unterhaltungs-Tabs:** Offene Unterhaltungen sind Tabs oben im Agentenbereich; Doppelklick oder **F2** benennt um, ein Rechtsklick öffnet dasselbe Menü wie der Verlauf, und **＋** beginnt eine neue Unterhaltung, deren leere Seite den letzten Chatverlauf listet.
- **Verlauf:** Klicken Sie auf der Seite einer neuen Unterhaltung mit rechts auf eine Zeile für **Anheften**, **Umbenennen**, **Terminal-Fortsetzungsbefehl kopieren**, **Zugehöriges Repository öffnen** oder **Unterhaltung ausblenden**. **Ausgeblendet** listet ausgeblendete Unterhaltungen mit **Wiederherstellen**.
- **Datei herunterladen:** Rechtsklick im Dateibaum, dann **Auf das Gerät herunterladen**. Das **…**-Menü eines geöffneten Dokuments bietet **Quelltext herunterladen** und **PDF herunterladen**.
- **Layout der Werkzeugleiste:** Ein Symbol der Seitenleiste ziehen, um es umzuordnen, oder auf **Aus Leiste ausblenden** ablegen. Rechtsklick auf die Symbolleiste öffnet **Layout der Bereichssymbole**.

### Tabs, Builds, Seiten und Diagnosen

- **Dokument-Tab:** Rechtsklick für **In den anderen Bereich verschieben**, **Im Dateibaum anzeigen**, **Relativen Pfad kopieren** oder **Andere Tabs schließen**.
- **Kompilieren:** Rechtsklick auf die Schaltfläche oder Klick auf den Pfeil für **Vollständigen Neuaufbau erzwingen** (`latexmk -g`), **Build-Protokoll anzeigen** und **Kompilierdiagnose**, einen Bereich unten im Dokument. **Automatisch kompilieren** dort gilt nur für dieses Dokument; ebenso **Jede Änderung prüfen** beim Pfeil der Schaltfläche für Änderungen.
- **Seitenzahl:** Rechtsklick auf das Seitenfeld für **Aktuelle Seitenzahl kopieren** oder **Seite als Bild kopieren** (die ganze Seite, nicht nur den sichtbaren Teil).
- **Einen Compilerfehler zu einem Entwurf hinzufügen:** Öffnen Sie **Kompilierdiagnose**, klicken Sie mit rechts auf den Fehler und wählen Sie **Fehler zum Chat-Entwurf hinzufügen**. Sind mehrere Agenten sichtbar, wählen Sie einen aus. Der Fehler wird an den Entwurf dieses Agenten angehängt; vorhandener Text, Notizen und Bilder bleiben, und gesendet wird erst, wenn Sie **Senden** drücken.

## Tastenkürzel

| macOS | Windows / Linux | Wo | Wirkung |
| --- | --- | --- | --- |
| ⌘⌃J (Cmd+Control+J) | Ctrl+Alt+J | TeX-, PDF- und Markdown-Ansichten | Zwischen Quelltext und Vorschau springen |
| ⌘⌃J (Cmd+Control+J) | Ctrl+Alt+J | Ein fokussiertes Wort eines Notiz-Zitats | Den Code an diesem Wort direkt bearbeiten (wie Rechtsklick darauf) |
| ⌘⌃J (Cmd+Control+J) | Ctrl+Alt+J | Das Wort unter dem Zeiger in einem Notiz-Zitat | Den Code an diesem Wort direkt bearbeiten, auch wenn das Eingabefeld den Fokus hat |
| ⌘⌃A / ⌘⌃S (Cmd+Control+A / S) | Alt+Shift+A / S | Dokument-Tabs, oder Entwurfs-Tabs, wenn der Agentenbereich den Fokus hat | Vorheriger / nächster Tab |
| ⌘⌃⌥A / ⌘⌃⌥S (Cmd+Control+Option+A / S) | Alt+Shift+1 / 2 | Agentenbereich | Vorheriger / nächster Unterhaltungs-Tab (auch Strg+Tab / Strg+Shift+Tab, wenn die Unterhaltung den Fokus hat) |
| ⌘T / ⌘⇧T (Cmd+T / Cmd+Shift+T) | Strg+T / Strg+Shift+T | Überall (der Agentenbereich öffnet sich bei Bedarf); in der Desktop-App, da Browser diese Tasten belegen | Neuer Entwurfs-Tab / zuletzt geschlossenen Entwurf wieder öffnen |
| ⌘⌃M (Cmd+Control+M) | Alt+Shift+M | Geöffnete Notiz, sonst der Prompt des aktuellen Agentenbereichs (bei Agenten, die zuhören können: Codex und Antigravity) | Aufnahme starten / beenden |
| ⌘⌃X / ⌘⌃C / ⌘⌃V (Cmd+Control+X / C / V) | Alt+Shift+X / C / V | TeX-, Markdown- und HTML-Tabs | Quelltext / Vorschau / geteilte Ansicht zeigen |
| ⌘⌃Z (Cmd+Control+Z) | Alt+Shift+Z | Chatverlauf und Dokument-Reader | Mit der Rückkehrposition tauschen |
| ⌘⌃E (Cmd+Control+E) | Alt+Shift+E | Dokumentbereich | Dokument-Vollbild ein/aus |
| ⌘⌃R (Cmd+Control+R) | Alt+Shift+R | Dokumentbereich | Fokusmodus ein/aus |
| ↑ | ↑ | Leeres Chat-Eingabefeld | Die letzte in dieser Unterhaltung gesendete Eingabe zurückholen |
| Tab | Tab | Chat-Eingabefeld mit Vorschlag | Den vorgeschlagenen nächsten Text übernehmen |
| ⌘-Klick | Ctrl+Klick | Kompiliertes PDF | Inverses SyncTeX: Quelltext zu einer Stelle anzeigen |
| ⌘F | Ctrl+F | PDF-, TeX- und Markdown-Ansichten | Suchen |
| ⌘S | Ctrl+S | TeX- und Markdown-Quelltext | Fokussierten Quelltext-Editor speichern |
| Esc | Esc | Notiz-Popups, Gesten | Notiz-Popup ausblenden; laufende Geste abbrechen |

**Ausführliches Beispiel für ⌘⌃J / Ctrl+Alt+J.**

1. Setzen Sie in der TeX-Ansicht eines Dokuments den Cursor in einen Satz und drücken Sie ⌘⌃J (Ctrl+Alt+J). Die Ansicht wechselt bei Bedarf zu **Geteilt**, und der Satz wird im kompilierten PDF hervorgehoben.
2. Wählen Sie im PDF einige Wörter eines Abschnitts aus und drücken Sie das Kürzel erneut: Der Quelltext öffnet sich an dieser Stelle.
3. In einer Markdown-Datei springt dasselbe Kürzel vom Cursor im Quelltext zum passenden Block der Vorschau und von einer Auswahl in der Vorschau zurück zum Quelltext.

Sie können dieses Kürzel unter **Einstellungen → Tastenkürzel und Gesten → Tastenkürzel** neu belegen; die Seite warnt vor Konflikten und bietet **Standard wiederherstellen**.

# WebAiTeX : souris, pavé tactile et clavier

**Langues :** [English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md) · [Русский](ru.md)

Ce guide décrit les **valeurs par défaut de l’installation**. Pour voir ou modifier les associations actives, ouvrez **Paramètres → Raccourcis et gestes**. Cette page affiche toujours les associations en vigueur, et **Rétablir les gestes par défaut** ramène celles décrites ici.

## Où cliquer

| Où | Clic gauche | Clic droit |
| --- | --- | --- |
| PDF ou aperçu Markdown en mode **Pointeur** | Lire, suivre les liens, sélectionner du texte | Écrire une Note aussitôt : dans un texte sélectionné, elle cite la sélection ; ailleurs, elle insère une Note à cet endroit (le clic du milieu fait de même) |
| Source TeX ou Markdown en **Édition normale** | Placer le curseur, sélectionner du texte | Le menu du navigateur. Les Notes du source utilisent le bouton du milieu et **Maj** (voir plus bas) |
| Citation bleue d’une Note dépliée | Sélectionner et copier. Sur un PDF compilé, la citation est le source TeX, réduit à la sélection : faites glisser vers l’intérieur les poignées à ses extrémités pour envoyer moins, ou appuyez sur l’une pour voir le texte autour et faites-la glisser vers l’extérieur pour envoyer plus ; **⟲ Réinitialiser** la rétablit. | Modifier le code sur place au mot sous le pointeur (laissez le pointeur un instant sur un mot pour le voir) |
| Ailleurs dans une Note dépliée | Chaque partie garde son action ; la partie vide de l’en-tête replie la carte ou masque la fenêtre | Rien de particulier : un clic droit ne replie jamais une Note |
| Bouton **Envoyer** du chat | Envoyer le brouillon (chevron : options d’envoi) | Ouvrir les options d’envoi |
| Sélecteur de modèle du chat | Modèle, effort et vitesse | Liste complète des modèles |
| Conversation de l’historique | Continuer la conversation | **Épingler**, **Renommer**, **Copier la commande de reprise**, **Ouvrir le dépôt correspondant**, **Masquer la conversation** |
| Fichier de l’arborescence | L’ouvrir | Nouveau, renommer, supprimer, **Télécharger sur l’appareil** |
| Onglet de document | Afficher l’onglet | **Déplacer vers l’autre volet**, **Afficher dans l’arborescence**, **Copier le chemin relatif**, **Fermer les autres onglets** |
| Bouton **Compiler** | Compiler (chevron : menu de compilation) | **Compilation automatique**, **Forcer une recompilation complète**, **Voir le journal de compilation**, **Diagnostic de compilation** |
| Champ du numéro de page | Saisir une page puis Entrée | **Copier le numéro de page**, **Copier la page en image** |
| Diagnostic de compilation | Aller à la ligne source | **Copier l’erreur**, **Ajouter l’erreur au brouillon** |
| Rangée d’icônes de la barre latérale | Changer de panneau ; glisser une icône pour réordonner ; glisser un espace vide de l’autre côté pour échanger la barre latérale et le document | **Disposition des icônes du panneau** |

**Clic ou glissement ?** Un appui devient un glissement seulement après un déplacement d’environ 5 pixels ; en deçà, c’est un clic. Un glissement avec le bouton droit n’ouvre jamais de menu en plus.

**Pavé tactile.** Un clic secondaire (clic à deux doigts, ou Contrôle-clic sur Mac) compte partout dans ce guide comme un clic droit. Un pavé tactile n’a pas de bouton du milieu ni de glissement droit commode : utilisez **Maj + clic gauche** pour une Note à un point ou sur une sélection, **Maj + glissement gauche** pour citer du texte et, dans le PDF, **Espace + glissement gauche** pour un rectangle.

**Molette sur la rangée d’icônes.** Quand les icônes de la barre latérale ne tiennent pas, une barre de défilement apparaît dessous ; la molette vers le bas au-dessus de la rangée montre les icônes de droite, vers le haut elle ramène celles de gauche.

## Gestes de Note par défaut

Ces réglages par défaut s’appliquent en mode **Pointeur** de l’aperçu PDF ou Markdown et en **Édition normale** du source.

| Action | Aperçu, souris seule | Source, souris seule | Clavier avec le bouton gauche |
| --- | --- | --- | --- |
| Clic ordinaire | Clic gauche pour lire ou suivre un lien | Clic gauche pour placer le curseur | Aucune touche |
| Sélectionner du texte | Glissement gauche | Glissement gauche | Aucune touche |
| Sélectionner un mot | Double clic gauche sur le texte | Double clic gauche sur un mot (le texte identique visible est surligné) | Aucune touche ; un double-clic n’ouvre jamais de Note |
| Insérer une Note à un point | Clic du milieu ou clic droit hors de la sélection | Clic du milieu hors de la sélection | **Maj + clic gauche** au point, dans les deux volets |
| Citer une sélection existante | Clic du milieu ou clic droit dans la sélection | Clic du milieu dans la sélection | **Maj + clic gauche** dans la sélection, dans les deux volets |
| Citer une nouvelle plage | Glissement du milieu sur le texte | Glissement du milieu sur le texte | **Maj + glissement gauche**, dans les deux volets |
| Dessiner une Note rectangulaire | Glissement droit | Pas d’outil rectangle | **Espace + glissement gauche** dans le PDF |

Le clic **Créer une Note** de l’aperçu est par défaut **Clic droit et du milieu**. Dans les Paramètres, vous pouvez choisir **Clic droit** ou **Clic du milieu** seul ; l’un comme l’autre ouvre aussitôt la Note, champ de saisie actif — sans menu intermédiaire. Un bouton qu’aucun geste n’utilise garde son comportement habituel. Un double-clic sélectionne toujours un mot. Désactivez **Maj + clic gauche** sur les lignes **Créer une Note** et **Note au clic** si vous préférez que Maj-clic étende la sélection.

Les modes explicites de la barre d’outils fonctionnent aussi avec le seul bouton gauche : en **Note de texte** (PDF) et **Écrire une Note** (source), cliquez pour insérer ou glissez pour citer ; en **Note rectangulaire** (PDF), cliquez pour insérer ou glissez pour tracer un rectangle. En vue **Fractionné**, le volet où le geste commence décide de son effet.

Survolez un bouton un instant : son info-bulle indique l’action du clic gauche et celle du clic droit.

## Tâches pratiques

### Citer une phrase ou encadrer une équation dans le PDF ou l’aperçu Markdown

Restez en mode **Pointeur**.

1. **Citer une phrase :** glissez dessus avec le bouton du milieu, ou maintenez **Maj** et glissez avec le bouton gauche. Le texte se surligne au fur et à mesure ; relâchez pour ouvrir sa Note. Pour citer un texte déjà sélectionné, faites un clic droit, un clic du milieu ou **Maj + clic gauche** dedans ; hors sélection, le même clic insère une Note à cet endroit.
2. **Encadrer une équation :** tracez un cadre avec le bouton droit, ou maintenez **Espace** et glissez avec le bouton gauche. Le rectangle suit le pointeur ; relâchez pour ouvrir sa Note. Maintenir Espace ne fait pas défiler la page. Sur un PDF compilé, sa citation est le source TeX des mots dans le rectangle, réduit de la même façon que celle d’une Note de texte.
3. **La touche peut venir après.** Commencez un glissement gauche ordinaire de A à B, puis appuyez sur **Maj** : le texte de A à B se surligne aussitôt, même si le pointeur ne bouge plus. Avec **Espace**, c’est le rectangle A–B qui apparaît. Une fois le geste lancé, relâcher la touche en avance ne l’annule pas.
4. **Annulez** avec **Échap** avant de relâcher le bouton. Rien n’est créé.

Les modes **Note de texte** et **Note rectangulaire** de la barre d’outils fonctionnent comme avant ; les raccourcis évitent simplement de changer de mode. En vue **Fractionné**, le geste s’applique au volet où le glissement commence.

### Écrire une Note dans une source TeX ou Markdown

Restez en **Édition normale**. Ici, le bouton droit appartient au navigateur (son menu, les suggestions d’orthographe) ; les Notes du source utilisent donc le bouton du milieu et **Maj** :

- **Glissement du milieu** (molette enfoncée) ou **Maj + glissement gauche** sur du texte : la plage se surligne, et relâcher ouvre une Note qui la cite.
- **Clic du milieu** ou **Maj + clic gauche dans une sélection** : la sélection reste et une Note qui la cite s’ouvre.
- **Clic du milieu** ou **Maj + clic gauche ailleurs** : une Note d’insertion s’ouvre à cette ligne et cette colonne, même si autre chose est sélectionné.
- Le **double clic gauche** sélectionne un mot et surligne ses autres occurrences visibles, comme d’habitude. Il n’ouvre jamais de Note.

En vue **Fractionné**, le côté source utilise ces gestes et le côté PDF ou aperçu utilise les gestes d’aperçu ci-dessus.

### Modifier la source depuis une Note, ou ranger la Note

- **Clic droit sur un mot** de la citation bleue, ou clic sur le crayon (**Modifier le code**) dans l’en-tête de la Note : la citation devient un éditeur du fichier TeX lui-même, le curseur à ce mot. Ce que vous tapez apparaît aussitôt dans l’onglet TeX, et inversement ; ⌘Z (Ctrl+Z) annule dans les deux, et **Échap** termine la modification. Laissez le pointeur un instant sur un mot et une info-bulle indique les deux façons ; tant que le pointeur est sur un mot, ⌘⌃J (Ctrl+Alt+J) fait de même, même si le curseur est encore dans la zone de saisie. Au clavier, appuyez sur **Tab** jusqu’à ce qu’un mot de la citation ait le focus, passez d’un mot à l’autre avec **←** et **→**, puis appuyez sur ⌘⌃J (Ctrl+Alt+J).
- **Glisser avec le bouton gauche** dans la citation bleue sélectionne du texte à copier.
- **Cliquez sur l’en-tête** d’une Note dépliée (sa partie vide s’assombrit sous le pointeur) pour replier la carte du chat ou masquer la fenêtre PDF ; cliquez sur une carte repliée pour la déplier. Dans le PDF, appuyer sur n’importe quel bouton de la souris sur la page hors de la fenêtre ouverte la masque aussi, et ce même appui sélectionne, glisse, suit un lien ou ouvre une autre Note comme d’habitude. Votre question et vos images sont conservées et reviennent à la réouverture. Un clic droit dans une Note ne la replie jamais.

### Relire les modifications d’un agent

En mode **Relecture**, **Autres modifications** présente toutes les modifications de la série sous forme de cartes dans une seule liste : faites défiler pour les parcourir et cliquez sur l’en-tête d’une carte (son numéro ou un espace vide) pour la replier ou la déplier. Sur une modification en attente, cliquez n’importe où sur l’extrait rouge **Avant** pour la rejeter ou sur l’extrait vert **Après** pour l’accepter ; la ligne s’assombrit sous le pointeur. Les boutons ✓ et × de l’en-tête font de même, et le lien du fichier ouvre la source.

### Chat, historique, fichiers et barre d’outils

- **Options d’envoi :** clic droit n’importe où sur **Envoyer** (ou clic sur son chevron) pour **Prévisualiser et modifier le message**, **Objectif ›** (définir, modifier ou effacer l’objectif de l’agent), **Réglages des notifications de tâche…** (pendant une tâche) et **Supprimer le brouillon actuel** ; avec plusieurs brouillons, aussi **Fusionner dans un autre brouillon**. Ouvrir le menu n’envoie jamais rien.
- **Liste complète des modèles :** clic droit sur le sélecteur de modèle compact sous la zone de saisie.
- **Les fenêtres de Note** n’ont pas de boutons d’envoi : **Entrée** dans une fenêtre insère un saut de ligne. Choisir **Note de texte** ou **Note rectangulaire**, ou commencer une Note dans un document, ouvre l’agent visible le plus à gauche de la rangée d’icônes si aucun panneau d’agent n’est ouvert ; la Note s’envoie depuis sa zone de saisie à gauche.
- **Pendant qu’un agent travaille :** **Envoyer** (ou Entrée) met le message en file : il apparaît au-dessus de la zone de saisie comme **En file**, et la zone se vide. Quand la réponse se termine, les messages en file partent dans l’ordre, un par tour. **Orienter** livre aussitôt un message en file à la réponse en cours, pour que l’agent l’utilise en continuant son travail.
- **Touches de la zone de saisie :** **↑** dans la zone vide rappelle votre dernière invite de cette conversation pour la modifier. Une suggestion de message suivant, en gris clair, ne s’accepte qu’avec **Tab** ; un clic dessus place simplement le curseur pour taper ou coller.
- **Nouveau dépôt avec un agent :** ouvrir Codex, Claude Code ou Antigravity depuis l’écran **Dépôts**, ou **Créer avec un agent**, remplit la zone de saisie avec une demande modifiable qui contient les modèles `.gitignore` et `.latexmkrc`. Rien n’est envoyé avant que vous appuyiez sur **Envoyer**.
- **Onglets de conversation :** les conversations ouvertes sont des onglets en haut du panneau de l’agent ; double-clic ou **F2** pour renommer, clic droit pour le même menu que l’historique, et **＋** démarre une nouvelle conversation, dont la page vide liste l’historique récent.
- **Historique :** sur la page d’une nouvelle conversation, clic droit sur une ligne pour **Épingler**, **Renommer**, **Copier la commande de reprise**, **Ouvrir le dépôt correspondant** ou **Masquer la conversation**. **Masquées** liste les conversations masquées avec **Restaurer**.
- **Télécharger un fichier :** clic droit dessus dans l’arborescence, puis **Télécharger sur l’appareil**. Le menu **…** d’un document ouvert propose **Télécharger la source** et **Télécharger le PDF**.
- **Disposition de la barre :** faites glisser une icône pour la réordonner, ou déposez-la sur **Masquer de la barre**. Clic droit sur la rangée d’icônes pour **Disposition des icônes du panneau**.

### Onglets, compilations, pages et diagnostics

- **Onglet de document :** clic droit pour **Déplacer vers l’autre volet**, **Afficher dans l’arborescence**, **Copier le chemin relatif** ou **Fermer les autres onglets**.
- **Compiler :** clic droit sur le bouton, ou clic sur son chevron, pour **Forcer une recompilation complète** (`latexmk -g`), **Voir le journal de compilation** et **Diagnostic de compilation**, un panneau au bas du document. **Compilation automatique** n’y change que ce document ; de même **Examiner chaque modification** au chevron du bouton des modifications.
- **Numéro de page :** clic droit sur le champ de page pour **Copier le numéro de page** ou **Copier la page en image** (la page entière, pas seulement la partie visible).
- **Ajouter une erreur de compilation à un brouillon :** ouvrez **Diagnostic de compilation**, faites un clic droit sur l’erreur et choisissez **Ajouter l’erreur au brouillon**. Si plusieurs agents sont visibles, choisissez lequel. L’erreur est ajoutée à la fin du brouillon de cet agent ; le texte, les Notes et les images existants restent, et rien n’est envoyé avant que vous cliquiez sur **Envoyer**.

## Raccourcis clavier

| macOS | Windows / Linux | Où | Effet |
| --- | --- | --- | --- |
| ⌘⌃J (Cmd+Control+J) | Ctrl+Alt+J | Vues TeX, PDF et Markdown | Passer de la source à l’aperçu et inversement |
| ⌘⌃J (Cmd+Control+J) | Ctrl+Alt+J | Un mot d’une citation de Note ayant le focus | Modifier le code sur place à ce mot (comme un clic droit dessus) |
| ⌘⌃J (Cmd+Control+J) | Ctrl+Alt+J | Le mot sous le pointeur dans une citation de Note | Modifier le code sur place à ce mot, même si la zone de saisie a le focus |
| ⌘⌃A / ⌘⌃S (Cmd+Control+A / S) | Alt+Maj+A / S | Onglets de documents, ou onglets de brouillons quand le panneau de l’agent a le focus | Onglet précédent / suivant |
| ⌘⌃⌥A / ⌘⌃⌥S (Cmd+Control+Option+A / S) | Alt+Maj+1 / 2 | Panneau de l’agent | Onglet de conversation précédent / suivant (aussi Ctrl+Tab / Ctrl+Maj+Tab quand la conversation a le focus) |
| ⌘T / ⌘⇧T (Cmd+T / Cmd+Maj+T) | Ctrl+T / Ctrl+Maj+T | Partout (le panneau de l’agent s’ouvre si besoin) ; dans l’application de bureau, les navigateurs gardant ces touches | Nouvel onglet de brouillon / rouvrir le dernier brouillon fermé |
| ⌘⌃M (Cmd+Control+M) | Alt+Maj+M | La Note ouverte, sinon le prompt du panneau d’agent actuel (agents qui peuvent écouter : Codex et Antigravity) | Commencer / terminer un enregistrement |
| ⌘⌃X / ⌘⌃C / ⌘⌃V (Cmd+Control+X / C / V) | Alt+Maj+X / C / V | Onglets TeX, Markdown et HTML | Afficher la source / l’aperçu / la vue fractionnée |
| ⌘⌃Z (Cmd+Control+Z) | Alt+Maj+Z | Historique du chat et lecteurs de documents | Échanger avec la position de retour |
| ⌘⌃E (Cmd+Control+E) | Alt+Maj+E | Espace des documents | Activer / quitter le plein écran du document |
| ⌘⌃R (Cmd+Control+R) | Alt+Maj+R | Espace des documents | Activer / quitter le mode Focus |
| ↑ | ↑ | Zone de saisie vide du chat | Rappeler la dernière invite envoyée dans cette conversation |
| Tab | Tab | Zone de saisie affichant une suggestion | Accepter le message suivant suggéré |
| ⌘-clic | Ctrl+clic | PDF compilé | SyncTeX inverse : afficher la source d’un point |
| ⌘F | Ctrl+F | Vues PDF, TeX et Markdown | Rechercher |
| ⌘S | Ctrl+S | Source TeX et Markdown | Enregistrer l’éditeur source actif |
| Échap | Échap | Fenêtres de Note, gestes | Masquer la fenêtre de Note ; annuler un geste en cours |

**Exemple détaillé de ⌘⌃J / Ctrl+Alt+J.**

1. Dans la vue TeX d’un document, placez le curseur dans une phrase et appuyez sur ⌘⌃J (Ctrl+Alt+J). La vue passe en **Fractionné** si nécessaire et la phrase est surlignée dans le PDF compilé.
2. Dans le PDF, sélectionnez quelques mots d’un passage et appuyez de nouveau sur le raccourci : la source s’ouvre à ce passage.
3. Dans un fichier Markdown, le même raccourci passe du curseur de la source au bloc correspondant de l’aperçu, et d’une sélection dans l’aperçu à la source.

Vous pouvez réassocier ce raccourci dans **Paramètres → Raccourcis et gestes → Raccourcis clavier** ; la page signale les conflits et propose **Rétablir la valeur par défaut**.

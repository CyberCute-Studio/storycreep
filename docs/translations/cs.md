# Czech translation: style and glossary

This is the guide for the Czech catalogs (PRD FR-I18N-03): `web/shared/i18n/cs.json`, the web app's and the public site's, `server/internal/i18n/catalog/cs.json`, and `godot/addons/storycreep/editor/i18n/cs.json`, and for the Czech pages of the documentation, `web/site/src/content/docs-cs` (PRD FR-PUB-08). [`CONTRIBUTING.md`](../../CONTRIBUTING.md#strings-and-translations) says how the catalogs work and how a translation is checked; this page says how the Czech should read. Follow it so that the tool speaks with one voice, and add to the glossary when you settle a new term, in the same change.

## Voice

- Address the user formally, with *vy*, written in lowercase: „Změny uložíte tlačítkem Uložit.“, „Odkaz platí 7 dní.“
- Name an action by its infinitive: a button, a menu item, a command, or a link that does something. *Save the board* is „Uložit tabuli“, *Delete…* is „Smazat…“, *Go to your projects* is „Přejít na vaše projekty“.
- A status that reports what happened is a short neuter participle or a sentence: *Saved.* is „Uloženo.“, *Comment posted.* is „Komentář byl odeslán.“
- Where the reader is the subject of a verb in the past tense, use the plural, which needs no gender: „Byli jste pozváni…“, „Pokud jste o to nežádali…“. Where another person is, whose gender a message cannot know, prefer a noun: „Komentář uživatele {name}“ rather than „{name} komentoval(a)“.
- A heading, a title, a label, and a column's name start with a capital letter, and every other word is lowercase but for names: *Board settings* is „Nastavení tabule“, *Saved play states* is „Uložené stavy hry“.
- Keep it short. Czech runs longer than English, and a button or a tab that no longer fits breaks the layout, which the screenshot suite (`web/app/e2e/layout-cs.spec.ts`) fails on. Prefer the shorter of two good wordings.
- A page of the documentation names each control of the tool and of the addon in bold, as their Czech catalogs write it, so that a reader finds what the page says: „zvolte **Vytvořit tabuli**“. The Godot editor's own menus keep the English names that Godot gives them, as **Project → Project Settings → Plugins**, and the page says so. What a page keeps in English, as those menus and the titles of the English pages and sections that it links to, it marks as English, as `**<span lang="en">Project → Project Settings → Plugins</span>**`, so that a screen reader reads it in English.

## Form

- Keep every argument, as `{name}`, exactly as it is, and use every argument of the English message: a translation that drops `{url}` from an email sends an email without its link, and the catalogs' tests fail on it.
- Keep the option keys of a `select` (`owner`, `admin`, `other`, …) and translate only the text inside them.
- Write a plural with the Czech categories: `one` (1), `few` (2–4), and `other` (0, 5 and more), as `{count, plural, one {# tabule} few {# tabule} other {# tabulí}}`. `other` is required. Add `many`, the category of a decimal number such as 1,5, only where the number can have decimals; without it, such a number takes `other`. `#` is the number, formatted the Czech way, as 1 200.
- Use only what the English message uses: the server and the addon format a subset of ICU MessageFormat, with no dates, times, or number styles of their own (`server/internal/i18n/messageformat.go`).
- Quote with „…“ and write *…* as one character, as the English does. Write plain spaces; do not add non-breaking spaces.
- Keep `\n` where the English has it, as in the emails, and the text's paragraphs with it. An email opens with „Dobrý den,“ and a blank line.
- A name that a message inserts, as `{name}` or `{board}`, cannot be declined. Put a noun before it that takes the case, as „projekt {name}“, „na tabuli {board}“, „uzel {node}“, or quote it after a verb, as „Přejmenovat „{name}““, or use a colon, as „Typ komponenty: {type}“.
- Write *e-mail* with its hyphen: „e-mailová adresa“, „Poslat e-mail“.
- Do not translate names and codes: Storycreep, Godot, PostgreSQL, SMTP, STARTTLS, S3, JSON, CSV, API, URL, HTTP, HTTPS, TLS, BCP 47, ICU, ID, and the names of keys, as Ctrl, Cmd, Shift, Alt, Enter, Esc, Backspace, Tab. Do not decline Storycreep: „v aplikaci Storycreep“, „účet Storycreep“.

## Glossary

The terms of the narrative model, then of the rest of the tool, as each is written in the singular, with its gender (m, f, n) where it is not plain from the ending.

| English | Czech | Notes |
| --- | --- | --- |
| workspace | pracovní prostor (m) | |
| project | projekt | |
| board | tabule (f) | *3 tabule*, *5 tabulí*, *na tabuli* |
| canvas | plátno | the surface that a board's nodes are drawn on |
| node | uzel (m) | *uzlu*, *uzly*, *uzlů* |
| connection | spojení (n) | |
| annotation (of a canvas) | anotace | a group frame or a note |
| group frame | rámec (m) | *frame*: rámec, its *label*: popisek |
| note (on a canvas) | poznámka (f) | |
| output | výstup | *branch output*: výstup větvení |
| input | vstup | |
| entry (of a board or of the project) | vstupní uzel, vstup | *Make it the board's entry*: Nastavit jako vstup tabule |
| dialogue | dialog | the node type |
| narration | vyprávění | the node type |
| choice | volba | |
| branch | větvení | the node type |
| jumper | skok | the node type that leads to another board or node |
| target | cíl | |
| flow | tok | |
| condition | podmínka | |
| script | skript | |
| expression | výraz | |
| variable | proměnná | *global variable*: globální proměnná |
| key (of a variable, a component) | klíč | |
| component | komponenta | |
| component type | typ komponenty | Character: postava, Faction: frakce, Item: předmět, Location: místo, Custom: vlastní |
| attribute | atribut | *attribute definition*: definice atributu |
| quest | quest (m) | *questy*, *questů*; what a player sets out to do |
| task (of a quest) | úkol | |
| folder | složka | |
| tag | štítek | |
| label (of a connection) | popisek | |
| speaker | mluvčí | |
| cover image | titulní obrázek | |
| asset | soubor | an uploaded image or file; *assets*: soubory |
| comment | komentář | *reply*: odpověď, *thread*: vlákno, *mention*: zmínka, *resolve*: vyřešit |
| draft | koncept | the project as it is edited, before it is published |
| snapshot | snímek | |
| release | vydání (n) | *publish a release*: publikovat vydání |
| publish | publikovat | |
| version | verze | |
| changelog note | poznámka k vydání | |
| compare, diff | porovnat, porovnání | |
| play mode | režim hraní | *play*: hrát, *play from here*: hrát odsud |
| play state | stav hry | *saved play states*: uložené stavy hry |
| validation | kontrola | *issue*: problém, *error*: chyba, *warning*: varování, *info*: informace |
| dependency | závislost | *depends on*: závisí na, *reads*: čte, *writes*: zapisuje |
| trash | koš | *restore*: obnovit, *delete for good*: smazat natrvalo |
| archive (a project) | archivovat | |
| undo, redo | zpět, znovu | the commands: Zpět, Znovu |
| copy, cut, paste, duplicate | kopírovat, vyjmout, vložit, duplikovat | |
| inspector | inspektor | |
| minimap | minimapa | |
| command palette | paleta příkazů | |
| keyboard shortcuts | klávesové zkratky | |
| search | hledat, vyhledávání | |
| offline | offline | *available offline*: dostupné offline, *offline storage*: offline úložiště |
| keep on this device | ponechat v tomto zařízení | |
| review (of changes made offline) | kontrola | *needs your review*: čeká na vaši kontrolu |
| conflict | konflikt | *keep mine*: ponechat moje, *keep theirs*: ponechat jejich |
| account | účet | |
| sign in, sign out | přihlásit se, odhlásit se | |
| create an account, register | vytvořit účet, zaregistrovat se | |
| password | heslo | |
| two-factor authentication | dvoufázové ověření (n) | *authenticator app*: ověřovací aplikace, *code*: kód, *recovery code*: záložní kód, *security* (the account's page): zabezpečení |
| email (the message) | e-mail | |
| email address | e-mailová adresa | |
| session | relace | |
| API token | token API | *scope*: oprávnění, *revoke*: zneplatnit |
| invitation | pozvánka | *invite*: pozvat, *revoke an invitation*: zrušit pozvánku |
| member | člen | |
| role | role | Owner: vlastník, Admin: správce, Editor: editor, Commenter: komentátor, Viewer: čtenář, Guest: host |
| ownership (of a workspace) | vlastnictví | *transfer ownership*: převést vlastnictví, *hand over*: předat |
| instance | instance | *instance admin*: správce instance |
| setup | nastavení instance | *setup code*: kód nastavení |
| settings | nastavení | |
| notification | oznámení | |
| background job | úloha na pozadí | *job*: úloha, *queue*: fronta, *retry*: zkusit znovu |
| audit log | protokol auditu | *entry*: záznam, *filters*: filtry |
| retention | uchovávání | |
| usage, limit, quota, plan | využití, limit, kvóta, tarif | |
| export, import | export, import | the verbs: exportovat, importovat |
| backup, restore (of an instance) | záloha, obnova | |
| error console | konzole chyb | |
| statistics | statistiky | *word count*: počet slov |
| slug | slug | the name of a workspace or a project in its address |
| Godot dock | panel | |
| pull (a release into a game) | stáhnout | |
| apply | použít | |
| roll back | vrátit zpět | |
| repair | opravit | |
| colour names | modrá, zelená, šedá, oranžová, růžová, fialová, červená, žlutá, tyrkysová | feminine, after *barva* |
| script view (a board read as a screenplay) | scénář | a node's script is still *skript* |
| on enter, on exit, on traverse (a node's scripts) | při vstupu, při opuštění, při průchodu | *skript při opuštění uzlu {node}* |
| element (a dialogue or narration node) | prvek | |
| ending, dead end | konec, slepá ulička | |
| if, else if, else (a branch's outputs) | pokud, jinak pokud, jinak | |
| runtime error, strict mode | chyba za běhu, přísný režim | |
| finding (of validation) | zjištění | *mute*: ztlumit, *unmute*: zrušit ztlumení |
| gated (by conditions) | podmíněný | *Why is this gated?*: Čím je to podmíněno? |
| path (of the flow) | cesta | |
| scope (of a variable) | rozsah | the scope of a token is *oprávnění* |
| default value | výchozí hodnota | |
| true, false (in words, as plain language shows an expression) | pravda, nepravda | in a field that takes a value, `true` and `false` stay, as the expression language writes them |
| another board (a board that the page does not know) | (jiná tabule) | in parentheses, as it follows *na tabuli* and the like |
| zoom in, zoom out, fit to content | přiblížit, oddálit, zobrazit vše | |
| pan, select (the canvas's modes) | posun, výběr | *pan* the view: posunout |
| snap to grid | přichytit k mřížce | |
| tidy (a board, or the selection) | uspořádat | the canvas's automatic layout, not *align* (zarovnat) |
| clipboard, menu, tab | schránka, nabídka, karta | |
| dialog (a window) | dialogové okno | not *dialog*, which is the node type |
| Restart, Reset, Step back (play mode) | Restartovat, Resetovat, Krok zpět | |
| Added, Modified, Moved, Removed, Position only (kinds of change) | Přidáno, Změněno, Přesunuto, Odebráno, Jen poloha | |
| suspend, lift a suspension | pozastavit, zrušit pozastavení | |
| grace period | ochranná lhůta | |
| capability (of an instance) | schopnost | |
| display name | zobrazované jméno | |
| addon | doplněk | *the Godot addon*: doplněk pro Godot |
| working draft (the addon's pull of a draft) | pracovní koncept | |
| cache | mezipaměť | |
| pin, unpin (a release, in the addon) | připnout, odepnout | |
| Review changes, Validate (the addon's buttons) | Prohlédnout změny, Zkontrolovat | two verbs, so the two actions stay apart |
| apply (as a noun), recovery (of an apply) | použití, obnova | |
| modified locally, changed by hand | místně upraven, ručně změněn | |
| line (of dialogue) | replika | |
| rich text | formátovaný text | |
| runtime (the addon's, a game's) | běhové prostředí | *runtime attribute*: běhový atribut |
| self-hosting, self-host | vlastní provoz, provozovat u sebe | *self-hosted instance*: instance na vlastním serveru |
| hosted service | hostovaná služba | |
| deprecated (of a part of the API) | zastaralý | *deprecate*: označit za zastaralé |
| minor release | vedlejší vydání (n) | 0.3 after 0.2 |
| changelog (the page) | seznam změn | a release's note is *poznámka k vydání* |
| feed (of the changelog), subscribe | kanál (m), odebírat | *the Atom feed*: kanál Atom; *a feed reader*: čtečka kanálů |
| documentation, docs | dokumentace | |
| features (the page) | funkce | |
| reference (of the documentation) | reference | *the REST API's reference*: reference REST API |
| template (a legal page) | šablona | |
| development (the version of the docs) | ve vývoji | |

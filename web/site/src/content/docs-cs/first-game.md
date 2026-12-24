---
title: Vaše první hra
description: Tutoriál od úplného začátku až k běžící scéně v Godotu. Napište krátký příběh s volbou, kterou si hráč musí zasloužit, publikujte ho, stáhněte ho do nového projektu v Godotu, sestavte scénu, která ho hraje, a příběh změňte.
---

Tento tutoriál vás provede od úplného začátku až k malé hře, která běží v Godotu. Ve Storycreep napíšete krátký příběh o převozu, který stojí víc mincí, než kolik má hráč, publikujete ho, stáhnete do nového projektu v Godotu a sestavíte scénu, která ukazuje jeho repliky a nabízí volby. Nakonec příběh změníte a hra se změní s ním. Tutoriál uvádí každý krok a nečeká, že znáte Storycreep nebo Godot.

Chcete-li se nejdřív rozhlédnout, aniž byste cokoli instalovali, otevřete [ukázku](/docs/getting-started#vyzkoušení-ukázky), která nepotřebuje účet. Ovládací prvky nástroje a doplňku uvádí tato stránka česky a ovládací prvky Godotu samotného anglicky. Doplněk ale mluví jazykem editoru Godot: v anglickém editoru mají jeho ovládací prvky názvy, které uvádí anglická verze této stránky, a v českém editoru jsou česky i ovládací prvky Godotu.

## Co potřebujete

- Storycreep, který běží na vašem počítači a ve kterém jste přihlášeni: k tomu vede pět kroků části [Spuštění Storycreep](/docs/getting-started#spuštění-storycreep). Poslouží i instance, kterou provozuje někdo jiný, pokud na ní smíte vytvořit projekt: níže pak místo `http://localhost:7777` používejte její adresu.
- Godot ve verzi 4.3 až 4.7, který si stáhnete z [godotengine.org](https://godotengine.org/download). Stačí standardní verze bez .NET.

## Vytvoření projektu

1. Na stránce **Projekty** svého pracovního prostoru zvolte **Nový projekt**, jako **Název** zadejte `Noční přívoz` a zvolte **Vytvořit projekt**, čímž se projekt i otevře.
2. V navigaci projektu zvolte **Typy komponent** a pak **Nový typ**. Jako **Název** zadejte `Postava` a zvolte **Vytvořit typ**.
3. Zvolte **Komponenty** a pak **Nová komponenta**. Jako **Název** zadejte `Mira`, jako **Typ** zvolte `Postava` a zvolte **Vytvořit komponentu**. Mira řídí přívoz a v příběhu mluví.
4. Zvolte **Proměnné** a pak **Nová proměnná**. Jako **Klíč** zadejte `coins`, jako **Typ** zvolte `celé číslo (int)`, jako **Výchozí hodnota** zadejte `3` a zvolte **Vytvořit proměnnou**. Hráč začíná se 3 mincemi.

## Napsání scény

Příběh má jednu tabuli se čtyřmi replikami:

| Název | Druh | Text |
| --- | --- | --- |
| Mira čeká | Dialog | Deset mincí za převoz, a ani o jednu míň. |
| Pod molem | Vyprávění | V bahně leží měšec a v něm osm mincí. |
| Plavba | Vyprávění | Loď vyplouvá do mlhy. |
| Domů | Vyprávění | Jdete domů po tmavém břehu. |

1. Zvolte **Tabule** a pak **Nová tabule**. Jako název zadejte `Přístaviště`, zvolte **Vytvořit tabuli** a otevřete ji ze seznamu.
2. Klikněte na prázdné místo tabule, která pak přijímá klávesy, které stisknete. Stiskněte **E**, které přidá prvek, tedy repliku příběhu, a pak Enter, který otevře jeho text. Napište text uzlu *Mira čeká* a zvolte **Uložit text**.
3. Nad tabulí zvolte **Inspektor**, čímž ho otevřete. Zadejte **Název** repliky, zvolte její **Druh** a jako **Mluvčí** zvolte Miru. Pak zvolte **Uložit uzel**.
4. Stejně přidejte tři zbývající, každou kliknutím na prázdné místo tabule a pak klávesou **E**. Jsou to vyprávění, takže mluvčího nemají. *Plavba* a *Domů* příběh ukončují, proto u obou před uložením zaškrtněte **Tok tady končí**. Inspektor zůstává otevřený a ukazuje, co je právě vybrané.
5. Každá nová replika zakrývá část té předchozí. Nad tabulí zvolte **Uspořádat** a pak **Uspořádat tabuli**, což je rozmístí vedle sebe, a nakonec **Zobrazit vše**, což je ukáže všechny.
6. Klikněte na *Pod molem*, čímž repliku vyberete, a v inspektoru v části **Skripty** zadejte do pole **Při vstupu** `coins += 8` a zvolte **Uložit skripty**. Skript se spustí, když tam hráč dojde, a dá mu mince z měšce.

Repliky zatím nejsou spojené. Spojení z jedné repliky do druhé je volba hráče:

| Z | Do | Popisek | Podmínka | Při průchodu |
| --- | --- | --- | --- | --- |
| Mira čeká | Plavba | Zaplatit Miře | `coins >= 10` | `coins -= 10` |
| Mira čeká | Pod molem | Podívat se pod molo | `coins < 10` | |
| Mira čeká | Domů | Jít domů | | |
| Pod molem | Mira čeká | Vrátit se k Miře | | |

7. Pro každý řádek klikněte na repliku, ze které spojení vede, a stiskněte **C**. V poli **Spojit s** zvolte repliku, do které vede, a zvolte **Spojit**. Inspektor teď spojení uvádí jako poslední v části **Spojení**, zatím bez popisku: zvolte vedle něj **Upravit**. Vyplňte pole **Popisek**, a kde je tabulka má, i pole **Podmínka** a **Při průchodu**, a zvolte **Uložit spojení**.
8. Klikněte na *Mira čeká* a v inspektoru v části **Vstup** zvolte **Nastavit jako vstup tabule** a pak **Nastavit jako vstup projektu**. Příběh teď začíná tady, na tabuli i ve hře.

Volbu podmiňuje právě podmínka: *Zaplatit Miře* se nabídne jen hráči, který má deset mincí, a její skript mu je vezme.

## Hraní příběhu

Klikněte na prázdné místo tabule, aby nebylo nic vybrané, a stiskněte **P**. Panel **Hraní** ukáže Miřinu repliku a nabídne *Podívat se pod molo* a *Jít domů*, ale ne *Zaplatit Miře*, protože hráč má 3 mince, které ukazují **Hodnoty** panelu.

Zvolte *Podívat se pod molo* a *Vrátit se k Miře*. Hráč teď má 11 mincí, takže se objeví i *Zaplatit Miře*. Zvolte ji a loď vypluje. **Zastavit** hraní ukončí.

## Publikování příběhu

Hra hraje vydání, které se nikdy nemění, ne koncept, který píšete dál.

1. V navigaci projektu zvolte **Vydání** a pak **Publikovat**. Dialogové okno projekt zkontroluje a nenajde žádnou chybu ani varování. Pokud nějaké najde, některý z předchozích kroků dopadl jinak: okno je vypíše, každé s tím, čeho se týká, abyste je mohli opravit a pak publikovat. Chyby publikování blokují a ukáže je **Otevřít kontrolu projektu**. Varování ho neblokují, ale zaškrtnete u nich, že jste je vzali na vědomí.
2. V poli **Verze** ponechte `0.1.0`, do pole **Poznámka k vydání** napište například `První scéna` a zvolte **Publikovat**.
3. Počkejte, až bude vydání uvedeno jako **Připraveno**.

## Založení projektu v Godotu

1. Ve správci projektů Godotu (<span lang="en">Project Manager</span>) vytvořte nový projekt s libovolným názvem v prázdné složce. Otevře se v editoru.
2. Stáhněte `storycreep-godot-<verze>.zip` z nejnovějšího vydání s názvem „<span lang="en">Storycreep for Godot</span>“ na [GitHubu](https://github.com/CyberCute-Studio/storycreep/releases) a rozbalte ho. Obsahuje složku stejného názvu a v ní složku `addons`: tu zkopírujte do složky svého projektu vedle `project.godot` a vraťte se do editoru, který ji najde. Další způsoby instalace popisuje [<span lang="en">The Godot addon</span>](/docs/godot#installing).
3. Otevřete **<span lang="en">Project → Project Settings → Plugins</span>** a ve sloupci **<span lang="en">Enabled</span>** zaškrtněte políčko doplňku Storycreep. K panelům v dolní části editoru přibude panel **Storycreep**.

## Stažení vydání

1. V prohlížeči zvolte v záhlaví stránky **Storycreep**, což vede na vaše **Projekty**, a otevřete *Noční přívoz*. Zkopírujte adresu stránky, například `http://localhost:7777/app/projects/prj_…`.
2. V Godotu otevřete panel **Storycreep** na jeho kartě **Připojení**. Adresu vložte jako **URL instance** a zvolte **Uložit do connection.json**. Adresa určuje i projekt. Přes nešifrované HTTP se doplněk připojí jen k adrese vašeho počítače nebo místní sítě, například `http://localhost:7777`, pokud na téže kartě nepovolíte nešifrované HTTP k instanci.
3. Godot vydání stahuje s tokenem API, který zastupuje vaše heslo. V prohlížeči zvolte v záhlaví stránky své jméno, které otevře váš **Účet**, a pak **Tokeny API**. Jste-li členem více pracovních prostorů, zvolte jako **Pracovní prostor** ten, ve kterém je projekt. Zvolte **Vytvořit token**, jako **Název** zadejte `Godot`, ponechte zaškrtnuté `snapshot:read`, které čte vydání a nic jiného, a zvolte **Vytvořit token**.
4. Token, který začíná `scp_`, zkopírujte tlačítkem **Kopírovat**. Zobrazí se jen tentokrát, proto ho v Godotu vložte do pole pod tlačítkem **Uložit do connection.json** dřív, než v prohlížeči zvolíte **Hotovo**.
5. V Godotu zvolte **Uložit pro tento projekt**. Token zůstane v nastavení vašeho editoru a do souborů hry se nikdy nedostane. Pak zvolte **Otestovat připojení**. Panel řekne, že jste připojeni k projektu Noční přívoz, nebo co je špatně.
6. Na kartě **Vydání** zvolte **Obnovit**, vyberte `0.1.0` a zvolte **Prohlédnout změny**. Karta **Změny** vypíše, co vydání přináší, což je u prvního všechno.
7. Zvolte **Použít…** a pak **Použít vydání 0.1.0**. Příběh je teď ve hře, v `res://storycreep/`.

## Sestavení scény

1. V panelu **<span lang="en">Scene</span>** zvolte **<span lang="en">User Interface</span>**. Vytvoří uzel s názvem *<span lang="en">Control</span>*: přejmenujte ho na `Main` klávesou F2, na Macu Enter.
2. Přidejte pět uzlů, každý určitého typu a dovnitř uzlu, který uvádí tabulka. Vyberte vždy uzel, do kterého nový patří, stiskněte Ctrl+A nebo ⌘A, nebo tlačítko plus nad stromem scény, vyhledejte typ a zvolte **<span lang="en">Create</span>**. Pak uzel stejně přejmenujte:

   | Název | Typ | Uvnitř |
   | --- | --- | --- |
   | `Story` | `StorycreepRuntime` | `Main` |
   | `Lines` | `VBoxContainer` | `Main` |
   | `Speaker` | `Label` | `Lines` |
   | `Text` | `RichTextLabel` | `Lines` |
   | `Choices` | `VBoxContainer` | `Lines` |

   `Story` příběh spouští a ostatní ho ukazují.
3. Vyberte `Lines`, na liště nad scénou otevřete předvolby ukotvení a zvolte **<span lang="en">Full Rect</span>**, aby uzel vyplnil okno.
4. Vyberte `Text` a v inspektoru Godotu vpravo zaškrtněte **<span lang="en">BBCode Enabled</span>**, které ukáže tučný text a kurzívu tak, jak jste je napsali, a **<span lang="en">Fit Content</span>**, které uzlu dá výšku jeho textu.
5. Vyberte `Main` a připojte k němu nový skript tlačítkem se svitkem a znaménkem plus nad stromem scény. Ponechte cestu, kterou dialogové okno navrhne, `res://main.gd`, zvolte **<span lang="en">Create</span>** a obsah skriptu nahraďte tímto:

   ```gdscript
   extends Control

   @onready var story: StorycreepRuntime = $Story
   @onready var speaker: Label = $Lines/Speaker
   @onready var text: RichTextLabel = $Lines/Text
   @onready var choices: VBoxContainer = $Lines/Choices


   func _ready() -> void:
   	story.node_ready.connect(_show)
   	if story.load_project() == OK:
   		story.start()


   # Ukáže repliku příběhu, kdo ji říká, a tlačítko pro každou volbu.
   func _show(node: StorycreepNode) -> void:
   	speaker.text = node.speaker.get("name", "")
   	text.text = node.bbcode()
   	# Stará tlačítka zmizí hned, ne až na konci snímku, aby druhé kliknutí
   	# v témže snímku nezvolilo volbu, kterou už příběh nenabízí.
   	for button in choices.get_children():
   		choices.remove_child(button)
   		button.queue_free()
   	for choice in story.get_choices():
   		# Spojení bez popisku se ukáže jako Pokračovat, stejně jako v režimu hraní.
   		var label: String = choice.text()
   		_add_button(label if label != "" else "Pokračovat", story.choose.bind(choice.id))
   	if story.get_choices().is_empty():
   		_add_button("Hrát znovu", story.reset)


   func _add_button(label: String, action: Callable) -> void:
   	var button := Button.new()
   	button.text = label
   	button.pressed.connect(action)
   	choices.add_child(button)
   ```

6. Uložte scénu klávesami Ctrl+S nebo ⌘S jako `main.tscn`.

O zbytek se postará běhové prostředí doplňku: přečte příběh, spouští jeho skripty, rozhoduje, které volby platí, a signálem `node_ready` ohlásí, že je co ukázat.

## Spuštění hry

Stiskněte F5, na Macu ⌘B. Poprvé se Godot zeptá na hlavní scénu projektu: zvolte **<span lang="en">Select Current</span>**.

Hra ukáže Miřinu repliku a tytéž dvě volby jako režim hraní. Najděte měšec, vraťte se a zaplaťte jí. Loď vypluje a **Hrát znovu** začne příběh od začátku, se 3 mincemi.

## Změna příběhu

Autoři píšou dál, zatímco hra zůstává u vydání, které má, dokud nestáhnete další.

1. V prohlížeči zvolte v záhlaví stránky **Storycreep** a otevřete *Noční přívoz*. Z části **Tabule** otevřete *Přístaviště*, klikněte na *Domů* a stiskněte Enter. Na konec textu přidejte větu `Za vámi jednou zazvoní zvon.` a zvolte **Uložit text**.
2. V části **Vydání** zvolte znovu **Publikovat**. Ponechte navrženou hodnotu pole **Verze**, vyplňte pole **Poznámka k vydání** a zvolte **Publikovat**.
3. V Godotu na kartě **Vydání** panelu **Storycreep** zvolte **Obnovit**, vyberte nové vydání a zvolte **Prohlédnout změny**. Karta **Změny** vypíše jednu změnu, na tabuli *Přístaviště*: otevřete její řádek a vyberte *Domů*, a uvidíte, co v textu přibylo.
4. Zvolte **Použít…**, potvrďte to a hru znovu spusťte. Jděte domů a zvon zazvoní.

Pokud se vám nelíbí, co vydání přineslo, **Vrátit zpět na…** na kartě **Vydání** vypíše ta, která hra měla dříve: jedno zvolte a pak zvolte **Použít…**, stejně jako u nového.

## Kam dál

- [Narativní model](/docs/narrative-model) popisuje další části příběhu: větvení, skoky mezi tabulemi a atributy, například to, jak moc postava hráči důvěřuje.
- [Nástroje pro psaní](/docs/writing-tools) ukazují, jak udržet velkou tabuli přehlednou a jak zjistit, proč se hráč k některé replice nikdy nedostane.
- [<span lang="en">The Godot addon</span>](/docs/godot) popisuje běhové prostředí v plném rozsahu: ukládání a načítání, funkce vaší hry, které volá příběh, export hry a stahování vydání při sestavení v CI.
- [Vydání a playtesty](/docs/releases-and-playtests) ukazují, jak nechat někoho zahrát vydání v prohlížeči, bez účtu a bez Godotu.

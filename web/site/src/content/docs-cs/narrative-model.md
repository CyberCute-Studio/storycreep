---
title: Narativní model
description: Jak se projekt Storycreep skládá z tabulí, uzlů, spojení, proměnných, komponent a vydání a jak jimi prochází tok.
---

Projekt Storycreep je příběh tak, jak ho hraje hra: repliky textu, volby mezi nimi a stav, který volby mění. Tato stránka popisuje jednotlivé části a to, jak jimi prochází tok.

## Pracovní prostory a projekty

**Projekt** je jeden příběh, nebo příběh jedné hry: jeho tabule, proměnné, komponenty a vydání. Patří k **pracovnímu prostoru** týmu, jehož členové na něm pracují, každý s rolí, která určuje, co smí dělat. Obojí popisuje stránka [Pracovní prostory a členové](/docs/workspaces).

## Tabule

**Tabule** je plátno uzlů, obvykle jeden rozhovor nebo jedna scéna. Projekt má tolik tabulí, kolik potřebuje, ve složkách, a každá může mít **vstupní uzel**, ve kterém tok začne, když na tabuli vstoupí, aniž by měl určený uzel. Nastaví ho nabídka uzlu nebo pole **Vstup** v inspektoru volbou **Nastavit jako vstup tabule** a typ uzlu pak uvádí **Vstup tabule**, nebo **Vstup tabule a projektu**, je-li zároveň vstupem projektu. Scénář vypisuje uzly tabule odtud a **P** v režimu hraní, když není nic vybráno, začne tady.

Projekt má vlastní **vstup**: uzel, ve kterém `start()` hry bez argumentů zahájí tok, který nastaví **Nastavit jako vstup projektu** a který pak uvádí typ uzlu. Mění ho jen vlastníci a správci projektu, stejně jako jeho další nastavení.

Na tabuli mohou být i **rámce** a **poznámky**, které slouží jen jejím autorům: žádné vydání je neobsahuje a hráč je nikdy neuvidí. Popisuje je stránka [Nástroje pro psaní](/docs/writing-tools) spolu s dalším, co pomáhá udržet velkou tabuli přehlednou.

## Uzly

Uzel je jednoho ze tří druhů, který si ponechá:

- **Prvek** je replika příběhu: dialog s **mluvčím**, tedy komponentou projektu, nebo vyprávění bez mluvčího. Jeho text je formátovaný a může ukazovat hodnotu proměnné nebo atributu a zmiňovat komponentu. Uzel označený jako **konec** v sobě tok ukončí.
- **Větvení** vybírá další cestu samo: jeho výstupy jsou `if` a libovolný počet výstupů `elseif`, každý s podmínkou, a volitelně `else`. Tok se vydá prvním výstupem, jehož podmínka platí, jinak výstupem `else`, a pokračuje prvním ze spojení tohoto výstupu, jehož podmínka platí; kde žádnou další cestu nenajde, skončí ve větvení.
- **Skok** pokračuje v jiném uzlu, jiné tabule nebo téže, aniž by se zastavil. Uzel, do kterého vede, vypisuje skoky, které do něj vedou.

Každý uzel má název, barvu a štítky, které jsou pro autory: hráč nevidí nic z toho, pokud to hra neukáže. Vydání obsahuje název každého uzlu a štítky každého prvku, které hra může číst, a barvu vynechává. Prvek a větvení mohou mít skripty, skok žádné nemá: skript **při vstupu**, který se spustí, když tok do uzlu přijde, a skript **při opuštění**, když ho tok opouští.

## Spojení a volby

**Spojení** vede z uzlu do jiného uzlu téže tabule. Spojení, která vycházejí z prvku, jsou jeho **volby** v daném pořadí, každá se svým **popiskem**, tedy textem, který hráč vybírá. Spojení může mít **podmínku**, bez které se jeho volba nabízí vždy, a skript **při průchodu**, který se spustí, když ho hráč vybere. Prvek, ze kterého vychází jedno spojení bez podmínky, na hráče přesto čeká: režim hraní tu jedinou volbu ukáže s jejím popiskem, nebo jako Pokračovat, pokud žádný nemá, a hra ji může vybrat funkcí `advance()` doplňku pro Godot.

## Proměnné

**Proměnná** uchovává hodnotu stavu příběhu: `bool`, `int`, `float` nebo `string`, s výchozí hodnotou. **Globální** proměnná patří celému projektu. Proměnná **tabule** patří jedné tabuli a čtou ji jen výrazy této tabule; svou hodnotu si ponechá, když tok tabuli opustí, stejně jako globální proměnná, pokud nemá zapnuto **vracení na výchozí hodnotu při každém vstupu** příběhu na její tabuli, což se hodí pro stav, který je důležitý, jen dokud se tabule hraje. Přejmenování proměnné přepíše všechny výrazy a texty, které ji uvádějí, protože na ni odkazují jejím ID. Jak udržet v pořádku mnoho proměnných, ukazují [Nástroje pro psaní](/docs/writing-tools#uspořádání-proměnných).

## Komponenty

**Komponenta** je postava, předmět, místo, frakce nebo cokoli jiného, na co příběh odkazuje, a má **typ komponenty**, který deklaruje její **atributy**. Atribut označený jako **běhový** je součástí stavu hry stejně jako proměnná: výrazy ho čtou jako `elara.trust`, skripty ho mění a uložená hra si ho pamatuje. Ostatní atributy jsou poznámky pro autory, které hra také dostane.

## Výrazy

Podmínky a skripty se píšou ve vlastním malém jazyce, který popisuje [reference jazyka výrazů](/docs/reference/expression-language):

```
visits(node("nd_01HQ8Z41M9D2PK7VW3RB6XGHTY")) < 2 and elara.trust >= 3
```

Editor kontroluje každý výraz už při psaní, jeho názvy i typy, a kontrola projektu vypisuje všechny problémy projektu, například proměnnou, kterou podmínka uvádí, ale nikdo ji nenastavuje, nebo uzel, ke kterému nevede žádný tok.

## Funkce hry

Na to, co ví hra, ale příběh ne, například zda má hráč určitý předmět, se výraz hry zeptá: zavolá **funkci**, kterou hra poskytuje.

```
has_item("lantern") and elara.trust >= 3
```

Funkce projektu jsou v části *Funkce*, kde je editoři deklarují: název funkce, její parametry a jejich typy, typ toho, co vrací, a zda jen odpovídá a ve hře nic nemění. Funkci, která jen odpovídá, smí volat podmínky i skripty. Funkci, která něco mění, například `give_item`, nebo odpovídá náhodně, smí volat jen skripty, protože podmínka se vyhodnocuje už při nabídnutí volby, a to třeba i vícekrát, ne až když si ji hráč vybere. Editor kontroluje každé volání podle deklarace.

Výraz volá funkci jejím názvem, takže přejmenování funkce na rozdíl od přejmenování proměnné žádný výraz nepřepíše: výrazy, které ji volají starým názvem, nejsou platné, dokud je neupravíte, stejně jako výrazy, které volají smazanou funkci. Vypíše je kontrola projektu.

Na volání odpovídá hra. V Godotu registruje každou funkci jejím názvem pomocí `register_function()` doplňku. Režim hraní se nemá které hry zeptat, a tak jeho inspektor funkce vypisuje a každé volání vrátí hodnotu, kterou tam nastavíte, na začátku `false`, 0 nebo prázdný text. Hodnoty zůstanou i při dalším hraní a uložený stav si pamatuje své, které se při hraní z něj vrátí.

## Jak prochází tok

Když tok opouští uzel po spojení:

1. spustí skript uzlu při opuštění,
2. spustí skript spojení při průchodu,
3. vstoupí do dalšího uzlu, přičemž nejprve vrátí na výchozí hodnotu proměnné jeho tabule, které se při vstupu vracejí, pokud vstupuje na jinou tabuli, a pak započítá návštěvu,
4. spustí skript tohoto uzlu při vstupu,
5. vyhodnotí podmínky spojení, která z něj vycházejí, a nabídne volby, které platí, pokud jde o prvek, který není koncem; větvení místo toho vybere další cestu samo, jak je popsáno výše.

Ve skoku se tok nikdy nezastaví: hned pokračuje v jeho cíli. Tok končí v konci, v uzlu, ze kterého nevychází žádné spojení, tam, kde neplatí podmínka žádné volby, nebo ve větvení, které nenajde další cestu. Skript při opuštění uzlu, ve kterém tok končí, se spustí také, ale až když je uzel připravený, což doplněk pro Godot ohlásí signálem `node_ready`: text, který ukazuje režim hraní a který si hra přečte v tu chvíli, má hodnoty z doby před tímto skriptem, kdežto text přečtený později už má hodnoty po něm. Chyba ve výrazu hru nikdy nepřeruší: operace, která selže, dá nulovou hodnotu svého typu, se kterou výraz pokračuje, a chyba se ohlásí. V přísném režimu, který režim hraní používá vždy a doplněk pro Godot ve výchozím nastavení v ladicích sestaveních, se pak tok zastaví, aby si chyby někdo všiml. Režim hraní i doplněk pro Godot se řídí stejnými pravidly a sada testů shody v repozitáři k nim zavazuje každé běhové prostředí.

To, co musí platit, aby tok došel do uzlu, bývá rozptýlené v podmínkách před ním, někdy i na několika tabulích. Shromáždí je část inspektoru [**Čím je to podmíněno?**](/docs/writing-tools#čím-je-to-podmíněno)

## Vydání

Publikování promění koncept projektu ve **vydání**: snímek celého projektu s verzí, poznámkou a zprávou z kontroly, který se nikdy nemění. Soubory vydání jsou publikovaný formát pro hry, který popisují [schémata JSON](/docs/reference/schemas): manifest, soubory projektu s jeho nastavením, proměnnými, typy komponent a komponentami a soubor každé tabule. Hra dodává vydání, takže autoři mohou psát dál, zatímco hra zůstává u verze, se kterou byla otestována.

Jak vrátit koncept k některému vydání a jak nechat někoho vydání zahrát v prohlížeči, ukazuje stránka [Vydání a playtesty](/docs/releases-and-playtests).

## Jak velký projekt může být

Storycreep je testován až do 10 000 uzlů a 100 tabulí na projekt a 2 000 uzlů na tabuli: referenční projekty, které generují jeho testy a benchmarky, mají tyto velikosti. Je to to, co se testuje, ne limity: větší projekt funguje, jen ho plátno tabule vykresluje pomaleji.

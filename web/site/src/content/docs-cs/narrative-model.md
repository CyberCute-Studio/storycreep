---
title: Narativní model
description: Jak se projekt Storycreep skládá z tabulí, uzlů, spojení, proměnných, komponent a vydání a jak jimi prochází tok.
---

Projekt Storycreep je příběh tak, jak ho hraje hra: repliky textu, volby mezi nimi a stav, který volby mění. Tato stránka popisuje jednotlivé části a to, jak jimi prochází tok.

## Pracovní prostory a projekty

**Pracovní prostor** patří týmu: jeho členům, projektům, souborům a tokenům API. Role člena v pracovním prostoru, vlastník, správce, editor, komentátor nebo čtenář, určuje, co smí dělat, a projekt může členovi dát vlastní, jinou roli, stejně jako ji dává hostovi, který nepracuje na žádném projektu kromě těch, které mu roli dají. **Projekt** je jeden příběh, nebo příběh jedné hry: jeho tabule, proměnné, komponenty a vydání.

Vlastník pracovní prostor smaže v jeho nastavení tak, že napíše jeho slug. Všichni členové včetně vlastníků k němu okamžitě ztratí přístup. Vlastníci ho najdou v části *Naplánováno ke smazání* a mohou tam smazání zrušit, čímž pracovní prostor dostanou zpět v původní podobě, a to až do konce ochranné lhůty: 30 dní, pokud instance v `STORYCREEP_WORKSPACE_DELETION_GRACE` nenastaví jinou. Poté je pracovní prostor smazán natrvalo, se všemi svými projekty, vydáními, soubory, členy, pozvánkami a tokeny API. Ponechají se jen jeho záznamy v protokolu auditu.

Vlastník předá své vlastnictví pracovního prostoru jinému členovi v části *Členové* tlačítkem **Převést vlastnictví** u tohoto člena tak, že napíše slug pracovního prostoru: člen se stane vlastníkem a dosavadní vlastník správcem v jednom kroku, takže pracovní prostor nikdy nezůstane bez vlastníka. Dosavadního vlastníka může znovu udělat vlastníkem jen jiný vlastník. Člen, jehož účet pozastavil správce instance nebo jehož účet se maže, vlastnictví převzít nemůže.

Uživatel smaže svůj vlastní účet v části *Vaše data* tak, že zadá jeho heslo. Okamžitě je všude odhlášen a stránka mu dá odkaz, který smazání zruší bez přihlášení a který mu přijde i e-mailem, pokud instance e-maily posílá. Po 30 dnech je účet smazán natrvalo, se svými členstvími, relacemi, tokeny API a odkazy na playtest. Co jeho uživatel napsal, zůstává v pracovních prostorech, zobrazené jako dílo bývalého člena, a protokol auditu si ponechá identifikátor účtu bez jeho jména a e-mailové adresy. Jediný vlastník pracovního prostoru, který má další členy, napřed udělá vlastníkem jiného člena, nebo na něj převede vlastnictví, nebo pracovní prostor smaže, a u pracovního prostoru, který pozastavil správce instance, požádá správce instance. Pracovní prostor, jehož je jediným členem, se smaže spolu s účtem a vrátí se s ním, pokud smazání zruší, a to pozastavený, pokud ho pozastavil správce instance.

Storycreep mluví anglicky a česky. Každý uživatel si zvolí jazyk v části *Účet* v poli *Jazyk*, které v něm okamžitě ukáže nástroj na všech zařízeních, na kterých se přihlásí, a ve kterém mu instance píše e-maily. S volbou *Jazyk prohlížeče* rozhoduje nastavení každého prohlížeče, a kde to nežádá ani jeden z jazyků, rozhoduje výchozí jazyk instance: angličtina, pokud provozovatel nenastaví `STORYCREEP_DEFAULT_LOCALE`. Doplněk pro Godot mluví jazykem editoru Godot, je-li to angličtina nebo čeština, a jinak anglicky.

Komentář, který zmíní člena pomocí **@** a jeho jména, se tomuto členovi zobrazí v části **Oznámení**, a pokud instance e-maily posílá, přijde mu i e-mailem, a to o 5 minut později, pokud ho tam do té doby nepřečte, tedy neotevře jeho odkaz ani ho neoznačí jako přečtený, a pokud pro něj komentář zůstane k dispozici. E-mail uvádí, kdo ho zmínil a v jakém projektu, a obsahuje začátek komentáře. Každý uživatel si tyto e-maily vypne nebo znovu zapne v části *Účet* v oddílu *E-mailová oznámení*. E-mail přijde jen na adresu, kterou její uživatel ověřil, a ze zmínek jedné hodiny jich tak přijde nejvýše 30; ostatní jsou už jen v části *Oznámení*.

Pracovní prostor si ponechává, co už nepotřebuje, tak dlouho, jak říká jeho nastavení **uchovávání**, které jeho vlastníci a správci mění v části *Uchovávání* v jeho nastavení, a server každou hodinu smaže, co už překročilo svou lhůtu. Pokud nastavení nezmění, zůstává smazané 30 dní v koši, projektu nebo pracovního prostoru, a kratší lhůta platí i pro to, co už v koši je, takže to bude do hodiny smazáno, pokud tam leží déle; podrobná historie změn každého projektu se uchovává 180 dní a pak se zredukuje na souhrn toho, kdo kterou položku měnil, jak často a kdy, zatímco obsah samotný i vrácení nedávných změn zůstávají beze změny; a odpovědi serveru na změny, které posílají klienti, se uchovávají 24 hodin, aby se znovu poslaná změna, například po ztrátě připojení, nepoužila dvakrát. Protokol auditu uchovává každý záznam 365 dní, pokud instance v `STORYCREEP_AUDIT_RETENTION_DAYS` nenastaví jinou dobu, a to pro všechny pracovní prostory stejně.

**Protokol auditu** zaznamenává, co se v pracovním prostoru děje a týká se toho, kdo do něj má přístup a co z něj odchází: změny členů a jejich rolí, pozvánky, vytvoření a smazání projektů, vydání, vytvoření a zneplatnění odkazů na playtest, exporty projektu nebo celého pracovního prostoru, importy a odmítnutá použití tokenů API. Jeho vlastníci a správci ho čtou v části *Protokol auditu*, od nejnovějšího, mohou ho zúžit podle toho, kdo akci provedl, podle akce, projektu a rozsahu dní, a co takto vyberou, si stáhnou tlačítkem **Stáhnout** jako CSV pro tabulkový procesor nebo jako JSON Lines. Každý záznam uvádí, kdo akci provedl a z jaké IP adresy a prohlížeče, což jsou osobní údaje. Žádný záznam nelze změnit a přihlášení, která nepatří k žádnému pracovnímu prostoru, nejsou v žádném.

## Tabule

**Tabule** je plátno uzlů, obvykle jeden rozhovor nebo jedna scéna. Projekt má tolik tabulí, kolik potřebuje, ve složkách, a každá může mít **vstupní uzel**, ve kterém tok začne, když na tabuli vstoupí, aniž by měl určený uzel. Nastaví ho nabídka uzlu nebo pole **Vstup** v inspektoru volbou **Nastavit jako vstup tabule** a typ uzlu pak uvádí **Vstup tabule**, nebo **Vstup tabule a projektu**, je-li zároveň vstupem projektu. Scénář vypisuje uzly tabule odtud a **P** v režimu hraní, když není nic vybráno, začne tady.

Projekt má vlastní **vstup**: uzel, ve kterém `start()` hry bez argumentů zahájí tok, který nastaví **Nastavit jako vstup projektu** a který pak uvádí typ uzlu. Mění ho jen vlastníci a správci projektu, stejně jako jeho další nastavení.

Na tabuli mohou být i **rámce** a **poznámky**, které slouží jen jejím autorům: žádné vydání je neobsahuje a hráč je nikdy neuvidí. Přidá je nabídka **Přidat** na plátně i klávesy **F** a **N**, rámec kolem vybraných uzlů, pokud nějaké jsou. Rámec vyberete klepnutím na popisek nebo na okraj. Když ho za ně přetáhnete, přesune se s ním vše, co leží celé uvnitř, a vybranou poznámku přesunete za kteroukoli její část; v režimu **Výběr** přesune tažení rámec i poznámku hned. Uvnitř rámce se plátno chová stejně jako vedle něj. Popisek rámce, text poznámky i pozici a velikost obou mění inspektor. Smazání rámce nechá na místě to, co je uvnitř. Úplný autorský export rámce a poznámky obsahuje, kopie projektu ne.

Nabídka **Uspořádat** nad plátnem rozloží tabuli zleva doprava podle toho, kam vedou její spojení: každý uzel přijde do sloupce za uzly, které k němu vedou, a uzly bez spojení do řad pod nimi. **Uspořádat tabuli** nebo **Shift+T** přesune všechno, rámec vcelku s tím, co je uvnitř, a poznámku spolu s uzlem nebo rámcem, u kterého je. **Uspořádat výběr** nebo **T** přesune jen vybrané uzly, dva nebo více, třeba ty uvnitř rámce, který se jim nepřizpůsobí. Uzly jednoho sloupce zůstanou shora dolů v pořadí, v jakém jste je měli, leda by se v jiném křížilo méně spojení. Pokaždé je to jediná změna, kterou vrátíte zpět jedním krokem.

Co změníte v polích **inspektoru**, u uzlu, spojení, rámce nebo poznámky, se uloží, až když stisknete tlačítko pro uložení pod nimi; barva a štítky se změní hned. Když předtím vyberete něco jiného, napsané se neztratí: řádek nad plátnem pojmenuje položku a nabídne **Vrátit se k úpravám**, kde znovu najdete, co jste napsali, a **Zahodit**. Uchová se, dokud kartu prohlížeče znovu nenačtete nebo nezavřete, nebo dokud se neodhlásíte.

## Uzly

Uzel je jednoho ze tří druhů, který si ponechá:

- **Prvek** je replika příběhu: dialog s **mluvčím**, tedy komponentou projektu, nebo vyprávění bez mluvčího. Jeho text je formátovaný a může ukazovat hodnotu proměnné nebo atributu a zmiňovat komponentu. Uzel označený jako **konec** v sobě tok ukončí.
- **Větvení** vybírá další cestu samo: jeho výstupy jsou `if` a libovolný počet výstupů `elseif`, každý s podmínkou, a volitelně `else`. Tok se vydá prvním výstupem, jehož podmínka platí, jinak výstupem `else`, a pokračuje prvním ze spojení tohoto výstupu, jehož podmínka platí; kde žádnou další cestu nenajde, skončí ve větvení.
- **Skok** pokračuje v jiném uzlu, jiné tabule nebo téže, aniž by se zastavil. Uzel, do kterého vede, vypisuje skoky, které do něj vedou.

Každý uzel má název, barvu a štítky, které jsou pro autory: hráč nevidí nic z toho, pokud to hra neukáže. Vydání obsahuje název každého uzlu a štítky každého prvku, které hra může číst, a barvu vynechává. Prvek a větvení mohou mít skripty, skok žádné nemá: skript **při vstupu**, který se spustí, když tok do uzlu přijde, a skript **při opuštění**, když ho tok opouští.

## Spojení a volby

**Spojení** vede z uzlu do jiného uzlu téže tabule. Spojení, která vycházejí z prvku, jsou jeho **volby** v daném pořadí, každá se svým **popiskem**, tedy textem, který hráč vybírá. Spojení může mít **podmínku**, bez které se jeho volba nabízí vždy, a skript **při průchodu**, který se spustí, když ho hráč vybere. Prvek, ze kterého vychází jedno spojení bez podmínky, na hráče přesto čeká: režim hraní tu jedinou volbu ukáže s jejím popiskem, nebo jako Pokračovat, pokud žádný nemá, a hra ji může vybrat funkcí `advance()` doplňku pro Godot.

## Proměnné

**Proměnná** uchovává hodnotu stavu příběhu: `bool`, `int`, `float` nebo `string`, s výchozí hodnotou. **Globální** proměnná patří celému projektu. Proměnná **tabule** patří jedné tabuli a čtou ji jen výrazy této tabule; svou hodnotu si ponechá, když tok tabuli opustí, stejně jako globální proměnná, pokud nemá zapnuto **vracení na výchozí hodnotu při každém vstupu** příběhu na její tabuli, což se hodí pro stav, který je důležitý, jen dokud se tabule hraje. Přejmenování proměnné přepíše všechny výrazy a texty, které ji uvádějí, protože na ni odkazují jejím ID.

Proměnné projektu jsou v části *Proměnné* uvedené ve **složkách**, které jen uspořádávají seznam: klíč proměnné je stejný, ať je v kterékoli složce, a její přesun nezmění nic, co ji používá. **Řazení** seznamu je místo toho seřadí podle toho, jak moc se používají, **Nejvíce používané první** nebo **Nejméně používané první**, každou s tím, na kolika místech se čte a mění, čímž najde proměnné, které už nic nepoužívá. Volba **Uspořádat** ukáže editorovi proměnné, které seznam ukazuje, jak je nechá jeho filtr a řazení, každou s popisem ve vlastním poli a se zaškrtávacím políčkem: upraví popisy mnoha proměnných najednou a **Přesunout do složky…** přesune zaškrtnuté. Nic se neuloží, dokud nestiskne **Uložit změny**, které je uloží všechny společně, takže je jedno vrácení zpět vrátí všechny.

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

To, co musí platit, aby tok došel do uzlu, bývá rozptýlené v podmínkách před ním, někdy i na několika tabulích. Část inspektoru **Čím je to podmíněno?** u uzlu i u spojení je shromáždí. Tlačítko **Zobrazit vysvětlení** ukáže cestu od vstupu tabule, nebo od vstupu jiné tabule či projektu, pokud žádná cesta od vstupu tabule nemůže být nikdy otevřená, s každou podmínkou na ní vyjádřenou běžnými slovy a se všemi skripty, které zapisují to, co podmínky čtou. Pokud tam tok nikdy nemůže dojít, řekne, která podmínka nemůže být nikdy splněna, například proto, že vyžaduje změnu proměnné, kterou žádný skript nezapisuje, nebo že tam nevede vůbec žádná cesta. Podmínky každého spojení posuzuje samostatně, takže nepozná dvě podmínky na cestě, z nichž každá splněna být může, ale nikdy ne jedna po druhé; to ukáže režim hraní. Co vrátí funkce hry, ví jen hra, takže podmínku, která ji volá, bere jako splnitelnou, pokud by nebyla nesplnitelná při jakékoli vrácené hodnotě. Hra, která proměnnou nastaví sama nebo začne tok v uzlu podle vlastní volby, může otevřít i to, co samotný projekt nechává uzavřené.

## Vydání

Publikování promění koncept projektu ve **vydání**: snímek celého projektu s verzí, poznámkou a zprávou z kontroly, který se nikdy nemění. Soubory vydání jsou publikovaný formát pro hry, který popisují [schémata JSON](/docs/reference/schemas): manifest, soubory projektu s jeho nastavením, proměnnými, typy komponent a komponentami a soubor každé tabule. Hra dodává vydání, takže autoři mohou psát dál, zatímco hra zůstává u verze, se kterou byla otestována.

Vlastník nebo správce projektu může koncept vrátit k některému vydání: **Obnovit** u připraveného vydání v části *Vydání* obě podoby porovná a vypíše, co by se v konceptu změnilo. Nic se nezmění, dokud to nepotvrdíte tlačítkem **Obnovit koncept**, a pokud mezitím koncept někdo změnil, Storycreep porovnání zopakuje a zeptá se znovu. Obnovený koncept obsahuje tabule, uzly, spojení, proměnné, komponenty a funkce vydání a to, co vydání nemá, se přesune do koše projektu, kromě funkcí, které se smažou. Co žádné vydání neobsahuje, zůstane, jak je: složky, barvy, velikosti a popisy tabulí a komponent, a také název projektu. Zůstanou i komentáře, rámce a poznámky, jen ty, které patří k něčemu, co se přesune do koše, se tam přesunou také. **Zpět** vrátí celé obnovení jedním krokem, dokud někdo jiný nezmění něco z toho, co obnovení změnilo.

## Odkazy na playtest

**Odkaz na playtest** umožní zahrát si vydání v prohlížeči i někomu bez účtu. Vlastník, správce nebo editor projektu ho vytvoří tlačítkem **Odkaz na playtest** u připraveného vydání v části *Vydání*: pojmenuje ho, zvolí, jak dlouho bude fungovat, nejvýše 90 dní, a může nastavit heslo o délce alespoň 8 znaků, které nepatří k nejběžnějším a které pak testeři před hraním zadají. Odkaz se zobrazí jen jednou, proto si ho hned zkopírujte.

Tester vidí to, co by viděl hráč: kdo mluví, text a volby, a může se vrátit o krok zpět nebo začít znovu. Vydání se hraje v jeho prohlížeči stejně jako ve hře, takže mu odkaz zpřístupní celé vydání, i scény, ke kterým se nedostane. Nic jiného z projektu mu nezpřístupní. Neběží tam hra, která by odpověděla na její [funkce](#funkce-hry), a tak každé jejich volání vrátí `false`, 0 nebo prázdný text.

Pod příběhem **Odeslat zpětnou vazbu** zveřejní, co tester napíše, jako komentář u uzlu, na kterém právě je. Komentář uvádí, že ho napsal tester, se jménem, pokud ho zadal, hrané vydání a název odkazu. Členové na něj odpovídají a řeší ho jako každý jiný komentář, tester ale jejich odpovědi nevidí. Nikdo ho nemůže upravit a smazat ho může každý, kdo smí vytvářet odkazy na playtest.

Část *Vydání* uvádí všechny odkazy na playtest projektu, ať je vytvořil kdokoli, a říká, které z nich nefungují. **Zneplatnit** odkaz okamžitě zastaví: nic dalšího neotevře a nepřijme další zpětnou vazbu, kdo už ale hraje, může dohrát. Odkaz také nefunguje, dokud ho člen, který ho vytvořil, nesmí vytvořit, například když se jeho role změní na komentátora, a zneplatní se, když je člen odebrán z pracovního prostoru.

## Jak velký projekt může být

Storycreep je testován až do 10 000 uzlů a 100 tabulí na projekt a 2 000 uzlů na tabuli: referenční projekty, které generují jeho testy a benchmarky, mají tyto velikosti. Je to to, co se testuje, ne limity: větší projekt funguje, jen ho plátno tabule vykresluje pomaleji.

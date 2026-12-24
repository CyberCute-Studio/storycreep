---
title: Pracovní prostory a členové
description: Kdo pracuje na vašich projektech a co smí dělat. Pozvání členů a jejich role, předání pracovního prostoru, jazyky, zmínky, protokol auditu, jak dlouho se uchovává, co smažete, a smazání pracovního prostoru nebo účtu.
---

**Pracovní prostor** patří týmu: jeho členům, projektům, souborům a tokenům API. Můžete mít vlastní pracovní prostory a být členy dalších.

## Členové a role

Vlastníci a správci zvou další lidi v části **Členové** pracovního prostoru tlačítkem **Pozvat**: jednoho člověka jeho e-mailovou adresou, nebo kohokoli, kdo má odkaz, a každého s určitou rolí. Kdo je pozván svou adresou, dostane odkaz e-mailem, pokud instance e-maily posílá. Jinak odkaz ukáže stránka, a to jen jednou, abyste ho předali sami. Platí 14 dní. **Poslat znovu** ho nahradí novým a **Zrušit** ho zneplatní.

**Role** člena v pracovním prostoru určuje, co smí dělat:

- **Vlastník** může vše. Jen vlastník udělá vlastníkem dalšího člena, změní roli vlastníka nebo ho odebere a pracovní prostor exportuje, předá nebo smaže.
- **Správce** spravuje členy, kteří nejsou vlastníky, projekty a nastavení pracovního prostoru a čte jeho protokol auditu.
- **Editor** upravuje projekty, publikuje jejich vydání, pokud to projekt nenechává jen na správcích, a vytváří odkazy na playtest.
- **Komentátor** projekty čte, hraje a komentuje.
- **Čtenář** projekty čte a hraje.

Projekt může členovi dát na své stránce **Přístup** jinou roli, vyšší nebo nižší, než jakou má v pracovním prostoru. Dává ji tak i **hostovi**, který nepracuje na žádném projektu kromě těch, které mu roli dají.

## Předání pracovního prostoru

Vlastník předá své vlastnictví pracovního prostoru jinému členovi v části *Členové* tlačítkem **Převést vlastnictví** u tohoto člena tak, že napíše slug pracovního prostoru: člen se stane vlastníkem a dosavadní vlastník správcem v jednom kroku, takže pracovní prostor nikdy nezůstane bez vlastníka. Dosavadního vlastníka může znovu udělat vlastníkem jen jiný vlastník. Člen, jehož účet pozastavil správce instance nebo jehož účet se maže, vlastnictví převzít nemůže.

## Zmínky a oznámení

Komentář, který zmíní člena pomocí **@** a jeho jména, se tomuto členovi zobrazí v části **Oznámení**, a pokud instance e-maily posílá, přijde mu i e-mailem, a to o 5 minut později, pokud ho tam do té doby nepřečte, tedy neotevře jeho odkaz ani ho neoznačí jako přečtený, a pokud pro něj komentář zůstane k dispozici. E-mail uvádí, kdo ho zmínil a v jakém projektu, a obsahuje začátek komentáře. Každý uživatel si tyto e-maily vypne nebo znovu zapne v části *Účet* v oddílu *E-mailová oznámení*. E-mail přijde jen na adresu, kterou její uživatel ověřil, a ze zmínek jedné hodiny jich tak přijde nejvýše 30; ostatní jsou už jen v části *Oznámení*.

## Jazyky

Storycreep mluví anglicky a česky. Každý uživatel si zvolí jazyk v části *Účet* v poli *Jazyk*, které v něm okamžitě ukáže nástroj na všech zařízeních, na kterých se přihlásí, a ve kterém mu instance píše e-maily. S volbou *Jazyk prohlížeče* rozhoduje nastavení každého prohlížeče, a kde to nežádá ani jeden z jazyků, rozhoduje výchozí jazyk instance: angličtina, pokud provozovatel nenastaví `STORYCREEP_DEFAULT_LOCALE`. Doplněk pro Godot mluví jazykem editoru Godot, je-li to angličtina nebo čeština, a jinak anglicky.

Veřejný web a tato dokumentace mají vlastní přepínač v záhlaví každé stránky, který ukáže tutéž stránku v druhém jazyce. Stránka, která zatím nemá českou verzi, se zobrazí anglicky.

## Protokol auditu

**Protokol auditu** zaznamenává, co se v pracovním prostoru děje a týká se toho, kdo do něj má přístup a co z něj odchází: změny členů a jejich rolí, pozvánky, vytvoření a smazání projektů, vydání, vytvoření a zneplatnění odkazů na playtest, exporty projektu nebo celého pracovního prostoru, importy a odmítnutá použití tokenů API. Jeho vlastníci a správci ho čtou v části *Protokol auditu*, od nejnovějšího, mohou ho zúžit podle toho, kdo akci provedl, podle akce, projektu a rozsahu dní, a co takto vyberou, si stáhnou tlačítkem **Stáhnout** jako CSV pro tabulkový procesor nebo jako JSON Lines. Každý záznam uvádí, kdo akci provedl a z jaké IP adresy a prohlížeče, což jsou osobní údaje. Žádný záznam nelze změnit a přihlášení, která nepatří k žádnému pracovnímu prostoru, nejsou v žádném.

## Jak dlouho se co uchovává

Pracovní prostor si ponechává, co už nepotřebuje, tak dlouho, jak říká jeho nastavení **uchovávání**, které jeho vlastníci a správci mění v části *Uchovávání* v jeho nastavení, a server každou hodinu smaže, co už překročilo svou lhůtu. Pokud nastavení nezmění, zůstává smazané 30 dní v koši, projektu nebo pracovního prostoru, a kratší lhůta platí i pro to, co už v koši je, takže to bude do hodiny smazáno, pokud tam leží déle; podrobná historie změn každého projektu se uchovává 180 dní a pak se zredukuje na souhrn toho, kdo kterou položku měnil, jak často a kdy, zatímco obsah samotný i vrácení nedávných změn zůstávají beze změny; a odpovědi serveru na změny, které posílají klienti, se uchovávají 24 hodin, aby se znovu poslaná změna, například po ztrátě připojení, nepoužila dvakrát. Protokol auditu uchovává každý záznam 365 dní, pokud instance v `STORYCREEP_AUDIT_RETENTION_DAYS` nenastaví jinou dobu, a to pro všechny pracovní prostory stejně.

## Smazání pracovního prostoru

Vlastník pracovní prostor smaže v jeho nastavení tak, že napíše jeho slug. Všichni členové včetně vlastníků k němu okamžitě ztratí přístup. Vlastníci ho najdou v části *Naplánováno ke smazání* a mohou tam smazání zrušit, čímž pracovní prostor dostanou zpět v původní podobě, a to až do konce ochranné lhůty: 30 dní, pokud instance v `STORYCREEP_WORKSPACE_DELETION_GRACE` nenastaví jinou. Poté je pracovní prostor smazán natrvalo, se všemi svými projekty, vydáními, soubory, členy, pozvánkami a tokeny API. Ponechají se jen jeho záznamy v protokolu auditu.

## Smazání vašeho účtu

Uživatel smaže svůj vlastní účet v části *Vaše data* tak, že zadá jeho heslo. Okamžitě je všude odhlášen a stránka mu dá odkaz, který smazání zruší bez přihlášení a který mu přijde i e-mailem, pokud instance e-maily posílá. Po 30 dnech je účet smazán natrvalo, se svými členstvími, relacemi, tokeny API a odkazy na playtest. Co jeho uživatel napsal, zůstává v pracovních prostorech, zobrazené jako dílo bývalého člena, a protokol auditu si ponechá identifikátor účtu bez jeho jména a e-mailové adresy. Jediný vlastník pracovního prostoru, který má další členy, napřed udělá vlastníkem jiného člena, nebo na něj převede vlastnictví, nebo pracovní prostor smaže, a u pracovního prostoru, který pozastavil správce instance, požádá správce instance. Pracovní prostor, jehož je jediným členem, se smaže spolu s účtem a vrátí se s ním, pokud smazání zruší, a to pozastavený, pokud ho pozastavil správce instance.

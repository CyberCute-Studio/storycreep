---
title: Nástroje pro psaní
description: Co vám pomůže psát rozsáhlý příběh. Rámce a poznámky, uspořádání tabule, co si pamatuje inspektor, čím je replika nebo volba podmíněná, uspořádání proměnných a vlastní klávesové zkratky.
---

Tabule s deseti replikami nic z toho nepotřebuje. Tohle jsou nástroje pro příběh, který se rozrostl: udrží jeho tabule přehledné a proměnné v pořádku a najdou, co brání tomu, aby se hráč k některé replice dostal.

## Rámce a poznámky

Na tabuli mohou být i **rámce** a **poznámky**, které slouží jen jejím autorům: žádné vydání je neobsahuje a hráč je nikdy neuvidí. Přidá je nabídka **Přidat** na plátně i klávesy **F** a **N**, rámec kolem vybraných uzlů, pokud nějaké jsou. Rámec vyberete klepnutím na popisek nebo na okraj. Když ho za ně přetáhnete, přesune se s ním vše, co leží celé uvnitř, a vybranou poznámku přesunete za kteroukoli její část; v režimu **Výběr** přesune tažení rámec i poznámku hned. Uvnitř rámce se plátno chová stejně jako vedle něj. Popisek rámce, text poznámky i pozici a velikost obou mění inspektor. Smazání rámce nechá na místě to, co je uvnitř. Úplný autorský export rámce a poznámky obsahuje, kopie projektu ne.

## Uspořádání tabule

Nabídka **Uspořádat** nad plátnem rozloží tabuli zleva doprava podle toho, kam vedou její spojení: každý uzel přijde do sloupce za uzly, které k němu vedou, a uzly bez spojení do řad pod nimi. **Uspořádat tabuli** nebo **Shift+T** přesune všechno, rámec vcelku s tím, co je uvnitř, a poznámku spolu s uzlem nebo rámcem, u kterého je. **Uspořádat výběr** nebo **T** přesune jen vybrané uzly, dva nebo více, třeba ty uvnitř rámce, který se jim nepřizpůsobí. Uzly jednoho sloupce zůstanou shora dolů v pořadí, v jakém jste je měli, leda by se v jiném křížilo méně spojení. Pokaždé je to jediná změna, kterou vrátíte zpět jedním krokem.

## Co si pamatuje inspektor

Co změníte v polích **inspektoru**, u uzlu, spojení, rámce nebo poznámky, se uloží, až když stisknete tlačítko pro uložení pod nimi; barva a štítky se změní hned. Když předtím vyberete něco jiného, napsané se neztratí: řádek nad plátnem pojmenuje položku a nabídne **Vrátit se k úpravám**, kde znovu najdete, co jste napsali, a **Zahodit**. Uchová se, dokud kartu prohlížeče znovu nenačtete nebo nezavřete, nebo dokud se neodhlásíte.

## Čím je to podmíněno?

To, co musí platit, aby tok došel do uzlu, bývá rozptýlené v podmínkách před ním, někdy i na několika tabulích. Část inspektoru **Čím je to podmíněno?** u uzlu i u spojení je shromáždí. Tlačítko **Zobrazit vysvětlení** ukáže cestu od vstupu tabule, nebo od vstupu jiné tabule či projektu, pokud žádná cesta od vstupu tabule nemůže být nikdy otevřená, s každou podmínkou na ní vyjádřenou běžnými slovy a se všemi skripty, které zapisují to, co podmínky čtou. Pokud tam tok nikdy nemůže dojít, řekne, která podmínka nemůže být nikdy splněna, například proto, že vyžaduje změnu proměnné, kterou žádný skript nezapisuje, nebo že tam nevede vůbec žádná cesta. Podmínky každého spojení posuzuje samostatně, takže nepozná dvě podmínky na cestě, z nichž každá splněna být může, ale nikdy ne jedna po druhé; to ukáže režim hraní. Co vrátí funkce hry, ví jen hra, takže podmínku, která ji volá, bere jako splnitelnou, pokud by nebyla nesplnitelná při jakékoli vrácené hodnotě. Hra, která proměnnou nastaví sama nebo začne tok v uzlu podle vlastní volby, může otevřít i to, co samotný projekt nechává uzavřené.

## Uspořádání proměnných

Proměnné projektu jsou v části *Proměnné* uvedené ve **složkách**, které jen uspořádávají seznam: klíč proměnné je stejný, ať je v kterékoli složce, a její přesun nezmění nic, co ji používá. **Řazení** seznamu je místo toho seřadí podle toho, jak moc se používají, **Nejvíce používané první** nebo **Nejméně používané první**, každou s tím, na kolika místech se čte a mění, čímž najde proměnné, které už nic nepoužívá. Volba **Uspořádat** ukáže editorovi proměnné, které seznam ukazuje, jak je nechá jeho filtr a řazení, každou s popisem ve vlastním poli a se zaškrtávacím políčkem: upraví popisy mnoha proměnných najednou a **Přesunout do složky…** přesune zaškrtnuté. Nic se neuloží, dokud nestiskne **Uložit změny**, které je uloží všechny společně, takže je jedno vrácení zpět vrátí všechny.

## Vlastní klávesy

Libovolnému příkazu můžete dát vlastní klávesy místo obvyklých. Příkazy vypisuje stránka **Klávesové zkratky** vašeho účtu: u příkazu zvolte **Přidat klávesu** a klávesy stiskněte. Přibudou k těm, které už má; každou z nich odebere **×** vedle ní. **Obnovit** vrátí příkazu jeho obvyklé klávesy. Příkaz může mít nejvýše čtyři klávesy. Uchovává je váš účet, takže fungují na každém zařízení, na kterém se přihlásíte, a ukazuje je **?** na tabuli i příkazy, které otevře Ctrl+K nebo ⌘K.

- Příkaz, který funguje kdekoli na stránce, potřebuje ke klávese Ctrl, na Macu Cmd nebo Ctrl.
- Příkaz plátna může mít i samotnou klávesu, například **E** nebo **+**, která funguje, když má plátno fokus.
- Součástí zkratky nemůže být Alt, na Macu Option, ani klávesa Windows nebo Search a znak, který není písmeno ani číslice, například **+**, nelze držet s Ctrl nebo Cmd.
- Klávesu, kterou už má jiný příkaz, Storycreep odmítne a uvede jeho název: nejdřív ji odeberte tam.
- Odmítne i klávesu, kterou si nechává pro sebe prohlížeč nebo systém, a to kterýkoli, protože vás vaše klávesy následují do všech, a u příkazu, který funguje i při psaní, také klávesu, kterou používá editor textu ve Storycreep, například Ctrl+Shift+8.

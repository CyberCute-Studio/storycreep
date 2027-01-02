---
title: Vydání a playtesty
description: Co s vydáním, jakmile je publikované. Vraťte k němu koncept nebo ho nechte někoho bez účtu zahrát v prohlížeči pomocí odkazu na playtest.
---

Publikování promění koncept projektu ve **vydání**, které se nikdy nemění, jak popisuje [narativní model](/docs/narrative-model#vydání), a jak vydání publikovat, ukazuje stránka [Začínáme](/docs/getting-started#publikování-vydání). Tato stránka je o tom, co následuje: jak vrátit koncept k některému vydání a jak nechat vydání zahrát v prohlížeči.

## Obnovení konceptu

Vlastník nebo správce projektu může koncept vrátit k některému vydání: **Obnovit** u připraveného vydání v části *Vydání* obě podoby porovná a vypíše, co by se v konceptu změnilo. Nic se nezmění, dokud to nepotvrdíte tlačítkem **Obnovit koncept**, a pokud mezitím koncept někdo změnil, Storycreep porovnání zopakuje a zeptá se znovu. Obnovený koncept obsahuje tabule, uzly, spojení, proměnné, komponenty a funkce vydání a to, co vydání nemá, se přesune do koše projektu, kromě funkcí, které se smažou. Co žádné vydání neobsahuje, zůstane, jak je: složky, barvy, velikosti, popisy tabulí a komponent a questy, a také název projektu. Zůstanou i komentáře, rámce a poznámky, jen ty, které patří k něčemu, co se přesune do koše, se tam přesunou také. **Zpět** vrátí celé obnovení jedním krokem, dokud někdo jiný nezmění něco z toho, co obnovení změnilo.

## Odkazy na playtest

**Odkaz na playtest** umožní zahrát si vydání v prohlížeči i někomu bez účtu. Vlastník, správce nebo editor projektu ho vytvoří tlačítkem **Odkaz na playtest** u připraveného vydání v části *Vydání*: pojmenuje ho, zvolí, jak dlouho bude fungovat, nejvýše 90 dní, a může nastavit heslo o délce alespoň 8 znaků, které nepatří k nejběžnějším a které pak testeři před hraním zadají. Odkaz se zobrazí jen jednou, proto si ho hned zkopírujte.

Tester vidí to, co by viděl hráč: kdo mluví, text a volby, a může se vrátit o krok zpět nebo začít znovu. Vydání se hraje v jeho prohlížeči stejně jako ve hře, takže mu odkaz zpřístupní celé vydání, i scény, ke kterým se nedostane. Nic jiného z projektu mu nezpřístupní. Neběží tam hra, která by odpověděla na její [funkce](/docs/narrative-model#funkce-hry), a tak každé jejich volání vrátí `false`, 0 nebo prázdný text.

Pod příběhem **Odeslat zpětnou vazbu** zveřejní, co tester napíše, jako komentář u uzlu, na kterém právě je. Komentář uvádí, že ho napsal tester, se jménem, pokud ho zadal, hrané vydání a název odkazu. Členové na něj odpovídají a řeší ho jako každý jiný komentář, tester ale jejich odpovědi nevidí. Nikdo ho nemůže upravit a smazat ho může každý, kdo smí vytvářet odkazy na playtest.

Část *Vydání* uvádí všechny odkazy na playtest projektu, ať je vytvořil kdokoli, a říká, které z nich nefungují. **Zneplatnit** odkaz okamžitě zastaví: nic dalšího neotevře a nepřijme další zpětnou vazbu, kdo už ale hraje, může dohrát. Odkaz také nefunguje, dokud ho člen, který ho vytvořil, nesmí vytvořit, například když se jeho role změní na komentátora, a zneplatní se, když je člen odebrán z pracovního prostoru.

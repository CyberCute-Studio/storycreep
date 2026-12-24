---
title: Začínáme
description: Spusťte Storycreep s Docker Compose, nastavte ho, otevřete ukázkový projekt, vyzkoušejte ho v režimu hraní, napište rozhovor, publikujte první vydání a stáhněte ho do hry v Godotu.
---

Storycreep je nástroj pro psaní větvených dialogů a příběhů pro hry. Autoři rozkládají příběh do uzlů na tabulích, podmiňují jeho volby podmínkami a jeho stav uchovávají v typovaných proměnných a v atributech jeho postav a předmětů. Hra čte publikované vydání projektu, a to doplňkem pro Godot nebo ze souborů JSON publikovaného formátu.

Tato stránka vás provede od úplného začátku až k prvnímu vydání ve hře. Názvy ovládacích prvků uvádí tak, jak je ukazuje česká verze nástroje; jazyk si zvolíte v části **Účet** v poli **Jazyk**. Pokud si raději krok za krokem vytvoříte malou hru, tutoriál [Vaše první hra](/docs/first-game) končí běžící scénou v Godotu.

## Vyzkoušení ukázky

Chcete-li se nejdřív rozhlédnout, aniž byste cokoli instalovali, otevřete [ukázku](/demo): ukázkový projekt ve skutečném editoru, ve vašem prohlížeči a bez účtu. Pište repliky a spojujte je, podmiňte volbu podmínkou, zahrajte si příběh a podívejte se, co o něm řekne kontrola a zobrazení závislostí. Co potřebuje server, například publikování, komentáře a obrázky, tu nefunguje a říká proč.

Ukázka zůstává ve vašem prohlížeči a nikam se neposílá. Zavřením karty skončí. Po novém načtení stránky **Pokračovat, kde jste skončili** naváže na vaše změny a **Začít znovu** otevře ukázkový projekt v původní podobě. Chcete-li ukázku z prohlížeče hned odstranit, zvolte v jejím záhlaví **Začít znovu…** a pak **Smazat a odejít**. Co po sobě zanechá ukázka v kartě, kterou jste jen zavřeli, se smaže, až v tomto prohlížeči o den nebo více později otevřete ukázku nebo Storycreep na stejné adrese.

## Spuštění Storycreep

Storycreep je jeden obraz kontejneru a databáze PostgreSQL. Na počítači s Docker Engine 25 nebo novějším a Docker Compose 2.20.2 nebo novějším:

1. Stáhněte [`docker-compose.yml`](../../../../../deploy/docker-compose.yml) a [`.env.example`](../../../../../deploy/.env.example) do samostatného adresáře a zkopírujte `.env.example` do `.env`.
2. Nastavte v `.env` proměnnou `POSTGRES_PASSWORD`. Dobré heslo vytvoří `openssl rand -hex 32`.
3. V tomto adresáři Storycreep spusťte:

   ```sh
   docker compose up -d
   ```

4. Jakmile `docker compose ps` ukazuje obě služby jako `healthy`, vypište kód nastavení, který server zapisuje do svého protokolu, dokud nastavení neskončí:

   ```sh
   docker compose logs app | grep setup_code
   ```

   V PowerShellu udělá totéž `docker compose logs app | Select-String setup_code`.

5. Otevřete <http://localhost:7777>, kde se zobrazí **Nastavení aplikace Storycreep**. Zadejte **Kód nastavení**, své jméno, e-mailovou adresu a dvakrát heslo o délce alespoň 12 znaků, k tomu **Název pracovního prostoru**, a zvolte **Dokončit nastavení**. Tím vytvoříte svůj účet, který spravuje instanci, a svůj pracovní prostor, a budete přihlášeni.

Instance odpovídá jen na tomto počítači. Aby se k ní dostali další lidé a další počítače, poskytujte ji přes HTTPS, jak popisuje [<span lang="en">Serving over HTTPS</span>](/docs/self-hosting#serving-over-https): s Caddy, kterého publikované soubory spouštějí za vás, to jsou dva soubory a dvě nastavení navíc. Zbytek, tedy e-mail, nahrané soubory, zálohy a upgrady, popisuje [<span lang="en">Self-hosting</span>](/docs/self-hosting).

## Otevření ukázkového projektu

Stránka **Projekty** vašeho pracovního prostoru nabízí po **Nový projekt** a **Importovat projekt** také **Otevřít ukázkový projekt**. Ta přidá a otevře *The Lighthouse Keeper*, krátký příběh na třech tabulích, *Harbour Intro*, kde začíná, *Elara — First Meeting* a *Harbourmaster*, s proměnnými, postavami, podmínkami a skripty. Nechte si ho jako místo na zkoušení: kdykoli ho můžete otevřít znovu jako čerstvou kopii.

Stránky projektu jsou v jeho navigaci, mimo jiné **Tabule**, **Proměnné**, **Komponenty**, například jeho postavy, **Kontrola** a **Vydání**. Otevřete *Harbour Intro* z části **Tabule**.

## Vyzkoušení v režimu hraní

Klikněte na prázdné místo tabule, aby tabule přijímala klávesy, a stiskněte **P**, nebo zvolte **Hrát od vstupního uzlu tabule** v nabídce prázdného místa tabule, kterou otevřete kliknutím pravým tlačítkem, podržením prstu nebo, když není nic vybráno, klávesami Shift+F10, a projděte příběh tak, jak by ho prošla hra. Panel **Hraní** ukazuje každou repliku, nabízí jako tlačítka volby, jejichž podmínky platí, nebo **Pokračovat**, kde z repliky vede jedna cesta bez popisku, spouští skripty a sleduje skoky mezi tabulemi. Jeho **Hodnoty** ukazují všechny proměnné a běhové atributy a umožňují je měnit, takže větev vyzkoušíte, aniž byste k ní příběh znovu dohrávali. **Krok zpět** vrátí volbu, **Restartovat** začne znovu a **Zastavit**, nebo Shift+P na tabuli, hraní ukončí.

Chcete-li hrát od jiného uzlu, vyberte ho a stiskněte **P**, nebo zvolte **Hrát odsud** v jeho nabídce.

## Napsání rozhovoru

V části **Tabule** zvolte **Nová tabule**, pojmenujte ji a zvolte **Vytvořit tabuli**. Otevřete ji ze seznamu. Na tabuli:

- **Přidat** přidá uzel, stejně jako klávesy **E**, **B** a **J**, když předtím kliknete na prázdné místo tabule: **Prvek**, tedy repliku příběhu, **Větvení**, které vybírá další cestu podle svých podmínek, nebo **Skok**, který pokračuje v uzlu jiné tabule nebo téže.
- Dvakrát klikněte na prvek, nebo ho vyberte a stiskněte Enter, napište jeho text a zvolte **Uložit text**. **Inspektor**, který otevře jeho tlačítko nad tabulí, nebo po kliknutí na uzel klávesa **I**, nastavuje **Název** uzlu, **Druh** prvku, **Dialog** nebo **Vyprávění**, a **Mluvčí** repliky dialogu, tedy komponentu projektu; u prvku, ve kterém příběh končí, zaškrtněte **Tok tady končí** a zvolte **Uložit uzel**.
- Přetažením úchytu na pravém okraji vybraného prvku na jiný uzel je spojíte; přetažením na prázdné místo zvolíte druh uzlu, který se tam vytvoří a spojí. Nebo prvek vyberte na tabuli a stiskněte **C**, které v inspektoru otevře pole **Spojit s**, kde uzel vyberete, a **Spojit** je spojí.
- Spojení, která z prvku vycházejí, jsou volby hráče. Vyberte jedno a stisknutím Enter ho otevřete v inspektoru: jeho **Popisek** je text, který hráč vybírá, jeho **Podmínka** říká, kdy se volba nabízí, například `coins >= 10`, a jeho skript **Při průchodu** mění stav, když hráč volbu vybere, například `coins -= 10`. Zvolte **Uložit spojení**.

**Proměnné** v navigaci projektu vytvářejí proměnné, které podmínky a skripty používají: **Nová proměnná** s poli **Klíč**, **Typ** a **Výchozí hodnota**; zvolte **Vytvořit proměnnou**. [Narativní model](/docs/narrative-model) vysvětluje jednotlivé části projektu a [jazyk výrazů](/docs/reference/expression-language) to, co mohou podmínky a skripty říkat.

Klikněte na prázdné místo tabule a stiskněte **?** pro její klávesové zkratky, nebo Ctrl+K či ⌘K pro všechny příkazy stránky podle jejich názvů. **Scénář** vedle názvu tabule ukazuje tabuli jako scénář, který můžete číst a upravovat jen klávesnicí.

Nová tabule nemá vstupní uzel, ve kterém začíná její tok. Otevřete nabídku jejího prvního uzlu kliknutím pravým tlačítkem, podržením prstu nebo, s vybraným uzlem, klávesami Shift+F10 a zvolte **Nastavit jako vstup tabule**, nebo uzel vyberte a zvolte totéž v části **Vstup** v inspektoru. Typ uzlu pak na jeho kartě i ve scénáři uvádí **Vstup tabule** a od té doby **P**, když není nic vybráno, hraje tabuli odtud, stejně jako hra, která tabuli spustí bez určení uzlu.

## Kontrola projektu

**Kontrola** vypisuje, co je v projektu špatně, už během psaní: chyby, například podmínku, která uvádí proměnnou, jež už neexistuje, a ty blokují publikování, a varování a informace, například uzel, ke kterému nevede žádný tok, které můžete **Ztlumit**, pokud jsou záměrné. Ukázkový projekt má jedno varování schválně: jeho proměnná `heard_rumour` se nastavuje, ale nikdy nečte.

## Publikování vydání

Vydání je snímek celého projektu s verzí a poznámkou, který se už nikdy nemění: hra dodává vydání, ne koncept, který autoři dál mění.

1. V části **Vydání** zvolte **Publikovat**. Dialogové okno nejprve koncept zkontroluje. Chyby publikování blokují a ukáže je **Otevřít kontrolu projektu**. U varování zaškrtnete, že jste je vzali na vědomí, jako u jediného varování ukázkového projektu.
2. Ponechte navrženou **Verzi**, pro první vydání `0.1.0`, nebo zadejte jinou, například `1.0.0`, ve tvaru MAJOR.MINOR.PATCH; zadejte **Poznámku k vydání** o tom, co vydání obsahuje; a zvolte **Publikovat**.
3. Vydání je uvedeno jako **Sestavuje se**, dokud vznikají jeho soubory, a pak jako **Připraveno**. **Zobrazit** ho ukáže a **Stáhnout** stáhne jeho soubory jako zip.

## Vydání ve hře

[Doplněk pro Godot](/docs/godot) stahuje vydání projektu do hry v Godotu od verze 4.3 a hraje je svým běhovým prostředím, které se řídí stejnými pravidly jako režim hraní. Doplněk mluví jazykem editoru Godot, česky nebo anglicky; ovládací prvky Godotu samotného tato stránka uvádí anglicky:

1. Stáhněte doplněk, `storycreep-godot-<verze>.zip`, z nejnovějšího vydání s názvem „<span lang="en">Storycreep for Godot</span>“ na [GitHubu](https://github.com/CyberCute-Studio/storycreep/releases) a rozbalte ho. Ve složce stejného názvu, kterou obsahuje, najděte `addons/storycreep` a tuto složku `storycreep` zkopírujte do složky `addons` v projektu hry, kterou vytvořte, pokud ji nemá, aby byl doplněk v `res://addons/storycreep/`. Zapněte ho v **<span lang="en">Project → Project Settings → Plugins</span>**. Další způsoby popisuje [<span lang="en">Installing</span>](/docs/godot#installing).
2. V panelu **Storycreep** editoru, na jeho kartě **Připojení**, vložte jako **URL instance** adresu kterékoli stránky projektu ve Storycreep, která zároveň určuje projekt, a zvolte **Uložit do connection.json**, což ji uloží spolu s hrou. Přes nešifrované HTTP se doplněk připojí jen k adrese vašeho počítače nebo místní sítě, například `http://localhost:7777`, pokud na téže kartě nepovolíte nešifrované HTTP k instanci.
3. Ve Storycreep vytvořte v části **Účet → Tokeny API** tlačítkem **Vytvořit token** token API pracovního prostoru projektu s oprávněním `snapshot:read`, které čte vydání. Zobrazí se jen jednou: zkopírujte ho, vložte ho na kartě **Připojení** panelu a zvolte **Uložit pro tento projekt** a pak **Otestovat připojení**.
4. Na kartě **Vydání** zvolte **Obnovit**, vyberte vydání a zvolte **Prohlédnout změny**, což na kartě **Změny** ukáže, co použití vydání změní. **Použít…** po vašem potvrzení zapíše jeho soubory do `res://storycreep/`.
5. Přidejte do scény uzel `StorycreepRuntime` a spusťte příběh ze skriptu, jak ukazuje [<span lang="en">Running the narrative</span>](/docs/godot#running-the-narrative). `start()` bez argumentů začne ve vstupu projektu, tedy v uzlu, který vlastník nebo správce projektu označí volbou **Nastavit jako vstup projektu** v nabídce uzlu nebo v části **Vstup** v inspektoru a jehož typ pak uvádí **Vstup projektu**, nebo **Vstup tabule a projektu**, je-li zároveň vstupním uzlem své tabule. Vstupem ukázkového projektu je první uzel tabule *Harbour Intro*, který je obojím.

Hra jiného enginu čte soubory vydání, které popisují [schémata JSON](/docs/reference/schemas), nebo je stahuje přes [REST API](/docs/reference/api).

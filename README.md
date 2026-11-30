# Docházka

Mobilní webová aplikace (PWA) pro evidenci docházky a spolujízdy.

- **Docházka** – příchod/odchod, odpracovaný čas (7,57 h i 7h 34m), automatické přestávky, přesčasy a saldo, absence, svátky Hessen, export CSV, záloha JSON. Data zůstávají jen v telefonu.
- **Spolujízda** – sdílená přes Supabase: pool lidí a aut, týden (neděle tam / pátek zpět), plánování dopředu („hledám místo“, „jedu“), cena za osobu (dělení počtem lidí nebo sedadel), vzájemně započtené dluhy a platby. Každý má vlastní přihlášení, nové členy schvaluje správce. Pro účastníky je samostatná stránka `spolujizda.html`.

## Nastavení Supabase (jednou)
1. SQL Editor → vložit obsah `supabase/schema.sql` → Run.
2. Authentication → Sign In / Providers → Email → vypnout **Confirm email**.
3. První zaregistrovaný uživatel je automaticky správce.

Workflow `.github/workflows/keepalive.yml` denně pinguje databázi, aby se bezplatný projekt neuspal.

## Instalace do telefonu
Otevři stránku aplikace v prohlížeči a zvol **Přidat na plochu** (Android: menu ⋮, iPhone: Safari → Sdílet).

## Vývoj
Bez build kroku – čisté HTML/CSS/JS moduly.

```
python3 -m http.server 8000   # spustit lokálně
npm test                      # testy výpočtů
```

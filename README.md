# Docházka

Mobilní webová aplikace (PWA) pro evidenci docházky a spolujízdy.

- **Docházka** – příchod/odchod, odpracovaný čas (7,57 h i 7h 34m), automatické přestávky, přesčasy a saldo, absence, svátky Hessen, export CSV, záloha JSON. Data zůstávají jen v telefonu.
- **Spolujízda** – připravuje se (sdílená přes Supabase).

## Instalace do telefonu
Otevři stránku aplikace v prohlížeči a zvol **Přidat na plochu** (Android: menu ⋮, iPhone: Safari → Sdílet).

## Vývoj
Bez build kroku – čisté HTML/CSS/JS moduly.

```
python3 -m http.server 8000   # spustit lokálně
npm test                      # testy výpočtů
```

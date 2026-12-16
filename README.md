# Delta 68 – förstapersonsskjutspel i webbläsaren

Ett förstapersonsskjutspel som utspelar sig i Vietnam i juni 1968. Du spelar en amerikansk spanare
som landsätts med helikopter i djungeln, tar sig över en flod, förbi risfälten och in i en by, och
sedan håller landningszonen tills helikoptern hämtar dig.

Uppdraget och alla personer, enheter och platser i spelet är påhittade. Spelet skildrar inga
verkliga händelser.

All grafik och allt ljud skapas procedurellt när spelet laddas. Det finns inga nedladdade
texturer, modeller eller ljudfiler (se [CREDITS.md](CREDITS.md)).

## Starta spelet

Du behöver [Node.js](https://nodejs.org/) 20.19 eller senare (eller 22.12 och senare) och en modern webbläsare med WebGL 2,
till exempel Chrome, Edge eller Firefox.

```bash
npm install
```

```bash
npm run dev
```

Öppna adressen som Vite skriver ut, normalt `http://localhost:5173/`. Första laddningen tar några
sekunder medan terräng, vegetation, texturer, navigeringsnät och ljud genereras.

Klicka på **Starta uppdraget** i huvudmenyn. Muspekaren låses då till spelet. Tryck **Esc** för att
pausa och frigöra pekaren.

## Bygga

```bash
npm run build
```

Kommandot kör först en typkontroll (`tsc --noEmit`) och bygger sedan till mappen `dist/`. Bygget
använder relativa sökvägar och kan läggas på vilken statisk webbserver som helst. Testa bygget
lokalt med:

```bash
npm run preview
```

Övriga kommandon:

| Kommando | Vad det gör |
| --- | --- |
| `npm run typecheck` | Typkontroll med strikt TypeScript |
| `npm run lint` | ESLint över hela projektet |

## Kontroller

| Tangent | Funktion |
| --- | --- |
| W A S D / piltangenter | Gå |
| Shift | Springa |
| Mellanslag | Hoppa |
| C | Huka (växla) |
| Z | Ligga ned (växla) |
| Q / E | Luta åt vänster / höger |
| Vänster musknapp | Skjut |
| Höger musknapp | Sikta |
| R | Ladda om |
| B | Byt eldläge (M16A1: automateld/enkelskott) |
| 1–5 / mushjul | Byt vapen |
| G | Kasta handgranat |
| F | Hämta ammunition från lådor |
| Esc / P | Paus |
| F3 | Visa bildfrekvens och felsökningsinformation |

Huka ligger på C och inte på Ctrl, eftersom Ctrl+W stänger fliken i webbläsaren.

### Vapen

1. **M16A1**: automatkarbin med automateld och enkelskott
2. **M1911A1**: pistol
3. **M60**: kulspruta
4. **Ithaca 37**: pumphagelgevär som laddas en patron i taget
5. **M79**: granatgevär

Handgranaterna (M26) kastas med G. Ammunitionslådor finns vid landningszonen, vid vadstället, vid
risfälten och i byn. Varje låda räcker till två påfyllningar.

## Uppdraget

1. Ta dig från landningszonen genom djungeln till vadstället.
2. Slå ut ställningen vid vadstället.
3. Följ stigen förbi risfälten mot byn.
4. Säkra byn. Bunkrar och tunnelingångar finns mellan pålhusen.
5. Ta dig till hämtningsplatsen.
6. Håll landningszonen mot motanfallet tills helikoptern landar.
7. Gå ombord på helikoptern.

Kompassen överst på skärmen pekar mot nästa mål. Hälsan återhämtar sig långsamt när du inte tar
skada. Om du stupar fortsätter du från senaste kontrollpunkten.

## Fienderna

Fienderna patrullerar, blir misstänksamma, anfaller, söker skydd, flankerar och letar efter dig
när de tappat bort dig. De ser inom ett synfält som tät vegetation och högt gräs skymmer. De hör
skott och fotsteg och varnar resten av gruppen. Svårighetsgraden påverkar hur snabbt de reagerar,
hur träffsäkra de är och hur mycket skada de gör.

## Inställningar

Inställningarna sparas i webbläsaren (localStorage). Du når dem från huvudmenyn och pausmenyn:

- svårighetsgrad (lätt, normal, svår)
- tid på dygnet (dag eller skymning)
- regn
- grafikkvalitet (låg, medel, hög); ändringen gäller efter omladdning av sidan
- synfält, muskänslighet och inverterad Y-led
- visning av bildfrekvens
- volym för allt ljud, effekter och miljöljud

Grafikkvaliteten styr upplösningsskala, skuggkaskader och skuggupplösning, SSAO, god rays,
kantutjämning, vegetationstäthet och siktavstånd. **Låg** är tänkt för bärbara datorer med
integrerad grafik och **Hög** för datorer med separat grafikkort.

### URL-parametrar

| Parameter | Effekt |
| --- | --- |
| `?quality=low`, `medium` eller `high` | Väljer grafikkvalitet för sessionen |
| `?debug` | Visar felsökningsöverlägget och exponerar `window.__game` |

## Teknik

- TypeScript (strikt läge), Vite och Three.js r187
- Rapier (`@dimforge/rapier3d-compat`) för kollisioner, karaktärsstyrning och strålkastning
- recast-navigation för navigeringsnät och folkmassestyrning, byggt i en web worker
- postprocessing och N8AO för SSAO, bloom, god rays och ACES-tonmappning, plus en egen
  filmeffekt med korn, vinjett och färgtoning
- Web Audio via Three.js `AudioListener` och `PositionalAudio`, med ljud som syntetiseras vid start

### Mappstruktur

```
src/
  core/      motorns grund: händelsebuss, inmatning, fysik, inställningar, matematik
  world/     terräng, vegetation, vatten, väder, ljus, byn, helikoptern
  render/    renderare, materialpatchning (CSM, dimma), efterbehandling
  player/    rörelse, kamera, hälsa
  weapons/   vapendata, vapensystem, modeller, projektiler, ammunitionslådor
  ai/        fiender: perception, beslut, skytte, grupper, navigering, rendering
  combat/    skadesystem
  fx/        partiklar, mynningsflammor, hylsor, spårljus, hål
  audio/     ljudsyntes, ljudmotor och spelets ljuddesign
  game/      spelets tillstånd och uppdraget
  ui/        HUD, kompass, menyer, laddningsskärm
```

Systemen pratar med varandra genom en typad händelsebuss (`src/core/GameEvents.ts`). Vapen, spelare
och fiender skickar händelser som ljud, HUD och fiendernas hörsel lyssnar på.

# Tillgångar och upphov

Spelet innehåller inga nedladdade eller inköpta tillgångar: inga texturfiler, 3D-modeller,
HDRI-bilder, typsnitt eller ljudfiler. Allt nedan genereras av spelets egen kod när sidan laddas.
Därför behövs inga CC0-tillgångar från Poly Haven, ambientCG, Kenney eller Quaternius, och det
finns inga tredjepartslicenser för innehåll att ange.

## Grafik

| Tillgång | Hur den skapas | Källkod |
| --- | --- | --- |
| Terräng (1 × 1 km), flodfåra, stigar, risfältsterrasser | Höjdfält från brusfunktioner och kartlayout | `src/world/Terrain.ts`, `src/world/Layout.ts` |
| PBR-texturer: djungelmark, lera, gräs, stig, sten, bark, palmbark, bambu, plank, halmtak, flätverk, sandsäckar, metall, vapenträ, tyg, vatten, stockar, hud | Recept av brus och mönster som bakas till färg-, normal- och råhetskartor i web workers | `src/world/textures/` |
| Löv- och grässtrukturer | Ritas på canvas till en atlas | `src/world/vegetation/FoliageAtlas.ts` |
| Träd, palmer, bambu, ormbunkar, storbladiga växter, buskar, högt gräs, ris, stenar, stockar | Geometri byggd i kod med flera detaljnivåer | `src/world/vegetation/` |
| Pålhus, bunkrar, vakttorn, tunnelingångar, sandsäcksvärn | Geometri byggd i kod | `src/world/Village.ts`, `src/world/StructureBuilder.ts` |
| Flod och risfält med reflektioner och strömmande vatten | Egen shader | `src/world/Water.ts` |
| Himmel och omgivningsljus | Three.js `Sky`-shader och en procedurell omgivningsscen som förfiltreras med PMREM | `src/world/Environment.ts` |
| Helikopter | Primitiver som slås ihop med vertexfärger | `src/world/Helicopter.ts` |
| Förstapersonsvapen: M16A1, M1911A1, M60, Ithaca 37, M79, M26, AK-47, Typ 54, RPD, SKS, B40 och Typ 67-stavgranat | Geometri byggd i kod med en egen modelleringsverktygslåda (profiler, svarvade former, rundade lådor, projicerade UV-koordinater) och de procedurella metall-, trä- och plasttexturerna | `src/weapons/models/`, `src/weapons/WeaponModels.ts` |
| Händer och ärmar i förstapersonsvy (amerikansk och nordvietnamesisk uniform) | Geometri byggd i kod | `src/weapons/models/Arms.ts` |
| Soldater (nordvietnamesiska och amerikanska), M1-hjälm, vapen i tredjepersonsvy | Geometri byggd i kod med procedurell animation | `src/ai/EnemyModels.ts`, `src/ai/EnemyPose.ts`, `src/ai/EnemySpawns.ts` |
| Flaggor vid krigslägets punkter (förenklad amerikansk flagga, röd flagga med gul stjärna, neutral flagga) | Ritas på canvas, fladdrar med vertexanimation | `src/game/war/CapturePoint.ts` |
| Krigslägets HUD (förstärkningar, punkter, markörer, dödsflöde, ställning) | HTML och CSS | `src/ui/WarHud.ts`, `src/ui/styles.css` |
| Ammunitionslådor | Geometri byggd i kod | `src/weapons/Pickups.ts` |
| Rök, damm, gnistor, regn, mynningsflammor, hylsor, spårljus, kulhål | Partiklar och geometri i kod | `src/fx/`, `src/world/Weather.ts` |
| Filmkorn, vinjett, färgtoning, skadeflimmer | Egen efterbehandlingseffekt (`FilmEffect`) | `src/render/PostProcessing.ts` |

## Ljud

Alla ljud syntetiseras med egen kod vid start. Byggstenarna är filtrerat brus, sinusoscillatorer,
envelopper och sömlösa loopar. Ljuden räknas ut till ljudbuffertar i webbläsaren.

| Ljud | Källkod |
| --- | --- |
| Skott för varje vapentyp (även AK-47, SKS, RPD, Typ 54 och B40), raketer, explosioner, avlägset artilleri, visslande granater före nedslag | `src/audio/SoundBank.ts` |
| Kulträffar och fotsteg för varje yta, kulvisslingar, kroppar och vapen som faller | `src/audio/SoundBank.ts` |
| Mekaniska ljud: magasin, slutstycke, pumprepetering, eldväljare, hylsor, sprint | `src/audio/SoundBank.ts` |
| Helikopterrotor, radiobrus och squelch, hjärtslag | `src/audio/SoundBank.ts` |
| Djungel på dagen (cikador) och i skymningen (syrsor), fåglar, grodor, regn, flod | `src/audio/SoundBank.ts` |
| Utomhusklang med ekon från kullarna (impulssvar) | `src/audio/AudioSystem.ts` |
| DSP-verktyg (filter, brus, envelopper, loopar) | `src/audio/dsp.ts` |

## Typsnitt

Gränssnittet använder systemets typsnitt (`Courier New` eller annat monospace-typsnitt som redan
finns i datorn). Inga typsnitt laddas ned.

## Programbibliotek

Biblioteken nedan används som kod, inte som innehåll. De installeras via npm och följer med
bygget under sina egna licenser.

| Bibliotek | Version | Licens | Användning |
| --- | --- | --- | --- |
| [three](https://github.com/mrdoob/three.js) | 0.187.0 | MIT | Rendering, ljud (`AudioListener`, `PositionalAudio`), tilläggen `Sky`, `CSM` och `BufferGeometryUtils` |
| [@dimforge/rapier3d-compat](https://github.com/dimforge/rapier.js) | 0.21.0 | Apache-2.0 | Fysik, kollisioner, karaktärsstyrning |
| [postprocessing](https://github.com/pmndrs/postprocessing) | 6.39.6 | Zlib | Effektramverk, bloom, god rays, SMAA och ACES-tonmappning |
| [n8ao](https://github.com/N8python/n8ao) | 2.1.1 | ISC | SSAO |
| [recast-navigation](https://github.com/isaac-mason/recast-navigation-js) med `@recast-navigation/three` | 0.44.0 | MIT | Navigeringsnät och folkmassestyrning för fienderna |

Verktyg som bara används vid utveckling: [Vite](https://vite.dev/) (MIT),
[TypeScript](https://www.typescriptlang.org/) (Apache-2.0), [ESLint](https://eslint.org/) (MIT) och
[typescript-eslint](https://typescript-eslint.io/) (MIT).

## Innehåll

Uppdraget, platserna, förbanden och alla personer i spelet är påhittade. Vapen- och
helikoptermodellerna är förenklade tolkningar som har gjorts från grunden.

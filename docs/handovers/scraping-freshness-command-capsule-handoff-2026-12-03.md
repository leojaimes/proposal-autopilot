# Handoff: Vigencia de Scraping, Cápsula de Comandos e Histórico de Corridas

**Fecha:** 2026-12-03  
**Estado:** En progreso — Fases 0 y 1 iniciadas bajo flujo `/backlog` → `/story` → `/pair` (`AGENTS.md`).

---

## 1. Hallazgos de Auditoría (Código + PostgreSQL `localhost:5438`)

* **Proveedor activo:** `UPWORK_SCRAPING_PROVIDER=APIFY` (`flash_mage/upwork`), `LINKEDIN_SCRAPING_PROVIDER=LAMBDA`.
* **Por qué vacantes antiguas seguían #1:** `executeBatchPipeline` solo actualiza los items devueltos en `rawJobs` (los más recientes). El resto del histórico en PostgreSQL mantenía `overallScore` y `recencyScore` congelados mientras `GET /api/scraping/report` ordena todo el histórico por `fitScore` descendente.
* **Esquemas y degradación silenciosa:**
  * Conviven payloads de `flash_mage/upwork` y `hyperbach` (212 registros históricos en `Armando Russi Studio`).
  * Vacantes bloqueadas con `job_status: "Login required"` (`client_activity: null`) se guardaban como `proposalsCount: 0, proposalsCountKnown: false` y `/report` las mostraba como `0 prop.` al no validar `proposalsCountKnown`.

---

## 2. Completado y Verificado en esta Sesión

### H0a — Cápsula flotante *Dynamic Island* (Opción B)
* Creado [command-capsule.component.ts](file:///d:/SpotlightProjects/proposal-autopilot/frontend/src/app/features/dispatch/command-capsule.component.ts) + [command-capsule.component.spec.ts](file:///d:/SpotlightProjects/proposal-autopilot/frontend/src/app/features/dispatch/command-capsule.component.spec.ts).
* Removidos `Scrapear` y `Re-evaluar ($0)` de [app-sidebar.component.ts](file:///d:/SpotlightProjects/proposal-autopilot/frontend/src/app/features/navigation/app-sidebar.component.ts) + [app-sidebar.component.spec.ts](file:///d:/SpotlightProjects/proposal-autopilot/frontend/src/app/features/navigation/app-sidebar.component.spec.ts).
* Integrado `<app-command-capsule>` en [app.component.ts](file:///d:/SpotlightProjects/proposal-autopilot/frontend/src/app/app.component.ts) con `flex-1 min-h-0` en `<main>`.

### H0b — Histórico de scrapings (fecha/hora, duración y coste)
* Extendido `BatchRun` en [schema.prisma](file:///d:/SpotlightProjects/proposal-autopilot/backend/prisma/schema.prisma) (`platform`, `provider`, `costUsd`, `apifyRunId`) y aplicada migración no bloqueante [migration.sql](file:///d:/SpotlightProjects/proposal-autopilot/backend/prisma/migrations/20261203102000_add_batch_run_cost_and_provider/migration.sql) (`SET lock_timeout = '3s';`).
* Expuesto `usageTotalUsd` y `runId` en [apify.service.ts](file:///d:/SpotlightProjects/proposal-autopilot/backend/src/modules/scraping/apify.service.ts) + [apify.service.spec.ts](file:///d:/SpotlightProjects/proposal-autopilot/backend/src/modules/scraping/apify.service.spec.ts).
* Implementado `GET /api/scraping/history` y persistencia de coste/proveedor en [scraping.controller.ts](file:///d:/SpotlightProjects/proposal-autopilot/backend/src/modules/scraping/scraping.controller.ts) + [scraping.controller.spec.ts](file:///d:/SpotlightProjects/proposal-autopilot/backend/src/modules/scraping/scraping.controller.spec.ts).
* Creado [scraping-history-drawer.component.ts](file:///d:/SpotlightProjects/proposal-autopilot/frontend/src/app/features/dispatch/scraping-history-drawer.component.ts) + [scraping-history-drawer.component.spec.ts](file:///d:/SpotlightProjects/proposal-autopilot/frontend/src/app/features/dispatch/scraping-history-drawer.component.spec.ts) y conectado en [report.service.ts](file:///d:/SpotlightProjects/proposal-autopilot/frontend/src/app/core/services/report.service.ts) y [app.component.ts](file:///d:/SpotlightProjects/proposal-autopilot/frontend/src/app/app.component.ts).

### H1 — Esquema dual (`flash_mage` + `hyperbach`) y `"Login required"`
* Actualizado [apify-job.adapter.ts](file:///d:/SpotlightProjects/proposal-autopilot/backend/src/modules/scraping/adapters/apify-job.adapter.ts) + [apify-job.adapter.spec.ts](file:///d:/SpotlightProjects/proposal-autopilot/backend/src/modules/scraping/adapters/apify-job.adapter.spec.ts) (**4/4** en verde).

### H2 (Paso 1/2) — Upsert no destructivo
* Implementado `buildMonotonicJobUpdateData` en [scraping.controller.ts](file:///d:/SpotlightProjects/proposal-autopilot/backend/src/modules/scraping/scraping.controller.ts) para preservar `proposalsCount`, `postedAt` y `isPaymentVerified` conocidos cuando el re-scrape trae `null`, y registrar `_lastObservedAt` + `batchRun`.

---

## 3. Estado de Pruebas y Builds al Cierre

* **Frontend Karma (`ChromeHeadless`):** `app`, `app-sidebar`, `command-capsule`, `scraping-history-drawer` e `i18n.service` — **15 SUCCESS**. (`npm run build` exitoso).
* **Backend `node --test`:** `apify-job.adapter.spec.ts` (**4/4**), `apify.service.spec.ts` (**1/1**), `scraping.controller.spec.ts` (**9/10**, único fallo preexistente no relacionado en `returns shared market evidence independently of tenant snapshots`). (`npm run build` exitoso).

---

## 4. Próximos Pasos Inmediatos

1. **H2 (Paso 2/2):** Agregar Test 2 en `scraping.controller.spec.ts` (`updates proposalsCount, batchRunId, and _lastObservedAt when re-scrape returns valid observations`).
2. **H3:** Propagar `proposalsCountKnown` real en `GET /api/scraping/report` y UI (`N/D` en lugar de `0 prop.`).
3. **H4:** Sanitizar cláusulas `NOT (...)` en `ApifyService.runUpworkScraperWithMeta`.
4. **H5–H8 (Fase 2–3, `$0`):** Decaimiento temporal automático post-batch, `geoFilterMode`, señales `totalHired` / `totalInvitedToInterview` / `clientHireRate`, filtro de expiradas en `/report` y protección de `Proposal` Top 3 Gold.
5. **H9 (Opcional Fase 4):** Refresco puntual por URL/ID para Top N vigente `<= 48h`.

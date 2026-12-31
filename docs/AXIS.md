# AXIS — motor de inteligencia financiera de Finax

AXIS no es un chatbot. Convierte los datos locales del usuario en una lectura
estructurada: **DATOS → INTERPRETACIÓN → RECOMENDACIÓN → ALTERNATIVAS →
INCERTIDUMBRE → CONCLUSIÓN / SIGUIENTE PASO**. Analiza y recomienda; nunca
ejecuta operaciones (no crea, edita ni borra nada).

El núcleo vive en `lib/axis/` y no depende de React ni de Dexie: se ejecuta y
se prueba en Node. Hay dos motores con el mismo contrato: el **motor local de
reglas** (siempre disponible, offline) y el **motor de IA** (una capa de
interpretación prescindible: si desaparece, Finax sigue igual).

## Flujo

```
Dexie (config, movimientos, objetivos, posiciones)
  └─ FinancialSnapshot ─► buildFinancialContext()  ─► FinancialContext      lib/axis/context.ts
                                                          │
                          AxisInput { context, memory?, market? }
                                                          ▼
                       getAxisEngine('local' | 'ai').analyze(input)            lib/axis/engine.ts
                              │                                  │
  motor local (siempre)       │                                  │  motor de IA (prescindible)   lib/axis/ai-engine.ts
  decide() ─► AxisDecision ─► │                                  │  transporte ─► POST /api/axis ─► AxisLanguageModel (servidor)
  render()                    │                                  │  ante CUALQUIER fallo ─► motor local (core/fallback.ts)
  rules/*  core/decision.ts  compose.ts                          │
                              ▼                                  ▼
                           parseAxisAnalysis (validate.ts) — única puerta hacia la UI
                                                          ▼
                                    AxisResult  = { status: 'analysis', analysis }
                                                | { status: 'no-analysis', message, facts, needs, nextStep }
                                                          ▼
                              hooks/use-axis.ts (cache por instantánea)  ─►  UI (axis-screen, tarjetas)
```

## Arquitectura: AXIS no es Gemini

Principio: **AXIS decide; el modelo de lenguaje, si lo hay, redacta.** Gemini
(o Groq, o ninguno) es un motor lingüístico intercambiable. Arquitectura
objetivo, por capas:

```
Usuario
  ▼
AXIS Conversation   intención estructurada (fase 3)               lib/axis/chat/
  ▼
AXIS Context        datos, nunca conclusiones                     lib/axis/context.ts · lib/market/relevance.ts
  ▼
AXIS Memory         aceptada · conversación · conclusiones        lib/db/axis-*.ts · lib/axis/chat/{memory,history}.ts
  ▼
AXIS Decision       decide(): AxisDecision, solo reglas           lib/axis/core/decision.ts · rules/
  ▼
AXIS Safety         validación estructural (y semántica, fase 2)  lib/axis/validate.ts · chat/validate.ts · chat/secrets.ts
  ▼
AXIS Personality    cómo comunica, nunca qué decide               lib/axis/personality.ts
  ▼
¿Hace falta LLM?    NO → render() local                           lib/axis/compose.ts · chat/local-reply.ts
                    SÍ → AxisLanguageModel                        lib/axis/language/ (fromProvider · noModel)
  ▼
AXIS Response       AxisResult · ChatReply
```

Estado por fases:

- **Fase 0 (hecha)**: tests dorados (`__tests__/golden.test.ts`, 13 escenarios:
  resultado local, respuesta local del chat y peticiones efectivas al modelo)
  y `AxisDecision` (`types.ts`).
- **Fase 1 (hecha, sin cambio de comportamiento)**: `decide()` separado de
  `render()`; `AxisLanguageModel` con `fromProvider` (envuelve Gemini/Groq sin
  tocarlos), `noModel` y `languageModelFromConfig`; prompts ensamblados por
  bloques (`prompts/{contract,safety,memory,output}.ts` + `personality.ts`)
  byte a byte iguales a los originales (`__tests__/prompts.test.ts`);
  `withFallback()` común a los dos motores (`core/fallback.ts`).
- **Fase 2 (hecha, tras flag)**: Decision First en el análisis — con
  `AXIS_DECISION_FIRST=true` el modelo recibe la `AxisDecision` y solo la
  expresa; hechos, prioridades, `recommendation.what`, siguiente paso,
  confianza y demo los fija AXIS; validación semántica mecánica; ante
  cualquier fallo, la misma decisión en local. Ver «Decision First» más abajo.
- **Fase 3 (en parte)**: el chat ya se valida en el servidor frente a la misma
  `decide()` que el análisis (cifras, previsiones, ejecución, consejos), y
  recibe bloques deterministas (plan de reparto, guía para invertir, tono) y
  consultas acotadas. Sigue pendiente la conversación por intención
  (`EXPLAIN_CURRENT_SITUATION`, `SIMULATE_SCENARIO`, …) y un simulador
  determinista. Ver «Novedades de octubre de 2026».
- **Fase 4 (pendiente)**: un solo pipeline para análisis y conversación.

Regla de oro de las fases 0–1: Finax se usa exactamente igual que antes; solo
cambia que, por dentro, existe una decisión separada del lenguaje y un modelo
de lenguaje intercambiable.

### `AxisDecision` (`core/decision.ts`)

`decide(input)` es determinista y no usa ningún modelo: señales priorizadas,
señal líder, señales relevantes (≤ 4), hechos (≤ 5), una recomendación o
`null` (no actuar), alternativas (≤ 2), incertidumbres (≤ 3, demo primero),
confianza, qué falta (`missing`, solo sin datos) y siguiente paso. `render()`
(`compose.ts`) la convierte en `AxisResult` poniendo solo palabras (titular,
resumen, conclusión). Hoy el motor local es `render(decide(input))`; el motor
de IA todavía no recibe la decisión (fase 2).

### Decision First (`AXIS_DECISION_FIRST=true`)

**El LLM no decide. AXIS decide y el LLM expresa.** Flujo en el servidor
(`ai/server/analyze.ts`, `analyzeDecisionFirst`):

```
POST /api/axis {context, market, memory}   (cliente sin cambios)
  ▼
decide({context, market})                  → AxisDecision                       core/decision.ts
  ▼
buildExpressionRequest(decision, memory)   → { decision_de_axis, cifras_permitidas, memoria_relevante }   core/expression.ts
  ▼
AxisLanguageModel.complete(…)              → salida cruda (esquema de expresión, solo texto)   ai/schema-expression.ts · prompts/expression.ts
  ▼
parseExpression                            → Expression (forma)                 core/expression.ts
  ▼
validateExpression(decision, expression)   → ok | violaciones                   core/semantic.ts
  ▼
mergeExpression(decision, expression)      → AxisAnalysis (la decisión manda)   core/expression.ts
  ▼
parseAxisAnalysis                          → 200 { analysis }
```

Contrato con el modelo. Recibe: la decisión (señal principal, señales
relevantes con prioridad y textos de AXIS, hechos, recomendación —`que`
verbatim, `por_que_de_axis`, siguiente paso—, alternativas, incertidumbres,
confianza, demo), `cifras_permitidas` (lista cerrada con etiqueta, calculada
por AXIS: patrimonio, flujos, categorías, variaciones, objetivos, posiciones,
recuentos; `core/figures.ts`) y `memoria_relevante` (≤ 5 notas del usuario y
la última conclusión, en cualitativo). **No** recibe el contexto bruto ni el
mercado. Devuelve solo redacción: `headline`, `interpretation.summary`,
`interpretation.signals[{id,text}]`, `recommendation_why | null`,
`alternatives[{name,summary}]`, `uncertainties[{title,detail}]`, `conclusion`.

Fusión (`mergeExpression`): hechos, ids y prioridades de las señales,
`recommendation.what` y `nextStep`, nombres de alternativas, títulos de
incertidumbres, confianza, `basedOnDemoData`, `engine` y `generatedAt` salen
de la decisión; cualquier `priority`, `nextStep`, `confidence`,
`recommendation` o `facts` que devuelva el modelo se descarta.

Invariantes mecánicas (`validateExpression`): toda cifra escrita (importes,
porcentajes, recuentos con unidad) ∈ cifras permitidas, normalizando formato
(`1.300 €` ≡ `1.300,00 €`, `65 %` ≡ `65%`); ninguna afirmación de haber
ejecutado u ofrecerse a ejecutar una operación; ningún lenguaje de certeza
(patrones de `lib/market/validate.ts`) ni incertidumbre negada; cobertura
exacta de ids de señal, nombres de alternativa y títulos de incertidumbre;
`recommendation_why` null ⇔ AXIS no recomienda. La memoria no aporta cifras
permitidas: una cifra tomada de ella que no esté en los datos falla.

Si algo falla (proveedor, timeout, 429, forma, invariantes): el servidor
registra `[axis] decision-first: expresión rechazada: …` y responde 502; el
cliente muestra `render(decide(input))`, **la misma decisión** en redacción
local. La disponibilidad del modelo solo cambia la calidad de la prosa, nunca
el contenido decidido. Con `level none` la ruta responde 400 sin consumir cupo.

Con `AXIS_DECISION_FIRST` ausente o distinto de `true`: comportamiento
anterior (prompt y esquema completos), byte a byte (tests dorados).
`GET /api/axis` expone `mode: 'legacy' | 'decision-first'` para verificarlo
en producción sin cambios de UI. No se hace ninguna segunda llamada al modelo.

### `AxisLanguageModel` (`language/`)

`{ id, available, complete(request, { maxOutputTokens, signal }) }`.
`fromProvider()` adapta cualquier `AIProvider`/`MarketAIProvider` existente;
`noModel` no está disponible y rechaza con `unavailable`;
`languageModelFromConfig()` (solo servidor) elige según `AXIS_AI_PROVIDER`.
El servidor (`ai/server/analyze.ts`, `app/api/axis/route.ts`) solo conoce
esta interfaz.

## Qué recibe: `FinancialContext`

- `wealth`: patrimonio total, líquido, invertido, reservado en objetivos, saldo inicial.
- `flows`: mes actual y anterior (ingresos, gastos, ahorro, tasa de ahorro,
  distribución por categoría), variación % de ingresos y gastos, evolución
  real del patrimonio (un punto por día con movimientos).
- `objectives`: en orden del reparto automático (`allocateObjectives`): meta,
  lo asignado del líquido, restante, progreso, estado (`in-progress` |
  `covered` | `achieved`), puesto, lo que falta a los anteriores, fecha, meses
  restantes y ahorro mensual necesario (solo si hay fecha futura).
- `investments`: posiciones con peso sobre la cartera, totales y peso sobre el patrimonio.
- `quality`: `level` (`none` | `limited` | `sufficient`), saldo inicial, nº de
  movimientos, días y meses con datos, si hay mes anterior, objetivos,
  inversiones, y si son **datos demo**.

Nada se inventa: lo que no existe queda vacío, `null` o como flag en `quality`.

## Qué devuelve: `AxisResult`

- `no-analysis` cuando `quality.level === 'none'` (sin movimientos): mensaje,
  hechos conocidos (p. ej. saldo inicial), qué necesita y un siguiente paso.
- `analysis`: `AxisAnalysis` con `headline` (tarjetas), `data.facts`,
  `interpretation` (resumen + señales), `recommendation | null`,
  `alternatives`, `uncertainty` (items + `confidence`), `conclusion`,
  `basedOnDemoData`, `engine`.

Toda salida — local o de IA — pasa por `parseAxisAnalysis` (`validate.ts`):
comprueba forma, recorta longitudes, limpia textos y descarta destinos de
navegación desconocidos. Es la única puerta hacia la UI.

## Motor local (`local-engine.ts`, `rules/`, `core/decision.ts`, `compose.ts`)

| Regla | Señal | Prioridad |
|---|---|---|
| income | sin ingresos con gastos · caída ≥ 20 % · subida ≥ 50 % (extraordinario) | high/medium · high · low |
| expenses | gastos > ingresos · subida ≥ 20 % (accionable solo con margen ajustado) · una categoría ≥ 50 % con margen ajustado | critical · low/medium/high · medium |
| savings | mes sin movimientos · tasa ≥ 20 % (sólida) / < 20 % (ajustada) · ahorro cae > 50 % | medium · low/medium · high |
| liquidity | líquido negativo · líquido por debajo del mínimo declarado (solo con perfil) | high · high |
| objectives | conseguido · cubierto · fecha vencida · ritmo mensual necesario en cascada vs. ahorro · cerca · le toca y no recibe nada · sin fecha · previsión con ingreso recurrente declarado | low · low · high · low/high · medium · medium · low · low |
| investments | sin posiciones · una posición ≥ 70 % · inversiones ≥ 80 % del patrimonio · valores manuales | low · medium · medium · low |

Umbrales en `rules/shared.ts` (`THRESHOLDS`).

**Priorización**: `critical > high > medium > low`, con desempate por dominio
(ahorro → objetivos → gastos → ingresos → inversiones). La recomendación
principal es la de la señal más prioritaria que tenga una; la UI recibe como
máximo 5 datos, 4 señales, 2 alternativas y 3 incertidumbres.

**Incertidumbre**: se deriva de `quality` (demo, sin mes anterior, histórico
corto, sin objetivos) y de las propias señales («un mes no es una tendencia»,
«sin fecha en el objetivo», «valores manuales, sin mercado»). `confidence` es
`baja` con datos demo o contexto limitado, `alta` solo con ≥ 3 meses y ≥ 15 movimientos.

## Motor de IA (`ai-engine.ts`, `ai/`)

La IA **interpreta** el `FinancialContext` ya calculado y las señales del motor
local; no recalcula ni sustituye la lógica financiera.

- `createAIEngine({ transport, fallback })` implementa `AxisEngine`. Comprueba
  la disponibilidad una vez por sesión y, ante **cualquier** problema — IA no
  configurada, clave ausente, timeout (25 s), error de red o HTTP, límite de
  peticiones, JSON inválido, análisis que no pasa la validación — responde el
  motor local. Nunca muestra errores técnicos al usuario.
- `ai/browser-transport.ts`: el navegador solo habla con `/api/axis`
  (`GET` → `{ available }`, `POST { context }` → `{ analysis }`). No conoce
  proveedor ni clave.
- `app/api/axis/route.ts` (servidor Next, runtime Node): único lugar donde se
  usa la clave. 503 sin proveedor, 400 con cuerpo no válido, 502/429 si el
  proveedor falla; sin trazas ni secretos en la respuesta.
- `ai/provider.ts`: abstracción `AIProvider` (`complete(request) → unknown`).
  Implementaciones compartidas con el Market Research Engine en
  `lib/ai/providers/`: **Gemini** (REST, JSON por esquema, sin `tools`) y
  **Groq** (`json_schema` strict, sin `tools`). El servidor elige una con
  `AXIS_AI_PROVIDER`; sin ella, `providerFromConfig()` devuelve `null`,
  `/api/axis` responde «no disponible» y AXIS usa siempre el motor local.
- `ai/server/analyze.ts`: lee la configuración, valida la forma del contexto,
  llama al proveedor con `MAX_OUTPUT_TOKENS` fijo y pasa la salida por
  `parseAxisAnalysis` fijando `engine`, `generatedAt` y `basedOnDemoData` desde
  Finax, nunca desde el modelo. El cliente vuelve a validar: doble frontera.
- `ai/server/limits.ts`: límites del servidor **antes de cada llamada** —
  40 peticiones/día y 12/minuto por instancia (constantes; la variable de
  entorno solo puede reducir el tope diario). El tope diario es el que protege
  la cuota; el de minuto solo acota la ráfaga. Sin cupo se registra
  `[axis] sin cupo de la instancia: …`, para distinguirlo de un 429 del proveedor, contexto ≤ 40 000 caracteres (413 si se
  supera), tope de salida por proveedor (Cloudflare 1 200, Groq y Gemini
  3 000), 20 s de timeout por llamada y 22 s para toda la cadena. Sin cupo → 429 y el
  cliente usa el motor local; nunca se llama al proveedor.
- Memoria: la pantalla AXIS guarda las últimas 5 conclusiones en Dexie
  (`lib/db/axis-memory.ts`, tabla `axisMemory`) y las pasa como
  `AxisInput.memory` al siguiente análisis (`memoria` en el prompt). No
  contiene importes, no entra en el backup y se borra con «Borrar todos los datos».

**Prompt de sistema** (`AXIS_SYSTEM_PROMPT`): AXIS no es un chatbot; usa los
importes calculados por Finax sin recalcular; lo que no está en el contexto es
desconocido; sin datos de mercado ni predicciones ni productos; recomendaciones
prudentes; respeta `quality` (histórico corto, demo, sin objetivos, sin fecha,
sin inversiones); nunca ejecuta operaciones; solo JSON.

**Privacidad**: al proveedor viaja el contexto mínimo (sin la serie diaria) y
las señales. No se envían nombres personales, cuentas, credenciales ni datos técnicos.

### Variables de entorno (solo servidor; ver `.env.example`)

| Variable | Efecto |
|---|---|
| `AXIS_AI_PROVIDER` | Principal: `cloudflare` (producción), `groq` o `gemini`. Sin valor → sin IA (AXIS local). Los proveedores viven en `lib/ai/providers/`; el servidor solo conoce `AxisLanguageModel`. |
| `AXIS_AI_FALLBACK_PROVIDER` | Opcional (`groq` en producción). Se prueba ante fallos del proveedor (429, timeout, red, 5xx, respuesta vacía/truncada/no JSON) y también cuando la respuesta del primero no pasa la validación de AXIS (cifras, certeza, consejos dañinos…: `malformed`), dentro del plazo total de la cadena. Si ninguno pasa, responde el motor local. |
| `CF_ACCOUNT_ID` + `CF_API_TOKEN` / `GROQ_API_KEY` / `GEMINI_API_KEY` | Credenciales (free tier, sin billing). Un proveedor sin credenciales se omite. |
| `AXIS_AI_MODEL_CLOUDFLARE` / `_GROQ` / `_GEMINI` | Modelo de cada proveedor (por defecto `@cf/google/gemma-4-26b-a4b-it` / `openai/gpt-oss-120b` / `gemini-2.5-flash-lite`). `AXIS_AI_MODEL` es heredada y solo aplica al principal. |
| `AXIS_AI_ENABLED` | `false` desactiva la IA aunque exista un proveedor. |
| `AXIS_AI_MAX_REQUESTS_PER_DAY` | Solo puede reducir el tope diario por instancia (máx. fijo 40). |
| `AXIS_DECISION_FIRST` | `true` (producción): el modelo solo expresa la decisión. |

Se configuran en el servidor (Vercel → *Settings → Environment Variables*,
como *Secret*). Reglas fijas: nunca hardcodearlas, nunca exponerlas con
`NEXT_PUBLIC_`, nunca guardarlas en Dexie o localStorage, nunca subir `.env` /
`.env.local` (ignorados en Git). El usuario no introduce claves en la app.
Comprobación al cerrar cada fase: el bundle cliente (`.next/static`) no
contiene credenciales ni endpoints de proveedores.

**Estado**: activo en producción desde el 2 de octubre de 2026 (Vercel,
proyecto «echo»): Cloudflare Workers AI como principal y Groq como fallback,
con Decision First. Cada intento escribe una línea `[axis] llamada:` en los
logs (tokens, `finishReason`, límites; nunca textos ni cifras).

### Coste

- Solo la pantalla AXIS pide IA (`useAxis(overview, { ai: true })`); las
  tarjetas de Inicio, Mi Dinero y Estadísticas usan el motor local salvo que ya
  exista un análisis con IA para la misma instantánea.
- Resultados cacheados por identidad del `overview`: navegar no genera llamadas;
  cambiar datos sí; «Actualizar análisis» fuerza una nueva.
- Sin contexto (`quality.level === 'none'`) no se llama al proveedor.

## Modo conversacional (`chat/`, `hooks/use-axis-chat.ts`, `components/finax/axis-conversation.tsx`)

AXIS conversa dentro de su propia pantalla, debajo del análisis. No es un
chatbot genérico: responde con el mismo `FinancialContext`, las mismas
señales, el mismo contexto de mercado y la memoria, por el mismo endpoint y
con los mismos límites. Analiza y recomienda; nunca ejecuta operaciones.

```
mensaje del usuario
  └─ hooks/use-axis-chat.ts  (en el dispositivo)
       FinancialContext actual + MarketContext + AxisMemory + ventana de conversación
         └─ createChatEngine (chat/engine.ts) ─► POST /api/axis { mode:'chat', … }
              │                                     └─ chatWithProvider ─► AIProvider ─► parseChatReply
              │  ante CUALQUIER fallo / sin conexión / sin cupo / sin datos ─► composeLocalReply (motor local, lo dice)
              ▼
         parseChatReply (chat/validate.ts) — única puerta hacia la UI
              ▼
         ChatMessage (texto, engine, fallbackReason, nextStep, memoryProposal) ─► Dexie `axisConversation` ─► UI
```

**Contexto en cuatro niveles** (`chat/prompt.ts`, `buildChatRequest`): el modelo
recibe siempre un JSON con `datos_actuales` (contexto mínimo sin la serie
diaria + señales + mercado), `memoria` (memorias aceptadas + conclusiones
anteriores), `conversacion_actual` (resumen de lo antiguo + últimos
`MAX_RECENT_FOR_MODEL` mensajes) y `consulta_actual`. El prompt de sistema
fija la precedencia: para cualquier cifra manda `datos_actuales`; la memoria
es contexto para razonar, nunca fuente de importes; solo «recuerda» lo que está
en `memoria`; nunca ejecuta; propone recordar solo información útil y no sensible.

**Memoria persistente** (`chat/memory.ts`, `lib/db/axis-memories.ts`, tabla
`axisMemories`): entradas `{ id, content, category, importance, confidence,
source:'conversation'|'manual', createdAt, updatedAt, fact? }`, categorías `preference | goal |
financial_plan | constraint | decision | context | other`. Solo entra lo que el
usuario acepta con «Recordar»; una propuesta con `replacesId` **actualiza** la
memoria existente (sin duplicados ni contradicciones); contenido equivalente no
se duplica; máximo 30 (salen primero las menos importantes y, a igual importancia,
las más antiguas; la recién aceptada nunca sale y, antes de expulsar una, la
app lo pregunta); nada
que parezca un secreto (`chat/secrets.ts`: contraseñas, claves, tokens, IBAN,
tarjetas) se propone ni se guarda — se filtra en el servidor y en el cliente.
`getAxisMemory()` une conclusiones + memorias, así que el análisis también las
recibe. La pantalla «Lo que AXIS sabe de ti» permite ver, crear, editar y
olvidar cada memoria. Las memorias entran en el backup (formato v2); la
conversación y las conclusiones no.

**Historial** (`chat/history.ts`, tabla `axisConversation`): se conservan los
últimos 20 mensajes íntegros; lo anterior se comprime, sin IA, en un resumen
de texto (una línea por mensaje, ≤ 160 caracteres, total ≤ 1 500, conservando
lo más reciente). Persiste entre recargas; «Borrar» lo elimina (las memorias se
conservan); «Borrar todos los datos» elimina memorias, historial, resumen y
conclusiones. El historial y el resumen no entran en el backup.

**Estados reales** (`ChatStatus`): `preparing` (cargando lo local), `analyzing`
(contexto + disponibilidad), `responding` (llamada en curso), `error`; sin
conexión se indica y se responde en local. Cada respuesta lleva un indicador
«IA» o «Motor local» (+ motivo del fallback). No se finge actividad.

**Servidor**: `POST /api/axis` con `mode:'chat'` comparte proveedor, cupo de
instancia (40/día, 12/min), 40 000 caracteres de cuerpo, topes de salida y
plazos con el análisis; además valida mensaje ≤ 1 000 caracteres,
resumen ≤ 1 500 y ≤ 8 mensajes recientes (`isChatPayload`). Procesa la
petición y no persiste nada. Nunca se envían backups, credenciales, la serie
diaria de patrimonio ni el historial completo; sí un resumen compacto de
movimientos (`chat/financial-history.ts`) y, si el modelo la pide, el
resultado de una consulta local acotada.

**Validación** (`chat/semantic.ts`, `buildChatGuard`): el servidor ejecuta
`decide()` con el mismo contexto y juzga la respuesta con la misma frontera
que el análisis: cifras licenciadas (contexto, mensaje del usuario, historial,
plan, guía), previsiones nunca como dinero real, nada de ejecución ni de
aportar a mano a objetivos, ningún activo o producto externo y ninguna
contradicción con la acción decidida. Si falla → 502 → respuesta local.

## Contexto de mercado (`AxisInput.market`)

AXIS puede recibir un `MarketContext` reducido (≤ 6 indicadores, ≤ 3 eventos,
≤ 4 investigaciones anteriores, clases de activo relevantes) construido en el
dispositivo a partir de la investigación pública del Market Research Engine
(ver `docs/MARKET_RESEARCH.md`). La regla `rules/market.ts` aporta hechos e
incertidumbre; solo con frescura `fresh` y una clase en `caution` que cruce con
una posición emite una recomendación de prudencia («revisa antes de ampliar»);
con `stale` no hay recomendaciones de mercado. Sin `MarketContext`, AXIS
funciona exactamente igual. Cada indicador lleva su propia frescura
(`lib/market/freshness.ts`): solo los `fresh` aparecen con valor; la lectura de
la investigación va fechada y no licencia cifras. La caché del análisis
(`analysis-cache.ts`) se indexa por investigación, valor y fecha de cada
indicador clave y por la firma del perfil.

## Novedades de octubre de 2026

Todo determinista en el dispositivo o el servidor; el modelo, si lo hay, solo
redacta y pasa la misma validación.

- **Perfil** (`profile/`): hechos estructurados (horizonte, riesgo, mínimo de
  liquidez, ingresos irregulares, ingreso recurrente, mayor de edad) que llegan
  a `decide()` como `profileFacts`. Vienen del cuestionario «Tu perfil», del
  formulario de memorias o del chat; en el chat manda el extractor
  determinista (`profile/extract.ts`, `gateProposalFact`), no el modelo.
- **Previsiones**: el ingreso recurrente declarado genera `objectives.forecast`
  («Previsión (no es dinero que ya tengas)»); nunca cuenta como dinero real.
- **Objetivos automáticos**: el líquido se reparte en cascada por orden
  (`lib/finance/objectives.ts`); AXIS no recomienda aportar a mano.
- **Plan de reparto** (`plan/`): `buildAllocationPlan(decision)` → colchón
  («Fondo de emergencia»), objetivos a ≤ 24 meses y un 20/40/60 % a largo plazo
  según el riesgo, solo como categoría. Pantalla «Tu plan»; el chat lo explica.
- **Guía para invertir** (`guide/`): 8 familias (ahorro seguro, renta fija,
  fondos, ETF, compañías, materias primas, inmobiliario, cripto) con sus tipos
  de producto (`products.ts`), encaje de cada tipo con el plan (`fit.ts`) y
  qué familia y tipo encajan mejor (`recommend.ts`, por reglas). Cada tipo
  puede llevar `examples` (activos, índices, sectores; nunca quien los vende):
  solo se ven en la pantalla, con el aviso de que no son recomendaciones, y
  nunca llegan al chat ni al modelo. AXIS recomienda familia, tipo y, desde el
  2026-12-15, el **producto exacto** (`picks.ts`: nombre, ISIN, comisión y por qué). Cada tipo tiene además
  escenarios ilustrativos (`scenarios.ts`: «si va mal / lo normal / si va
  bien», percentiles 10/50/90 de un modelo lognormal con supuestos fijos, más
  la caída de un año muy malo) para la cantidad y el plazo que elija el
  usuario, con una gráfica mes a mes que se puede tocar; donde no hay base razonable (cripto, apalancados, crowdfunding,
  stablecoins) lo explica sin cifras. Solo pantalla, nunca al chat ni al
  modelo. El chat usa la guía cuando el mensaje nombra un tipo de producto.
- **Resumen semanal** (`brief/`): `buildWeeklyBrief` determinista + redacción
  opcional (`POST /api/axis { mode:'weekly-brief' }`) validada y cacheada por firma.
- **Tono** (`coaching.ts`): firme, celebrar, animar o sereno, decidido por reglas.
- **Tarjetas de acción** (`chat/actions.ts`): hasta dos botones calculados en
  el dispositivo; el modelo no los fija.
- **Consultas acotadas** (`chat/tools.ts`): el modelo puede pedir una sola
  consulta (`resumen_mes`, `gasto_por_categoria`, `buscar_movimientos`), que
  el dispositivo ejecuta; `buscar_mercado` la ejecuta el servidor con feeds
  oficiales (`lib/market/search.ts`). Como mucho dos llamadas por mensaje.

## Notas sin cifras que cambian el plan (fase 4, diciembre de 2026)

«He tenido un imprevisto con el coche» o «este mes me voy de viaje» cambian el
plan igual que un dato numérico. Todo determinista; la IA no decide.

- **Interpretar** (`plan/note-impact.ts`, `interpretNote`): reglas fijas
  clasifican la nota (imprevisto, cambio de ingresos, gasto que viene, cambio de
  prioridades, situación personal), estiman el importe aunque no haya cifras
  (rangos típicos o un % de lo que ingresas o gastas) y dicen qué cambiaría. Si
  la nota trae una cifra, manda la cifra. Un imprevisto con fecha futura pasa a
  gasto que viene. Si no la entiende, `null`: el usuario elige el tipo
  (`readingForChoice`).
- **Propuesta** (`plan/note-preview.ts`, `previewNoteChanges`): aplica los
  cambios a una copia y recalcula decisión, plan, proyección a 10 años y reparto
  ideal. Tarjeta «Esto cambia tu plan así» (`components/finax/note-impact.tsx`)
  con Aceptar / Ajustar / Ignorar. Nada se guarda sin «Aceptar».
- **Recálculo** (`lib/db/note-impact.ts`, una transacción): imprevisto →
  movimiento puntual de hoy; gasto que viene → objetivo (a ≤ 3 meses, el primero
  del reparto detrás del «Fondo de emergencia»); prioridad → orden del reparto;
  situación o riesgo → dato de perfil; cambio de cada mes → `PlanAdjustment` en la
  nota (`UserMemory.planChange`). `buildFinancialContext` aplica esos ajustes
  solo a los meses cerrados ANTERIORES a `fromMonth` (`withPlanAdjustments`):
  nunca se cuentan dos veces y dejan de pesar solos cuando los meses que mira el
  plan ya lo traen. La nota queda en la memoria con lo que cambió; ya no se pide
  convertirla. `planChange` entra en la copia de seguridad (validado).
- Entradas: «Me ha pasado algo» → «Cuéntamelo con tus palabras», y «Usar en tu
  plan» en cada nota de «Lo que AXIS sabe de ti» (el formulario de datos de
  siempre queda como alternativa).
- Tests: `__tests__/note-impact.test.ts` (12 notas sin cifras y el recálculo) y
  `lib/db/__tests__/note-impact.test.ts` (lo guardado da el plan de la vista previa).
- **Las notas cuentan solas** (2026-12-11, decisión del usuario; `plan/note-auto.ts`): ya no hace falta
  «Aceptar» para que una nota cuente. `readNotesForPlan` interpreta cada nota sin convertir y le da un estado:
  `applied` (cambia números: se suma a la copia de AXIS con la cifra de la nota o la estimada, sin escribir nada),
  `matches` (coincide con tus datos o tu perfil), `suggests` (choca con una respuesta de «Tu perfil»: la respuesta
  manda y el plan pide revisarla), `context` (no cambia números: ingresos que aún no cobras, «quiero lo máximo») y
  `unread` (no la entiende). La copia (`withNoteChanges`) la hace `useFinancialOverview` una vez para toda la app
  (`axisSnapshot`; `baseAxisSnapshot` es sin notas) y los datos de perfil de las notas entran en
  `getAxisMemory` solo donde no hay respuesta. Prudencia: lo puntual solo si la nota es de los últimos 60 días y
  no hay un movimiento parecido apuntado; un gasto que viene con fecha pasada o que ya es un objetivo, no; el mínimo
  de liquidez solo con cifra escrita. El intérprete entiende también notas en tercera persona (las del chat), el
  plazo («en 3 años», «no lo tocaría») y los ingresos futuros. «Aceptar» sigue sirviendo para fijar el importe real.
- **Tu decisión del mes lleva a los datos** (2026-12-11): cada paso de revisar algo lleva `target`
  (`plan/checklist.ts`): el movimiento dudoso, la deuda, el objetivo, la inversión, el saldo inicial, el perfil o
  la pantalla que toca. Un paso por dato dudoso.
## Revisión con una cuenta real (23-12-2026)

- **Lo adelantado no es gasto tuyo** (`ownMovements`, `lib/finance/summary.ts`): fuera de los adelantos y sus devoluciones en el contexto, las revisiones, el histórico del chat y «Tu dinero». El saldo nunca se calcula con eso.
- **Una sola orden**: con menos de 50 € al mes, el ahorro va en la misma compra que el dinero sin destino (`idle-money.monthly`), y ese paso sale el primero. `plan/spread.ts` cuenta los meses ya cumplidos por las inversiones que salieron del líquido.
- **El colchón nunca cuenta como invertido**, aunque esté marcado «sigue creciendo», y un objetivo a 5 años o menos usa antes el líquido que lo invertido.
- **Fondo mixto comparado** (`mixedChoice`, `guide/picks.ts`): coste, plataforma y distancia a tu mezcla, contra dos fondos indexados. Las penalizaciones son criterio de Finax.
- **Regalos** (`plan/gifts.ts`): se proponen repartidos en 12 meses, y un mes que se pasa solo por regalos no bloquea el plan.
- **El plan que propone el usuario en el chat** (`chat/user-plan.ts`): lo revisan reglas fijas, parte por parte; la IA solo lo cuenta y, sin IA, se enseña tal cual.

## La época (24-12-2026)

- **En qué época estamos** (`lib/market/season.ts`): seis épocas con reglas fijas y datos vigentes; sin inflación o sin tipo del BCE, no se dice ninguna. Cambia el plazo de los bonos nuevos y del ahorro seguro. **No cambia la parte en bolsa.**
- **Por qué no** (`scripts/backtest/season.ts`): se probó una regla que movía hasta 10 puntos el dinero nuevo, con el listón fijado antes de ver resultados (ganar en el 60 % de los periodos de 10 años y un 0,5 % de mejora mediana, en EE. UU. y en la eurozona). Ganó en el 45 % en EE. UU. y en el 19 % en la eurozona. No reajustar la regla hasta que pase: sería elegir la que acertó por casualidad.
- **Épocas parecidas** (`season-history.ts`): cifras fijas de `scripts/backtest/history.ts`. La regla de bonos cortos fue mejor el 63 % de las veces, con solo 27 meses de prueba (39 % cuando está apagada).
- **Marcador** (`track.ts`, `seasons.json` en la rama de datos): se apunta una vez al mes y no se reescribe; se juzga a los 3 meses.
- **Chat** (`chat/season.ts`): `epoca_actual` viaja si se habla de mercado. A un suscriptor no se le dice qué haría Finax.

## Previsiones con la bolsa cara (24-12-2026)

`plan/equity-return.ts`: si la bolsa de EE. UU. cuesta más de 20 veces sus beneficios (CAPE), «Cómo podría crecer» y «Tu plan a 10 años» cuentan con menos del 7 % para la bolsa (5,4 % con un CAPE de 38,3). Solo baja, nunca sube, y no cambia ningún importe del plan ni la comparación con las deudas (`expectedReturnPct`), que siguen con el supuesto general, igual que los ejemplos de la Guía.

Comprobado con `scripts/backtest/expected.ts` (EE. UU. desde 1926): en general acierta casi igual que el número fijo (error medio de 4,8 puntos los dos) y desde 1990 algo peor (3,75 frente a 3,64). Con el CAPE por encima de 30, mejor (3,9 frente a 6,0), pero son solo 57 meses. El 65 % de EE. UU. en un fondo mundial es un supuesto.

## El respaldo del chat (24-12-2026)

El plan con dos fondos y una sola orden (PR nº 4) hizo que la versión reducida pasara de 21.000 caracteres y Groq se saltaba siempre: si fallaba Cloudflare, respondía el motor local. Ahora `planForCompactPrompt` explica cada producto una sola vez y en corto, y `buildChatRequest` recorta por niveles hasta que cabe. `chat-backup-size.test.ts` lo vigila.

## Fase 6: el chat (24-12-2026)

- **Batería** (`scripts/eval/chat.ts`, workflow `chat-eval`): 15 preguntas coloquiales con datos inventados y la IA real. Las comprobaciones automáticas son orientativas; hay que leer las respuestas.
- **Importes en euros** (`chat/readable.ts`): la IA recibe «2.130,00 €», no «213000». Convertir céntimos la hacía fallar.
- **El filtro entiende importes coloquiales** (`chat/said-figures.ts`): «500», «600 pavos», «2 mil» y la mitad de un gasto. En la primera pasada se tiraban 5 de 15 respuestas, casi todas buenas.
- **Ambigüedad**: las instrucciones piden una pregunta corta. **Reintentar con IA**: `canRetry`. **Gemini** es el tercero de la cadena si hay clave.
- **Sin streaming**: cada respuesta se valida entera antes de enseñarla.

## Finax más listo con el dinero (24-12-2026)

### Cuentas de ahorro al día (`guide/savings-rates.ts`, `guide/picks.ts`)

- Las cuentas se comprueban aparte, en la web de cada banco (`OFFERS_CHECKED`), porque cambian mucho antes que los fondos.
- `offerUntil`: último día en que merece la pena abrirla. Después deja de proponerse sola y su sitio lo ocupan Letras o monetario.
- `OFFERS_ECB_PCT` guarda el tipo del BCE del día en que se miraron. Si el de hoy es otro, el motivo de la cuenta **avisa** de que su interés puede haber cambiado. Nunca cambia el dato solo: no hay fuente gratuita y permitida con las condiciones de cada banco.
- También compara con las Letras a 1 año de hoy y dice cuál da más.
- Al volver a comprobarlas: actualizar `offer`, `taePct`, `offerUntil`, `OFFERS_CHECKED` y `OFFERS_ECB_PCT` a la vez.

### El chat hace cuentas (`chat/calc.ts`)

- **Finax calcula y la IA lo cuenta.** `simular` (compra, gasto o ingreso mensual, préstamo, invertir, ahorrar) usa las mismas reglas que «¿Y si…?» y «Tu plan»; `comparar_productos` mira comisión, coste con tus aportaciones y si llevan lo mismo (solo en la cuenta del dueño).
- **Antes de llamar a la IA**: `detectCalc` reconoce las frases claras («¿me compro unas zapatillas de 120 €?») y la cuenta viaja ya en la primera llamada. No gasta llamadas de más, sirve con Groq (que no puede pedir consultas) y, sin IA, `calcLocalReply` la enseña tal cual. Si la frase es dudosa no se detecta nada.
- **Varias consultas seguidas**: hasta `TOOL_LIMITS.MAX_ROUNDS` (2) por pregunta y ninguna pasados 16 s. `toolsLeft` dice cuántas quedan; un cliente antiguo no lo manda y sigue con una y sin cuentas.
- **¿Llego a un objetivo?** (`objetivo`): si llega a tiempo, qué va antes y en qué mes lo tendría. En la primera prueba con la IA real (24-12-2026) la IA hizo esa cuenta sola y se olvidó del colchón, que va delante.
- **Gastar menos** (`gastar_menos`): «¿y si lo bajo a la mitad?», «si gasto 50 € menos en restaurantes». `detectCalc` mira de qué se hablaba (`DetectHints`) y cuánto gastas normalmente en eso (`chat/spending.ts`, media de 3 meses). En la segunda prueba con la IA real la IA usó la cuenta de un gasto nuevo y dijo que recortar bajaba el ahorro. Ni esta ni `ingreso_mensual` preguntan si te lo puedes permitir: dicen cuánto sube tu ahorro y qué objetivos llegan antes.
- **¿Me estoy pasando con…?**: `gasto_por_categoria` de una sola categoría trae los 3 meses anteriores, tu media y si lleva 3 meses subiendo.
- **Nunca una conclusión a secas**: si la IA contesta «Podrías, pero con cuidado» sin ninguna cifra propia (repetir el precio de la pregunta no cuenta), el dispositivo añade el porqué: el de la cuenta (`withCalcSupport`) o, si no hay cuenta y opina sobre invertir o ahorrar, qué va antes en el plan (`chat/reason.ts`). Si nombra algo de riesgo muy alto y la respuesta no lo dice, se añade el aviso aunque sea larga. No gasta otra llamada. La batería marca como fallo las respuestas así y las que dicen lo contrario de la cuenta (`wrong`).
- **Solo en el dispositivo**: las cuentas usan los movimientos completos, que no salen de él. Al servidor va el resultado, ya en euros.
- **Validación nueva** (`chat/semantic.ts`): no puede dar luz verde a una compra que no cuadra ni negar una que sí, y lo que daría invertir tiene que presentarse como aproximación.
- **Batería**: 12 preguntas más en `scripts/eval/chat.ts`, con el mismo motor que la app.

### Ver venir los gastos (`plan/upcoming.ts`)

- **«Aún puedes gastar este mes»**: tu gasto normal menos lo que llevas (sin lo puntual ni lo adelantado por otros) y los fijos del mes que faltan. Sin dos meses completos no sale.
- **«Lo que viene»**: 3 meses por delante. Fijos anuales, con su importe, y meses en que el año pasado gastaste al menos un 25 % y 20 € más que en tu mes normal (mediana de al menos 3 meses). Si no hay dato de ese mes del año pasado, se avisa de la época **sin cifra**.
- Si el plan ya pide apartar para regalos (`plan-gifts`), los regalos no se cuentan aquí otra vez. No cambia los importes del plan.
- En el chat: `lo_que_viene` («¿cuánto puedo gastar este mes?», «¿llego a fin de mes?»), y las cuentas de comprar o invertir avisan si viene un gasto.

### Que aprenda de ti (`plan/habits.ts`)

- Si el plan lleva 3 meses cerrados seguidos pidiendo invertir y no hay rastro (ni pasos marcados ni inversiones con fecha de esos meses), pregunta por qué y ofrece la mitad o la cuarta parte.
- El importe se guarda como dato del perfil, `investCap` (0 = por ahora, nada). **El plan nunca pide más que eso**: primero los objetivos lejanos, luego el largo plazo y, si queda sitio, el dinero sin destino; lo que no cabe va a ahorro seguro. No cambia la mezcla ni sube importes. En «Tu plan a 10 años» vale hasta la siguiente etapa.
- La respuesta se apunta en el mes (`planChecks.investAnswer`) y no se vuelve a preguntar hasta que pasen otros 3 meses. El tope se quita con un toque.

### Inversiones exactas (`finance/units.ts`, `guide/exposure.ts`)

- Una inversión puede llevar su **ISIN** (con dígito de control) y sus **participaciones**. Con participaciones, «Actualizar valores» pide solo el precio de una.
- **El precio no se consulta solo.** Se buscó una fuente gratuita el 24-12-2026: justETF prohíbe en sus condiciones las consultas automáticas de precios y las demás (Yahoo, FT, Stooq, Vanguard) tampoco lo permiten o no sirven. No añadir ninguna sin leer antes sus condiciones.
- **Inversiones que se pisan** (`findOverlaps`): avisa si dos llevan el mismo índice o uno va dentro del otro. Solo índices amplios; los sectores y las versiones con filtro no se comparan. Es por el nombre del índice, no por la cartera real.
- La comisión de cada inversión sale también en euros al año.
- Rellenar la comisión con el catálogo y los avisos de solape, solo en la cuenta del dueño (`useOwner`).

### Impuestos y lo «limpio» (`plan/tax.ts`)

- Escala del ahorro del IRPF, comprobada en la Agencia Tributaria el 24-12-2026 (manual de la Renta 2025). Si cambia: `SAVINGS_BRACKETS`, `TAX_CHECKED` y `SAVINGS_TAX` de `guide/expertise.ts`.
- `netCents` en las proyecciones: con una comisión del 0,2 % al año y como si lo vendieras todo el mismo año. Es una estimación, no asesoramiento fiscal.
- Se ve en «Cómo podría crecer tu patrimonio» («Normal, limpio para ti»), en Inversiones (qué quedaría si lo vendieras hoy) y en las cuentas del chat. «Tu plan a 10 años» sigue sin contar impuestos, y lo dice.
- `whoPaysTax`: siendo menor, cambia según la cuenta esté a tu nombre o al de tus padres.

## Límites actuales

- Motor local determinista: los textos son plantillas con cifras reales.
- Sin cotizaciones en tiempo real: el mercado llega como síntesis semanal con
  fecha; nunca opina sobre rentabilidad futura, riesgo de mercado ni productos.
- Comparación mes actual vs. mes anterior; sin medias móviles ni estacionalidad.
- **Productos concretos** (decidido por Alex el 2026-12-15, anula «solo tipos»): salen únicamente de `guide/picks.ts`, elegidos con reglas fijas y comprobados en la fecha `PICKS_CHECKED`. La app es de uso personal: **si la usan otras personas o se cobra, es asesoramiento regulado por la CNMV** y hay que quitarlo o consultarlo antes.
- Nunca recomienda momentos de compra o venta. **Excepción decidida por Alex (2026-11-02, confirmada el 2026-12-10):** tras una caída fuerte de la bolsa (≥ 8 % en un mes), «Tu plan» adelanta la mitad del dinero que ya está sin destino; y vende la parte arriesgada que pasa de su tope. Son reglas fijas, no predicciones: los textos lo dicen («no es una predicción», «es volver al riesgo que elegiste») y nunca hablan de «buen momento»
  (actividad regulada por la CNMV).
- Los índices de mercado en puntos («15.234,5 pts») no son cifras licenciadas:
  si el modelo los cita, se rechaza la respuesta.
- El contador de la IA es por instancia de servidor (serverless puede tener varias); la
  barrera principal sigue siendo la cuenta sin billing y la caché del cliente.

## Cómo añadir una regla

1. Crear `lib/axis/rules/<tema>.ts` exportando una `Rule` (`(ctx) => Signal[]`).
2. Cada `Signal` lleva `id`, `domain`, `priority`, `fact` (con cifras),
   `interpretation` y, opcionalmente, `recommendation`, `alternative`, `uncertainty`.
3. Añadirla a `RULES` en `rules/index.ts`.
4. Cubrirla en `lib/axis/__tests__/engine.test.ts`.

## Cómo añadir un proveedor de IA

1. Implementar `AIProvider` en `lib/ai/providers/<proveedor>.ts`:
   `complete(request)` envía `request.system` + `request.user`, exige salida
   JSON conforme a `request.schema` y devuelve el objeto parseado; clasifica
   los errores con `AIProviderError` (`unavailable`, `rate-limit`, `http`,
   `timeout`, `malformed`, `refusal`). Con un nivel gratuito y límites
   estrictos, el `rate-limit` es un fallo normal: el cliente hace fallback al
   motor local sin mostrar errores.
2. Leer sus credenciales en `readAIServerConfig()` (`ai/server/analyze.ts`,
   solo servidor), devolver la instancia desde `providerFromConfig()` y
   añadir su tope de salida en `MAX_OUTPUT_TOKENS_BY_PROVIDER` (`limits.ts`).
3. Documentar las variables en `.env.example` sin valores.

Prompt, esquema, validación, fallback, coste y UI no cambian.

## Cómo probarlo

```bash
pnpm test        # node:test + tsx, lib/axis/__tests__
pnpm typecheck
pnpm build
```

`engine.test.ts` cubre el motor local y la validación con contextos ficticios
(`fixtures.ts`) y fecha fija. `golden.test.ts` congela el comportamiento (13
escenarios; regenerar solo a propósito con `UPDATE_GOLDEN=1 pnpm test`),
`prompts.test.ts` la igualdad byte a byte de los prompts, `lib/text/__tests__/certainty.test.ts`
el detector compartido de certeza injustificada (por cláusulas, con negación; también
valida el chat en el servidor, `chat-semantic.test.ts`), `core.test.ts` la
decisión, el modelo de lenguaje y el fallback común, y `decision-first.test.ts`
que nada de lo que devuelva el modelo puede cambiar la decisión y que toda
violación acaba en la misma decisión en local. `chat.test.ts` cubre la conversación (contexto en
cuatro niveles, memoria, multiturno, compresión, fallback, errores, límites,
secretos, servidor) y `lib/db/__tests__/axis-store.test.ts` la persistencia en
Dexie (recarga y borrado completo) con `fake-indexeddb`. `ai-engine.test.ts` mockea transporte y
proveedor: JSON válido, inválido, incompleto, timeout, proveedor caído, clave
ausente, datos demo, contexto inmutable, salida sin operaciones. Ningún test
llama a Internet.

## Fichas del día a día (31-12-2026)

El chat ya sabía de productos (la guía) y del plan, pero de lo demás hablaba de memoria. `guide/money-cards.ts` tiene 47 fichas escritas y comprobadas por Finax: estafas, compras, garantías, deudas, trabajo, casa, recibos y hábitos.

- **Qué ficha toca**: primero un patrón (`about`) para lo claro; si no, los ejemplos de `guide/money-asks.ts`, comparados por palabras (`lib/topic-match.ts`, el mismo archivo en las 4 apps). Con 24 preguntas que nadie había previsto, la buena llegaba a la IA en 3; ahora, en 18. Esas preguntas están en el test y no se copian a los ejemplos: dejarían de medir.
- **Con IA**: viaja `lo_que_sabe_un_experto` con hasta cuatro candidatas (dos en la versión reducida de Groq, una si va muy justa) y la IA usa la que responda. De invertir, solo si es seguro: ahí mandan la guía y el plan. Una pregunta corta sin tema propio («¿y si ya la he aceptado?») sigue con el de antes.
- **Sin IA**: contesta la ficha, pero solo si está claro que es de eso (umbral 0,7). Las de aviso (`warning`: estafas, apuestas) van antes que la guía y el plan; con deudas propias manda el plan.
- **Cifras**: solo valen las de la ficha que ha viajado (`moneyCardFigures`). `wrongDeadlines` rechaza además un plazo legal que no sea el suyo («45 días para devolverlo»), que antes pasaba por ser un plazo corriente.
- **Test**: cada ficha pasa por la misma validación que las respuestas de la IA.

**Cifras y de dónde salen** (comprobadas el 31-12-2026; si cambia la ley, cambiar la ficha):

| Ficha | Cifra | Fuente |
|---|---|---|
| garantia, segunda-mano | 3 años, 1 año, 2 primeros años | Consumo (portal-cec.consumo.gob.es) |
| devolver | 14 días naturales | RDL 1/2007, art. 102-104 |
| cargo-raro | 50 €, 13 meses | clientebancario.bde.es |
| bizum, banco-falso | 017 | incibe.es |
| apuestas | 900 200 225 | FEJAR; bloqueo del juego online: RGIAJ (ordenacionjuego.es) |
| trabajar-menor | 16 y 18 años | Estatuto de los Trabajadores, art. 6 |
| paro | 15 días hábiles, 360 días, 6 años | SEPE |
| renta | 22.000 € (renta de 2025) | Agencia Tributaria. **Revisar cada primavera** |
| alquiler | un mes; dos meses más | LAU, art. 36 |
| hipoteca | 80 % | Banco de España |
| rebajas | 30 días | Ley 7/1996, art. 20 |
| seguros | un mes de aviso | Ley 50/1980, art. 22 |
| cuenta-menor | 18 años; la abren los padres o tutores | clientebancario.bde.es |
| autonomo | unos 80 € al mes el primer año; dos años sin alta | Tarifa plana; coinciden varias webs del sector, sin fuente oficial leída. **Revisar cada enero** |
| becas | abren en abril y cierran en mayo (curso 2026-2027) | BOE-B-2026-9261. **Revisar cada primavera** |
| multa | 50 % menos, 20 días naturales | sede.dgt.gob.es |
| web-fiable | sin cifras; qué tiene que decir el aviso legal | incibe.es |

### Respuestas enteras (31-12-2026)

Con la IA real, algunas respuestas anunciaban algo y no lo decían («te lo explico de forma sencilla.»), daban un veredicto a secas («No la aceptes.») o suponían el género («sigas centrada»). `chat/complete.ts` lo mira antes de enseñarla: con ficha clara, la ficha la completa; sin ella, un anuncio vacío no vale y lo intenta el siguiente proveedor. `lib/unfinished.ts` es el mismo archivo en las 4 apps.

Leyendo la batería entera (Cloudflare 33 de 38 y Groq 5 de 6 en la comprobación automática, 31-12-2026) salieron más, que también se corrigen sin otra llamada: callarse el dato que se pregunta (la garantía sin los 3 años, la multa sin el descuento: campo `key` de la ficha), decir «al año» de una cifra del mes y llamar «de tus ingresos» a un porcentaje de los gastos (además, `chat/readable.ts` ya dice de qué es cada porcentaje). Al comparar dos compras, lo común se dice una vez.

El filtro de consejos rechazaba por error dos respuestas buenas de Groq: «…y no invertir en acciones» contaba como aconsejar acciones, y «mira si puedes destinar dinero a otro objetivo», como mandar hacerlo. De paso se cerró un hueco: «no esperes más e invierte en acciones» pasaba.

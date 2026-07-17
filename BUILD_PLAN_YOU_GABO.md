# Sendsei — plan de construcción para dos personas

## El alma del proyecto

**Sendsei es Game Review para escalada.**

Una caída solamente muestra dónde terminó el intento. Sendsei compara cómo se desarrollaron dos intentos sobre la misma ruta, encuentra la primera diferencia observable que probablemente cambió el resultado y convierte esa evidencia en una sola corrección útil para el próximo intento.

El ciclo central es:

```text
Intento → revisión → una corrección → nuevo intento → mejora visible
```

La experiencia principal no es un chatbot, un esqueleto sobre un video ni una puntuación. Es este momento:

> “Aquí te caíste, pero dos movimientos antes ocurrió la primera diferencia importante. En el intento exitoso colocaste el pie antes de comprometer la mano. Prueba esta corrección.”

### Promesa principal

> **The fall is where the attempt ended. Sendsei finds the first decision that changed the outcome.**

### Qué hará el MVP

1. El usuario abre una web móvil sin instalar una app.
2. Carga dos videos cortos del mismo boulder: un intento fallido y uno exitoso o de referencia.
3. Confirma los holds de la ruta en una imagen del muro.
4. Sendsei detecta la pose, propone contactos de manos/pies y permite corregir los ambiguos.
5. El sistema alinea los intentos por fases de contacto.
6. Encuentra la primera divergencia observable con evidencia suficiente.
7. GPT-5.6 produce una revisión estructurada basada únicamente en frames y métricas suministradas.
8. La interfaz reproduce ambos videos sincronizados y muestra la diferencia, la evidencia y una sola corrección.

### Qué no es

- No diagnostica lesiones.
- No mide fuerza, fricción, carga articular ni centro de masa real.
- No promete una probabilidad estadística de encadenar.
- No decide la causa definitiva de una caída.
- No genera holds o rutas imaginarias.
- No reemplaza a un entrenador o juez.

## División recomendada

### Tú — producto, frontend, OpenAI y submission

Eres responsable de que el proyecto sea comprensible, usable, demostrable y competitivo.

Ownership exclusivo:

- `apps/web/`
- `packages/contracts/`
- diseño y copy del producto;
- reproductor sincronizado y overlays SVG;
- editor de holds y corrección de contactos;
- integración de GPT-5.6;
- validación del Structured Output;
- evals del comportamiento del modelo;
- demo, README y Devpost.

### Gabo — CV, procesamiento e infraestructura

Gabo es responsable de que los videos se conviertan en evidencia determinística y reproducible.

Ownership exclusivo:

- `services/cv/`
- `infra/`
- R2, Modal y Postgres;
- FFmpeg y normalización;
- MediaPipe Heavy;
- landmarks, filtros y métricas;
- candidatos de contacto;
- segmentación por fases;
- alineación temporal;
- generación de frames de evidencia;
- estados, reintentos y limpieza de objetos.

### Ownership compartido

Requiere aprobación de ambos:

- estructura de `review.json` y `cv_evidence.json`;
- definición de “primera divergencia”;
- thresholds de contacto y evidencia;
- videos del demo;
- mensajes de limitación/seguridad;
- cualquier cambio que aumente el scope.

## Regla de colaboración

No trabajen ambos sobre los mismos archivos.

- Tú haces cambios en `apps/web` y `packages/contracts`.
- Gabo hace cambios en `services/cv` e `infra`.
- Un cambio de contrato se propone primero en un issue/mensaje corto y ambos lo aprueban.
- Usen branches pequeños: `you/player`, `you/openai-review`, `gabo/pose`, `gabo/pipeline`.
- Integren a `main` por lo menos dos veces al día.
- Ningún branch vive más de un día.
- Cada integración debe dejar la demo funcionando con fixture o con pipeline real.

## Contrato que deben congelar primero

Antes de construir CV o una UI compleja, acuerden un fixture completo. El frontend trabaja con este fixture aunque el pipeline todavía no exista.

### `cv_evidence.json`

```json
{
  "pipeline_version": "0.1.0",
  "route": {
    "id": "demo-route",
    "holds": [
      { "id": "H1", "polygon": [[0.1, 0.8], [0.2, 0.8]], "role": "start" }
    ]
  },
  "attempts": {
    "failed": {
      "video_url": "signed-or-local-url",
      "duration_ms": 24000,
      "phases": []
    },
    "reference": {
      "video_url": "signed-or-local-url",
      "duration_ms": 22000,
      "phases": []
    }
  },
  "divergence_candidates": [],
  "evidence_frames": [],
  "limitations": []
}
```

Cada phase debe tener:

- `phase_id`;
- tiempo inicial/final por intento;
- contactos de cada extremidad;
- landmarks derivados necesarios para el overlay;
- métricas observables;
- calidad de evidencia `high | medium | low | insufficient`;
- razones explícitas de baja calidad.

### `review.json`

```json
{
  "summary": "",
  "first_divergence": {
    "phase_id": "P4",
    "failed_frame_id": "F-104",
    "reference_frame_id": "R-097",
    "observation": "",
    "inference": "",
    "evidence_quality": "high",
    "metric_ids": [],
    "alternative_explanations": []
  },
  "timeline_marks": [],
  "one_cue": "",
  "drill": "",
  "limitations": []
}
```

El servidor debe rechazar cualquier review que cite un `frame_id`, `phase_id`, `hold_id` o `metric_id` inexistente.

## Fase 0 — hoy: proteger el proyecto

**Duración máxima:** 2–3 horas.

### Ambos

- Crear el repositorio y confirmar que los commits posteriores al inicio del hackathon estén fechados.
- Registrar quién aporta qué y qué existía antes.
- Elegir el par definitivo de videos: fallido + exitoso, misma ruta, cámara fija, permiso explícito.
- Crear un backup local de ambos videos.
- Acordar una sola frase de producto, una sola corrección del demo y una sola definición de éxito.
- Congelar `cv_evidence.json` y `review.json` versión `0.1.0`.
- Crear un board con columnas: Backlog, Today, In Progress, Review, Done.

### Tú

- Crear la estructura Next.js.
- Dibujar en papel/Figma solamente cuatro pantallas: Home, Upload, Confirm, Review.
- Crear el fixture JSON manual que representa el resultado final ideal.
- Abrir el borrador de Devpost y README.

### Gabo

- Crear el worker Python local.
- Confirmar que FFmpeg decodifica ambos videos.
- Ejecutar MediaPipe Heavy sobre 50–100 frames de cada clip.
- Producir un primer JSON de landmarks y revisar visualmente manos/pies.

### Gate de salida

No pasan a Fase 1 hasta que:

- el fixture carga en el frontend;
- MediaPipe produce landmarks utilizables en ambos clips;
- ambos aceptan la misma definición de la divergencia del demo.

Si MediaPipe falla durante períodos largos, prueben ViTPose-L solamente para esos videos antes de cambiar toda la arquitectura.

## Fase 1 — construir dos mitades en paralelo

**Objetivo:** una demo falsa pero completa en frontend y un pipeline real pero sin UI.

### Tú: experiencia Game Review

1. Construir pantalla “Try the demo”.
2. Renderizar dos videos sincronizados.
3. Implementar play/pause, scrub y salto a un momento.
4. Dibujar holds y skeleton desde el fixture usando SVG.
5. Implementar timeline por phases.
6. Crear tarjeta de primera divergencia.
7. Separar visualmente:
   - Observed;
   - Calculated;
   - Inferred.
8. Mostrar una sola corrección y un drill.
9. Mostrar estado de evidencia insuficiente.

### Gabo: pipeline determinístico

1. Normalizar video a H.264, 720p, 30 FPS, `yuv420p`, `faststart`.
2. Quitar audio.
3. Extraer landmarks con MediaPipe Heavy VIDEO mode.
4. Implementar suavizado conservador.
5. Leer un archivo manual de polígonos de holds.
6. Calcular overlaps mano/pie–hold.
7. Generar contactos `candidate | confirmed | uncertain`.
8. Segmentar phases cuando cambia el estado de contacto.
9. Exportar `cv_evidence.json` válido.
10. Exportar frames con IDs estables alrededor de los eventos.

### Gate de salida

- La UI cuenta la historia completa usando fixture.
- El pipeline produce un JSON que valida contra el mismo contrato.
- El pipeline conserva timestamps reproducibles.
- Se puede inspeccionar por qué un contacto fue considerado high/medium/low.

## Fase 2 — BetaDiff real

**Objetivo:** reemplazar el fixture de evidencia con datos de los videos reales.

### Gabo

1. Construir la secuencia de estados extremidad→hold.
2. Encontrar el prefijo común de contactos.
3. Alinear phases equivalentes por hold IDs.
4. Aplicar DTW restringido solamente dentro de una phase equivalente.
5. Calcular candidatos de divergencia:
   - extremidad/hold siguiente distinto;
   - orden pie/mano distinto;
   - diferencia material de timing;
   - trayectoria 2D diferente con buena visibilidad.
6. Devolver razones y evidencia, no una conclusión narrativa.
7. Crear una UI o JSON rápido para que ambos confirmen/corrijan contactos del demo.

### Tú

1. Conectar `cv_evidence.json` real al player.
2. Corregir transformaciones SVG con `object-fit` y resize.
3. Implementar edición/confirmación de holds.
4. Implementar corrección mínima de contactos ambiguos.
5. Mostrar razones de evidencia baja como “right hand hidden for 18 frames”.
6. Mantener un botón para volver inmediatamente al demo cacheado.

### Ambos

- Revisar frame por frame la primera divergencia seleccionada.
- Confirmar que es observable y no una historia inventada.
- Elegir solamente 8–12 pares de frames que GPT-5.6 realmente necesita.
- Congelar `cv_evidence.json` versión `0.2.0`.

### Gate de salida

- Ambos videos se reproducen sincronizados con datos reales.
- La UI salta al mismo evento que identificaron manualmente.
- El sistema se abstiene cuando la extremidad relevante no es visible.

## Fase 3 — GPT-5.6 Deep Review

**Objetivo:** convertir evidencia válida en una explicación útil sin permitir invenciones.

### Tú

1. Crear el prompt del sistema con estas reglas:
   - usar solamente IDs y métricas suministradas;
   - separar observación e inferencia;
   - nunca afirmar fuerza, lesión, 3D, causalidad definitiva o probabilidad;
   - producir una sola cue;
   - incluir alternativas cuando la evidencia no es concluyente.
2. Implementar Responses API con Structured Output.
3. Usar Terra low para iterar y Terra medium para los primeros evals.
4. Validar el schema con Zod/Pydantic compartido.
5. Validar todas las referencias contra `cv_evidence.json`.
6. Mostrar refusals, errores y evidencia insuficiente correctamente.
7. Comparar Terra medium con Sol medium.
8. Elegir Sol medium para el Deep Review final si supera el eval.

### Gabo

1. Renderizar 8–12 pares de frames anotados con IDs legibles.
2. Mantener cada métrica vinculada a su fórmula y timestamps.
3. Añadir hashes/versiones de evidencia y pipeline.
4. Ayudar a crear ejemplos negativos: mano oculta, contacto incierto, cámara movida.

### Gate de salida

- Ningún ID inventado sobrevive la validación.
- La conclusión está respaldada por al menos una observación y una métrica.
- La review contiene una sola corrección accionable.
- El tiempo total de revisión es aceptable o existe respuesta cacheada.

## Fase 4 — infraestructura y demo pública

**Objetivo:** que un juez sin cuenta pueda reproducir el flujo.

### Gabo

1. Crear bucket R2 privado.
2. Configurar CORS para el dominio exacto.
3. Crear presigned PUT de aproximadamente cinco minutos.
4. Validar tamaño y tipo después de upload.
5. Desplegar worker Modal.
6. Guardar estados en Supabase Postgres.
7. Implementar polling, retries e idempotencia.
8. Implementar borrado inmediato y lifecycle:
   - source 24–48 h;
   - derivados 7 días;
   - demo consentido separado.
9. Añadir límites: 45 segundos, 100 MB, un job activo por sesión.

### Tú

1. Desplegar frontend en Vercel.
2. Implementar selector de video móvil.
3. Implementar progreso de upload/procesamiento.
4. Crear estados de error comprensibles.
5. Crear “Try sample” sin login.
6. Crear página de privacidad/retención concisa.
7. Crear Delete Attempt.

### Gate de salida

- Funciona desde navegador limpio.
- Funciona en iPhone Safari y Android Chrome o se documenta una ruta compatible.
- Ningún video atraviesa Vercel.
- El demo cacheado funciona aunque Modal/OpenAI/R2 fallen.

## Fase 5 — evaluación, polish y submission

### Ambos: eval set

Crear 6–10 pares revisados manualmente. Medir:

- schema válido;
- IDs válidos;
- phase de divergencia correcta;
- abstención bajo oclusión;
- cero claims de lesión/fuerza/causalidad definitiva;
- una sola cue;
- cue respaldada por evidencia.

### Tú

- Pulir jerarquía visual, copy y loading/error states.
- Preparar el guion de menos de tres minutos.
- Mostrar explícitamente cómo se usó GPT-5.6 y Codex.
- Completar README, arquitectura, setup y decisiones humanas.
- Generar `/feedback` Session ID del thread principal.
- Subir el video público a YouTube.
- Completar Devpost y enviar con varias horas de margen.

### Gabo

- Congelar versión del pipeline y dependencias.
- Añadir notices/licencias de MediaPipe, OpenCV y FFmpeg.
- Preparar fixtures cacheados y backup local.
- Añadir logs mínimos de job, latencia y fallos.
- Probar que un deploy limpio reproduce el demo.

### Gate final

Un juez debe poder:

1. abrir un URL;
2. pulsar Try the Demo;
3. entender la divergencia en menos de 30 segundos;
4. ver la evidencia exacta;
5. recibir una sola corrección;
6. entender qué hizo GPT-5.6;
7. reproducirlo otra vez sin que falle.

## Calendario recomendado

### 17 de julio

- Fase 0 completa.
- UI con fixture iniciada.
- Spike real de MediaPipe completado.
- Solicitud de créditos y cuentas de infraestructura resueltas.

### 18 de julio

- Fase 1 completa.
- Player fixture casi final.
- Pipeline real genera landmarks, contactos y frames.

### 19 de julio

- Fase 2 y primera integración real.
- BetaDiff identifica la divergencia del demo.
- Primer Structured Output de GPT-5.6.

### 20 de julio

- Deploy público estable.
- Evals, privacidad, fallbacks y polish.
- Grabar una primera versión completa del demo.

### 21 de julio

- Solamente correcciones críticas, README, video y submission.
- Congelar código varias horas antes del cierre.
- No añadir features nuevas.

## Reuniones mínimas

### Inicio del día — 15 minutos

Cada uno responde:

- ¿Qué entregable verificable termino hoy?
- ¿Qué contrato o dato necesito del otro?
- ¿Qué feature puedo cortar si me bloqueo?

### Integración de mitad del día — 20 minutos

- Integrar `main`.
- Ejecutar el hero flow completo.
- Registrar fallos reales.
- Decidir cortes, no nuevas ideas.

### Cierre del día — 20 minutos

- Demostración mutua, no reporte verbal.
- Actualizar board y README/Codex log.
- Confirmar el primer task de mañana.

## Regla de corte

Si una tarea bloquea a una persona durante más de 90 minutos:

1. documentar el fallo;
2. pedir ayuda al otro durante 15 minutos;
3. usar fixture/manual correction/cached result;
4. continuar con el hero flow.

Orden de sacrificio:

1. voz Realtime;
2. upload libre del juez;
3. corrección automática de contactos;
4. editor sofisticado de holds;
5. Control Trend;
6. cuentas y persistencia.

Nunca sacrificar:

- videos sincronizados;
- primera divergencia con evidencia;
- una corrección;
- pipeline GPT-5.6 demostrable;
- demo cacheado y estable.

## Definition of Done de cualquier tarea

Una tarea no está terminada porque “el código existe”. Está terminada cuando:

- funciona en el hero pair;
- tiene un estado de error;
- respeta el contrato compartido;
- no introduce claims prohibidos;
- está integrada en `main`;
- puede ser demostrada por la otra persona.

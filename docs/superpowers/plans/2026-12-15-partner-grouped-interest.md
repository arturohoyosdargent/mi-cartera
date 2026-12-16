# Pago agrupado de intereses

**Goal:** Añadir un pago para varias cuotas pendientes del mismo socio, con un egreso y un comprobante, conservando pago individual e historial.

**Architecture:** Reutilizar `payInterest`, el journal de cada entrega y el egreso `INTERES_SOCIO`. La operación B2 existente guarda maestros, egreso y auditoría en una transacción; el envoltorio y los IDs se retienen antes de transmitir para recuperar respuestas perdidas. El comprobante se reconstruye del egreso y sus journals sin escribir pagos.

**Tech Stack:** JavaScript existente, Firestore/B2, node:test, happy-dom.

**Spec:** Solicitud del usuario de 15/12/2026.

## Restricciones

- No datos reales, migración ni reescritura de historial; no capital ni cuotas futuras modificados.
- Mantener pago y comprobante individual, roles administrador/supervisor y ámbito de sesión.
- No publicación hasta validación Android con mismo rol y autorización de SHA por procedimiento protegido.

## Tareas

- [x] Revisar pago actual, Caja, comprobante y transporte activo B2; confirmar árbol igual al último GitHub `f29e55701527e553057aff8845a05c8b2af50f2f`.
- [x] Núcleo `groupInterest(masters,input)` y `statement(masters,{partner,from,to})`; probar Benji S/450, cuatro cuotas, capital y futuro intactos.
- [x] Transporte `PARTNER_INTEREST_GROUP_PAID`: contexto de entregas leído en transacción, validación de propuesta y único egreso; probar fallo y replay.
- [x] Selector con vencimiento, entrega, importe y total; fecha real/operación; retención exacta del intento y recuperación desde historial.
- [x] Comprobante único PNG descargable/compartible explícitamente, sin envío automático; pruebas de mezcla, alteración y snapshot del saldo al corte.
- [ ] Regresión completa, revisión independiente y candidato identificado.
- [ ] Validación física Android con mismo rol antes de publicación protegida.

## Review focus

- Respuesta perdida: reintentar exactamente misma operación y no duplicar Caja.
- Sesión cambiada o rol cobrador: no transmitir borrador de otro contexto.
- Entregas/capital cambiados durante edición: rechazar por versión sin medio pago.
- Cortes históricos: usar fecha de pago para pagados y fecha vencimiento para pendientes.
- Historial de grupos: recuperar el mismo comprobante sin recalcular saldo histórico ni registrar otro pago.

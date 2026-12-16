# Pago agrupado de intereses: contrato de guardado

El modo servido por `v2/app/firebase-v2-template.js` es `b2-compatible`. El pago agrupado reutiliza `transaction-store`, el mismo límite atómico que los pagos individuales: varias entregas actualizadas, un egreso `INTERES_SOCIO`, una auditoría y un registro de operación se confirman en una sola transacción. No se crea un egreso por cuota. No se modifican las reglas, backend, datos ni contratos de pagos individuales.

La acción nueva es `PARTNER_INTEREST_GROUP_PAID`. El egreso contiene el detalle de cuotas, sus identificadores de journal, fecha real, número de operación y saldo al corte. `interestContextLoanIds` congela todos los identificadores de entregas del socio usados para calcular el saldo, incluyendo entregas sin cuotas seleccionadas. Antes del primer write se leen esos documentos dentro de la transacción y se recalcula la propuesta con `groupInterest`; las versiones esperadas protegen las entregas seleccionadas. El guard compara todo el journal y los importes, por lo que no permite alterar capital, cuotas futuras ni historial anterior mediante el flujo agrupado.

El runtime comprueba el rol autenticado `admin` o `supervisor`, además de su coincidencia con la auditoría. El guard es código del cliente dentro del callback transaccional; la autorización remota sigue dependiendo de las reglas vigentes de V2. No se presenta como una nueva validación semántica instalada en el servidor.

## Contexto completo y reintentos

Antes de emitir el primer write, el runtime consulta al servidor `entries` con `where('partnerLoan.partner', '==', socioSeleccionado)`. No descarga entregas de otros socios. Una diferencia entre los IDs devueltos y `interestContextLoanIds` rechaza con `GROUPED_INTEREST_CONTEXT_CHANGED`, sin writes financieros, y marca la operación de cola `CONFLICTO`. La interfaz debe actualizar los datos y volver a seleccionar las cuotas.

Las lecturas de documentos del contexto forman parte del read set transaccional. Una modificación concurrente de un documento existente provoca reintento de Firestore y una nueva validación. La consulta de exhaustividad está fuera del read set: existe una ventana entre dicha consulta y el commit en la que otra sesión podría crear una entrega nueva. La nueva entrega no se modifica ni se paga con esta operación; el saldo del comprobante representa el contexto verificado inmediatamente antes del commit. Cerrar esa ventana exigiría un índice/versionado por socio, que no se introduce como migración ni cambio de reglas en esta tarea.

La consulta sólo se ejecuta si se va a escribir. Un reintento de una operación ya aplicada usa su fingerprint original y devuelve `ALREADY_APPLIED` aunque se hayan añadido entregas posteriormente. Así se puede recuperar el comprobante sin registrar otro pago. La cola B2 conserva IDs y writes exactos antes del envío; un reply perdido se reintenta con los mismos datos. Los pagos pendientes que se cruzan con el contexto del mismo socio se bloquean hasta resolver el anterior.

El contrato tiene un máximo de 50 cuotas seleccionadas y 200 entregas de contexto. El modo alternativo `spark-native` falla cerrado para la acción agrupada con `V2_GROUPED_INTEREST_B2_CONTRACT_REQUIRED`, porque sus reglas certificadas sólo admiten un master y un egreso. No se amplían ni publican esas reglas.

## Evidencia local

`partner-grouped-transport.spec.cjs` verifica el caso Benji S/450 con cuatro cuotas, una sola salida, capital intacto, cuotas futuras intactas, doble envío, reintento aceptado, fallo atómico, respuesta perdida, rol Auth real, contexto exacto de socio, saldo de una cuota vencida no seleccionada y conflicto con datos actualizados remotamente. Las pruebas usan mapas y datos ficticios; no registran pagos reales. La comprobación física Android/PWA con el mismo rol sigue siendo una verificación aparte antes de publicación.

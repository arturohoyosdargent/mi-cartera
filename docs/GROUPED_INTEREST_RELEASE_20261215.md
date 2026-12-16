# Candidato de pago agrupado · 15/12/2026

El usuario aprobó en Android la demostración aislada del recibo y autorizó publicar el cambio con recuperación inmediata si falla. La aprobación no equivale a una publicación efectuada ni certifica el resto de la app.

Alcance: varias cuotas vencidas del mismo socio, un egreso INTERES_SOCIO, journals vinculados, comprobante único descargable y compartible por acción explícita. El estado de cuenta queda dentro de la app. Se conserva el pago individual. No se migró, reescribió ni registró un pago financiero real.

Fuente remota comprobada: f29e55701527e553057aff8845a05c8b2af50f2f. Producción respondió HTTP200 para app/release.json y declaró v2-pilot-20261206-collection-permission-1. La versión Hosting e3b8af1be8054e50 figura en la publicación del 06/12; su vigencia en live debe confirmarse por API antes de usarla como recuperación. La captura autenticada de Hosting no se completó por fallo de conexión.

Validación nueva: 89/89 casos focales pasan, incluidos recibos individuales, cambios de sesión, atomicidad, doble envío, respuesta perdida, cuotas futuras, estado de cuenta y recuperación del contexto modificado.

Regresión completa previa a ajustar la identidad: 1125/1202 pasan y 77 fallan. Los mismos 77 fallos se reprodujeron en los 18 archivos afectados de la base intacta; no apareció un nombre de fallo nuevo. Hay expectativas antiguas de callables y de builds de octubre. Esta comparación acredita su origen, pero no convierte una suite fallida en PASS.

El workflow ordinario permanece intacto. Su modo full detiene la publicación ante un fallo; la evidencia retenida actual corresponde a la fuente del 06/12 y no debe reutilizarse con los archivos agrupados modificados. No se ejecutó deploy ni rollback y no se afirmó que producción se hubiera actualizado.

Identidad preparada para Android/PWA: v2-pilot-20261215-partner-grouped-interest-1 en release, entrada, guard y Service Worker. No se promovió una estable ni se alteró el catálogo histórico.

Antes de publicar deben resolverse los controles de QA por la vía autorizada, verificar el respaldo live y completar el workflow protegido con su revisión de environment. Una recuperación será exclusivamente de código/Hosting; nunca restaura datos financieros.

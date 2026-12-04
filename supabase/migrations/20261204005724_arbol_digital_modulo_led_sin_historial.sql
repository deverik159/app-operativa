-- ============================================================
-- 3-dic-2026 · Incidencias (Digital, historial de equipos)
-- Qué: «Cambio de Módulo LED» deja de pedir el historial del equipo (equipo
--      que sale, el que entra y su número de serie) al registrar la
--      reparación. Se quita la marca `equipo = 'Módulo LED'` de sus 13
--      soluciones en el árbol de Digital (falla técnica «Módulo LED Dañado»:
--      Pantalla con fallas, Pantalla en negro y Módulos con fallas).
-- Por qué: los técnicos de Digital dicen que al módulo LED no le aplica
--      registrar esos datos (Erik, 3-dic-2026). La marca se prende o apaga
--      por solución desde el 15-oct-2026, sin tocar la app.
-- No cambia: NUC, Equipo de red, Tarjeta receptora, UPS y POE siguen pidiendo
--      el historial; los 2 registros de Módulo LED ya capturados (EVD00048 y
--      BBMM00145) se quedan en incidencias.cambio_equipo y siguen en
--      «Equipos». La base no exige el historial (inc_blindaje_reparacion
--      solo protege la columna), así que nada se rechaza al guardar.
-- Re-ejecutable: la segunda vez no encuentra filas.
-- ============================================================

update public.arbol_digital
set equipo = null
where equipo = 'Módulo LED';

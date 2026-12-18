-- Licencias más claras (18/12/2026): parentesco en las licencias por
-- fallecimiento (para sugerir los días). Solo agrega una columna; no toca datos.
-- Correr ANTES de publicar el código nuevo (lo usa al registrar ausencias).
ALTER TABLE public.ausencias ADD COLUMN IF NOT EXISTS parentesco TEXT

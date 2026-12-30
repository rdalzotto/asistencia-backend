// Cliente de una constancia (30/12/2026). Antes se tomaba el primer destino de la
// visita: con dos clientes, la del segundo salía con el logo y la carpeta del primero.
// Vale, en orden: el nombre escrito en la constancia, el destino con que se empezó y,
// si la visita es a un solo cliente, ese. Si no se sabe, ninguno (lo asigna la oficina).
// Requiere la constancia con el alias «c»; deja el destino en «d».
const UNIR_DESTINO = `
      LEFT JOIN LATERAL (
        SELECT dx.id, dx.nombre, dx.logo_url, dx.crm_establecimiento_id
          FROM public.destinos_externos dx
          CROSS JOIN LATERAL (SELECT
            COALESCE(lower(trim(dx.nombre)) = lower(trim(split_part(c.establecimiento_sector, ' — ', 1))), FALSE) AS por_nombre,
            COALESCE(dx.id = c.destino_id, FALSE) AS por_id,
            COALESCE((SELECT count(DISTINCT lower(trim(vd.cliente_nombre))) = 1 AND min(lower(trim(vd.cliente_nombre))) = lower(trim(dx.nombre))
                        FROM public.visita_destinos vd WHERE vd.visita_id = c.visita_id), FALSE) AS por_visita) m
         WHERE dx.empleador_id = c.empleador_id AND (m.por_nombre OR m.por_id OR m.por_visita)
         ORDER BY m.por_nombre DESC, m.por_id DESC, (dx.crm_establecimiento_id IS NOT NULL) DESC, dx.id LIMIT 1
      ) d ON true`;
module.exports = { UNIR_DESTINO };

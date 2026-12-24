// Catálogo de planillas de chequeo — rubro Distribución eléctrica y fibra óptica.
// BORRADOR 23/12/2026, en revisión de Rogelio. Todavía NO está conectado a la app.
//
// Redacción propia de EXIT. Las equivalencias (último campo) dicen a qué punto del
// informe del colaborador externo corresponde cada ítem, para que las visitas hechas
// con su app y las de EXIT se sumen en el mismo resumen anual. Se nombran por
// categoría y posición; no se copian sus textos.
//
// Formato: [codigo, texto, referencia, tipo, criticidad, nivel, medida, riesgo, equivalencias]
//   Los siete primeros campos son los de catalogoAgro.js.
//   referencia: null hasta verificar cada cita contra el texto oficial; mientras tanto
//               el tipo queda en BP. No inventar normas.
//   riesgo:     clave de RIESGOS; es lo que une el desvío con la matriz de EXIT Riesgos.
// Los códigos NO se reutilizan.

const CATALOGO_ELECTRICO_VERSION = 0;

const RIESGOS = {
  ELEC: 'Contacto eléctrico', ARCO: 'Arco eléctrico y quemaduras', ALT: 'Caída de altura',
  OBJ: 'Caída de objetos sobre personas', VIAL: 'Atropello o choque en la vía pública',
  VUELCO: 'Vuelco o desplazamiento del vehículo o grúa', IZAJE: 'Golpe o aplastamiento por carga suspendida',
  POSTE: 'Caída o rotura del poste', POZO: 'Caída a pozo o derrumbe de zanja', CORTE: 'Golpes, cortes y proyección de partículas',
  OPT: 'Daño en los ojos por fibra o fuente óptica', TERC: 'Daños a terceros o mordeduras', EMER: 'Respuesta tardía ante una emergencia',
  AGR: 'Agresión de terceros',
  ORG: 'Falta de organización y control del trabajo',
};

const NOMBRE = { clave: 'nombre', etiqueta: 'Nombre o sector', tipo: 'texto', requerido: true };

const MODULOS = [
  { codigo: 'E0', nombre: 'Cuadrilla y organización del trabajo', repetible: false, orden: 200,
    descripcion: 'Quién trabaja, con qué orden y si se planificó la tarea.',
    campos: [
      { clave: 'sector', etiqueta: 'Sector de la Cooperativa', tipo: 'texto' },
      { clave: 'ejecutor', etiqueta: 'Cuadrilla propia o contratista (nombre)', tipo: 'texto', requerido: true },
      { clave: 'ot', etiqueta: 'Orden de trabajo', tipo: 'texto' },
      { clave: 'responsable', etiqueta: 'Responsable de la cuadrilla', tipo: 'texto', requerido: true },
      { clave: 'operarios', etiqueta: 'Cantidad de operarios', tipo: 'numero' },
      { clave: 'movil', etiqueta: 'Móvil o hidroelevador (dominio)', tipo: 'texto' },
      { clave: 'gps', etiqueta: 'Ubicación', tipo: 'gps' },
    ],
    items: [
      ['E0.01', 'La cuadrilla repasó la tarea y sus riesgos antes de empezar', null, 'BP', 2, 'B', 'Hacer una charla breve de inicio y dejarla registrada.', 'ORG', []],
      ['E0.02', 'Hay un responsable designado en el lugar durante toda la tarea', null, 'BP', 2, 'B', 'Designar un responsable presente.', 'ORG', []],
      ['E0.03', 'El personal está habilitado y capacitado para la tarea que realiza', null, 'BP', 1, 'B', 'Retirar de la tarea a quien no esté habilitado y capacitarlo.', 'ORG', []],
      ['E0.04', 'Contratistas con cobertura de ART o seguro vigente', null, 'BP', 2, 'B', 'Pedir la documentación antes de autorizar el ingreso.', 'ORG', []],
    ] },
  { codigo: 'E1', nombre: 'Elementos de protección personal', repetible: false, orden: 201,
    descripcion: 'Comunes a todos los trabajos en red.', campos: [],
    items: [
      ['E1.01', 'Todos usan casco sujeto con barbijo', null, 'BP', 1, 'B', 'Detener la tarea de quien no lo use; reponer el barbijo.', 'ALT', ['EPP1']],
      ['E1.02', 'Protección ocular puesta', null, 'BP', 2, 'B', 'Entregar y exigir anteojos.', 'CORTE', ['EPP2']],
      ['E1.03', 'Calzado de seguridad apto para riesgo eléctrico', null, 'BP', 2, 'B', 'Reemplazar el calzado que no sea apto.', 'ELEC', ['EPP3']],
      ['E1.04', 'Guantes de trabajo adecuados a lo que se está haciendo', null, 'BP', 2, 'B', 'Entregar el guante que corresponde a la tarea.', 'CORTE', ['EPP4']],
      ['E1.05', 'BT: guantes aislantes de la clase que corresponde, cuando puede haber contacto con tensión', null, 'BP', 1, 'B', 'Detener la tarea hasta contar con los guantes.', 'ELEC', ['EPP5-BT']],
      ['E1.06', 'MT: guantes aislantes de la clase que corresponde, con sobreguante de cuero', null, 'BP', 1, 'B', 'Detener la tarea hasta contar con los guantes y su protector.', 'ELEC', ['EPP5-MT']],
      ['E1.07', 'Ropa de alta visibilidad a la vista, sin abrigos que la tapen', null, 'BP', 2, 'B', 'Usar el chaleco reflectivo por encima del abrigo.', 'VIAL', ['EPP6']],
      ['E1.08', 'Elementos de protección sanos, limpios y bien colocados', null, 'BP', 2, 'B', 'Retirar de uso lo dañado y reponerlo.', 'ORG', ['EPP7']],
    ] },
  { codigo: 'E2', nombre: 'Señalización en la vía pública', repetible: false, orden: 202,
    descripcion: 'Protección de vecinos, peatones y tránsito.', campos: [],
    items: [
      ['E2.01', 'Sector de trabajo cerrado con conos, vallas o cinta', null, 'BP', 2, 'B', 'Delimitar antes de seguir.', 'VIAL', ['SV1']],
      ['E2.02', 'Carteles que avisan que hay trabajos en la calle o vereda', null, 'BP', 2, 'B', 'Colocar la cartelería antes del sector.', 'VIAL', ['SV2']],
      ['E2.03', 'Los peatones tienen por dónde pasar sin riesgo', null, 'BP', 2, 'B', 'Marcar un paso alternativo.', 'TERC', ['SV3']],
      ['E2.04', 'Nadie ajeno a la tarea puede quedar debajo del trabajo', null, 'BP', 1, 'B', 'Detener la tarea y cerrar la zona de caída.', 'OBJ', ['SV4']],
      ['E2.05', 'Si se ocupa la calzada, una persona ordena el tránsito', null, 'BP', 2, 'B', 'Designar un banderillero.', 'VIAL', ['SV5']],
      ['E2.06', 'De noche o con poca visibilidad, el lugar está bien iluminado', null, 'BP', 2, 'B', 'Sumar iluminación o reprogramar.', 'VIAL', ['SV6']],
    ] },
  { codigo: 'E3', nombre: 'Vehículo, grúa e hidroelevador', repetible: true, orden: 203,
    descripcion: 'Uno por móvil.', campos: [{ clave: 'nombre', etiqueta: 'Móvil (dominio)', tipo: 'texto', requerido: true }],
    items: [
      ['E3.01', 'Estacionado donde se lo ve con tiempo: sin curvas, esquinas ciegas ni accesos tapados', null, 'BP', 2, 'B', 'Reubicar el móvil.', 'VIAL', ['MG1']],
      ['E3.02', 'El terreno es firme y el equipo está nivelado', null, 'BP', 2, 'B', 'Buscar otro apoyo o nivelar.', 'VUELCO', ['MG2']],
      ['E3.03', 'Estabilizadores extendidos por completo y con base de apoyo si el suelo es blando', null, 'BP', 1, 'B', 'Bajar la pluma y apoyar bien antes de seguir.', 'VUELCO', ['MG3']],
      ['E3.04', 'Freno de estacionamiento puesto y ruedas con calzas', null, 'BP', 2, 'B', 'Colocar freno y calzas.', 'VUELCO', ['MG4']],
      ['E3.05', 'Baliza y luces funcionando', null, 'BP', 2, 'B', 'Encender o reparar.', 'VIAL', ['MG5']],
      ['E3.06', 'Conos colocados con anticipación, delante y detrás del móvil', null, 'BP', 2, 'B', 'Colocar los conos.', 'VIAL', ['MG6']],
      ['E3.07', 'El recorrido de la pluma está cerrado y sin personas debajo', null, 'BP', 1, 'B', 'Detener el movimiento y despejar.', 'IZAJE', ['MG7']],
      ['E3.08', 'La pluma mantiene en todo momento la distancia de seguridad a las líneas con tensión', null, 'BP', 1, 'B', 'Detener la maniobra; pedir corte o cambiar la posición.', 'ELEC', ['MG8']],
      ['E3.09', 'Puertas y cajones abiertos hacia la calle, señalizados', null, 'BP', 3, 'B', 'Cerrar o señalizar.', 'VIAL', ['MG9']],
      ['E3.10', 'Hidroelevador o grúa con revisión vigente y controles funcionando', null, 'BP', 1, 'B', 'No usar el equipo hasta revisarlo.', 'VUELCO', []],
    ] },
  { codigo: 'E4', nombre: 'Trabajo en altura en postes, escalera o hidroelevador', repetible: true, orden: 204,
    descripcion: 'Indicar el medio de acceso. Lo que no corresponde se marca No aplica.',
    campos: [{ clave: 'nombre', etiqueta: 'Medio de acceso', tipo: 'opcion', opciones: ['Hidroelevador', 'Escalera', 'Trepadores'], requerido: true }],
    items: [
      ['E4.01', 'Arnés de cuerpo entero bien ajustado', null, 'BP', 1, 'B', 'Bajar a la persona y ajustar o reemplazar el arnés.', 'ALT', ['TA1']],
      ['E4.02', 'Doble cabo con ganchos con traba, sujeto por encima de la persona', null, 'BP', 1, 'B', 'Detener la tarea y corregir el punto de sujeción.', 'ALT', ['TA2']],
      ['E4.03', 'La persona está sujeta siempre: al subir, al trabajar y al bajar', null, 'BP', 1, 'B', 'Detener la tarea y repasar la técnica.', 'ALT', ['TA3']],
      ['E4.04', 'Hidroelevador: quien trabaja está sujeto al punto de anclaje de la barquilla', null, 'BP', 1, 'B', 'Bajar la barquilla y sujetar a la persona.', 'ALT', ['TA4']],
      ['E4.05', 'Hidroelevador: no se supera la carga admitida de la barquilla', null, 'BP', 2, 'B', 'Retirar peso.', 'VUELCO', ['TA5']],
      ['E4.06', 'Se deja de trabajar en altura con viento fuerte, lluvia o tormenta', null, 'BP', 2, 'B', 'Suspender la tarea.', 'ALT', ['TA6']],
      ['E4.07', 'La cuadrilla puede rescatar a una persona suspendida: tiene el equipo y sabe usarlo', null, 'BP', 2, 'B', 'Llevar el equipo de rescate y practicar.', 'EMER', ['TA7']],
      ['E4.08', 'Escalera aislante, sana, con buena inclinación, atada y con alguien que la sostiene', null, 'BP', 1, 'B', 'No subir hasta asegurarla.', 'ALT', []],
    ] },
  { codigo: 'E5', nombre: 'Red de baja tensión y postes', repetible: true, orden: 205,
    descripcion: 'Postes, líneas preensambladas, tableros y medidores.', campos: [NOMBRE],
    items: [
      ['E5.01', 'La línea se cortó, se bloqueó y se puso el cartel antes de tocarla', null, 'BP', 1, 'B', 'Detener la tarea hasta cortar y bloquear.', 'ELEC', ['BT1']],
      ['E5.02', 'Se comprobó que no hay tensión, con un detector que se probó antes', null, 'BP', 1, 'B', 'Detener la tarea y verificar.', 'ELEC', ['BT2']],
      ['E5.03', 'Puesta a tierra colocada cuando la tarea la necesita', null, 'BP', 1, 'B', 'Colocar la puesta a tierra antes de seguir.', 'ELEC', ['BT3']],
      ['E5.04', 'Antes de subir se revisó la base y el estado del poste', null, 'BP', 1, 'B', 'No subir; usar hidroelevador o sujetar el poste.', 'POSTE', ['BT4']],
      ['E5.05', 'Al levantar un poste no hay nadie debajo ni en su radio de caída', null, 'BP', 1, 'B', 'Detener el izado y despejar.', 'IZAJE', ['BT5']],
      ['E5.06', 'El poste que se retira está sujeto antes de soltarlo', null, 'BP', 1, 'B', 'Sujetarlo antes de cortar o soltar.', 'POSTE', ['BT6']],
      ['E5.07', 'Los pozos abiertos quedan tapados y señalizados', null, 'BP', 2, 'B', 'Tapar y señalizar.', 'POZO', ['BT7']],
      ['E5.08', 'En tableros y medidores con tensión solo interviene personal habilitado', null, 'BP', 1, 'B', 'Detener la intervención.', 'ELEC', ['BT8']],
      ['E5.09', 'No hay personas ajenas cerca del tablero o medidor abierto', null, 'BP', 2, 'B', 'Alejar a terceros y cerrar el sector.', 'TERC', ['BT9']],
    ] },
  { codigo: 'E6', nombre: 'Red de media tensión', repetible: true, orden: 206,
    descripcion: 'Cables subterráneos o aéreos, conexión, desconexión y fusibles.', campos: [NOMBRE],
    items: [
      ['E6.01', 'La maniobra está coordinada y confirmada con el centro de operación', null, 'BP', 1, 'B', 'No intervenir sin confirmación.', 'ELEC', ['MT1']],
      ['E6.02', 'Pértiga aislante limpia, sin fisuras y con ensayo vigente', null, 'BP', 1, 'B', 'Retirar la pértiga de uso.', 'ELEC', ['MT2']],
      ['E6.03', 'Se comprobó que no hay tensión, con detector para media tensión', null, 'BP', 1, 'B', 'Detener la tarea y verificar.', 'ELEC', ['MT3']],
      ['E6.04', 'Hay puesta a tierra temporaria a cada lado del lugar de trabajo', null, 'BP', 1, 'B', 'Detener la tarea hasta colocarla.', 'ELEC', ['MT4']],
      ['E6.05', 'Se respeta la distancia mínima a las partes con tensión', null, 'BP', 1, 'B', 'Alejarse; pedir corte o colocar barreras.', 'ELEC', ['MT5']],
      ['E6.06', 'Zanja cerrada con vallas y con una forma segura de entrar y salir', null, 'BP', 2, 'B', 'Vallar y colocar escalera.', 'POZO', ['MT6']],
      ['E6.07', 'Protección facial y ropa contra arco eléctrico en las maniobras que la necesitan', null, 'BP', 1, 'B', 'No maniobrar sin esa protección.', 'ARCO', []],
    ] },
  { codigo: 'E7', nombre: 'Fibra óptica en postes', repetible: true, orden: 207,
    descripcion: 'Cajas y cableado en postes compartidos con la red eléctrica.', campos: [NOMBRE],
    items: [
      ['E7.01', 'Se mantiene la distancia a los cables eléctricos del poste compartido', null, 'BP', 1, 'B', 'Bajar y replantear la tarea o pedir corte.', 'ELEC', ['FO1']],
      ['E7.02', 'Nadie se apoya ni se sujeta en la red eléctrica', null, 'BP', 1, 'B', 'Detener la tarea.', 'ELEC', ['FO2']],
      ['E7.03', 'Se verificó que el poste y sus herrajes no tienen tensión antes de subir', null, 'BP', 1, 'B', 'No subir hasta verificar.', 'ELEC', ['FO3']],
      ['E7.04', 'Al fusionar se usan anteojos y los restos de fibra van a un recipiente cerrado', null, 'BP', 2, 'B', 'Usar el recipiente y limpiar el puesto.', 'OPT', ['FO4']],
      ['E7.05', 'Nadie mira de frente el conector ni la fuente de luz', null, 'BP', 2, 'B', 'Apagar la fuente antes de revisar.', 'OPT', ['FO5']],
    ] },
  { codigo: 'E8', nombre: 'Trabajo en domicilios', repetible: true, orden: 208,
    descripcion: 'Instalación dentro de casas o locales.', campos: [NOMBRE],
    items: [
      ['E8.01', 'Mascotas y personas de la casa, lejos del trabajo', null, 'BP', 2, 'B', 'Pedir que las retiren antes de empezar.', 'TERC', ['DOM1']],
      ['E8.02', 'Escalera de interior estable y bien apoyada', null, 'BP', 2, 'B', 'Reubicarla o cambiarla.', 'ALT', ['DOM2']],
      ['E8.03', 'Antes de perforar se buscaron caños y cables en la pared', null, 'BP', 1, 'B', 'Usar detector antes de perforar.', 'ELEC', ['DOM3']],
      ['E8.04', 'Taladro con doble aislación y cable sano', null, 'BP', 2, 'B', 'Cambiar la herramienta.', 'ELEC', ['DOM4']],
      ['E8.05', 'Al perforar se protegen ojos y oídos', null, 'BP', 2, 'B', 'Colocarse la protección.', 'CORTE', ['DOM5']],
    ] },
  // Sector Conexiones y Recupero de Energía. Unido a los procedimientos PCX 1 a 10 del
  // manual de la Cooperativa (sept. 2025, rev. 1). Los EPP no reemplazan la habilitación.
  { codigo: 'E10', nombre: 'Conexiones, suspensión y corte de suministro', repetible: true, orden: 210,
    descripcion: 'Uno por suministro. Indicar qué procedimiento se está haciendo.',
    campos: [
      { clave: 'nombre', etiqueta: 'Suministro o medidor', tipo: 'texto', requerido: true },
      { clave: 'pcx', etiqueta: 'Procedimiento', tipo: 'opcion', requerido: true, opciones: ['PCX 1', 'PCX 2', 'PCX 3', 'PCX 4', 'PCX 5', 'PCX 6', 'PCX 7', 'PCX 8', 'PCX 9', 'PCX 10', 'Conexión clandestina (sin procedimiento)'] },
      { clave: 'tension', etiqueta: '¿La red quedó con tensión durante la maniobra?', tipo: 'si_no', requerido: true },
    ],
    items: [
      '#Antes de empezar',
      ['E10.01', 'La cuadrilla tiene el procedimiento de la tarea y lo está siguiendo', null, 'BP', 2, 'B', 'Repasar el procedimiento antes de seguir.', 'ORG', []],
      ['E10.02', 'Se evaluó hacer la tarea con la línea cortada', null, 'BP', 2, 'B', 'Consultar con el responsable si se puede cortar.', 'ELEC', []],
      ['E10.03', 'Si la red queda con tensión, la maniobra la hace solo personal habilitado para trabajos con tensión', null, 'BP', 1, 'B', 'Detener la maniobra: cortar la línea o convocar personal habilitado.', 'ELEC', []],
      ['E10.04', 'Trabajan al menos dos personas, comunicadas entre sí', null, 'BP', 1, 'B', 'No iniciar la maniobra con una sola persona.', 'EMER', []],
      ['E10.05', 'Se comprobó que no entra tensión desde la instalación del usuario', null, 'BP', 1, 'B', 'Suspender la tarea e informar al usuario y al responsable.', 'ELEC', []],
      ['E10.06', 'El usuario no está consumiendo: interruptor general abierto', null, 'BP', 1, 'B', 'No conectar ni desconectar con consumo; avisar al responsable.', 'ARCO', []],
      '#Durante la maniobra',
      ['E10.07', 'Guantes aislantes revisados antes de usarlos y puestos antes de acercarse a la red', null, 'BP', 1, 'B', 'Bajar o alejarse y colocarse los guantes.', 'ELEC', []],
      ['E10.08', 'Protección facial contra arco y ropa apta puestas al abrir cajas, tomar fusibles o trabajar en borneras', null, 'BP', 1, 'B', 'Detener la maniobra hasta contar con la protección.', 'ARCO', []],
      ['E10.09', 'Las partes con tensión cercanas están cubiertas con mantas o protectores', null, 'BP', 1, 'B', 'Cubrir antes de seguir.', 'ELEC', []],
      ['E10.10', 'Alfombra aislante colocada en trabajos a nivel del suelo', null, 'BP', 2, 'B', 'Colocar la alfombra.', 'ELEC', []],
      ['E10.11', 'Neutro y fases se conectan o desconectan en el orden del procedimiento', null, 'BP', 1, 'B', 'Detener y consultar al responsable.', 'ELEC', []],
      '#Al terminar',
      ['E10.12', 'Se midió el resultado y la caja quedó cerrada y precintada, sin partes con tensión al alcance', null, 'BP', 1, 'B', 'No retirarse hasta dejarla segura.', 'TERC', []],
      '#Situaciones con el usuario',
      ['E10.13', 'La cuadrilla puede retirarse si hay amenazas, y sabe a quién avisar', null, 'BP', 1, 'B', 'Retirarse y avisar al responsable.', 'AGR', []],
      ['E10.14', 'Ante una conexión clandestina no se interviene hasta que el responsable defina cómo hacerlo', null, 'BP', 1, 'B', 'Detener la tarea y pedir instrucciones.', 'ELEC', []],
    ] },
  { codigo: 'E9', nombre: 'Herramientas, emergencias y orden', repetible: false, orden: 209,
    descripcion: 'Cierre de toda visita.', campos: [],
    items: [
      '#Herramientas e izaje',
      ['E9.01', 'Herramientas sanas y apropiadas para la tarea', null, 'BP', 2, 'B', 'Retirar de uso las dañadas.', 'CORTE', ['HE1']],
      ['E9.02', 'En tareas eléctricas, herramientas con aislación', null, 'BP', 1, 'B', 'No usar herramientas sin aislación.', 'ELEC', ['HE2']],
      ['E9.03', 'Eslingas, ganchos y aparejos sin daños y con carga admitida a la vista', null, 'BP', 1, 'B', 'Retirarlos de uso.', 'IZAJE', ['HE3']],
      '#Emergencias',
      ['E9.04', 'Botiquín completo y a mano en el móvil', null, 'BP', 2, 'B', 'Reponer.', 'EMER', ['EM1']],
      ['E9.05', 'Extintor cargado, vigente y a mano en el móvil', null, 'BP', 2, 'B', 'Reemplazar o recargar.', 'EMER', ['EM2']],
      ['E9.06', 'Hay comunicación en el lugar y se conocen los teléfonos de emergencia', null, 'BP', 2, 'B', 'Asegurar un medio de comunicación.', 'EMER', []],
      '#Orden y limpieza',
      ['E9.07', 'Los materiales no bloquean el paso', null, 'BP', 3, 'B', 'Reacomodar.', 'TERC', ['OL1']],
      ['E9.08', 'Se retiran residuos y materiales sobrantes al terminar', null, 'BP', 3, 'B', 'Limpiar antes de irse.', 'TERC', ['OL2']],
    ] },
];

const PLANTILLAS = [
  { codigo: 'P-EBT', nombre: 'Obras en baja tensión', nivel: 'B', modulos: ['E0', 'E1', 'E2', 'E3', 'E4', 'E5', 'E9'], descripcion: 'Postes, preensamblado, tableros y medidores.' },
  { codigo: 'P-EMT', nombre: 'Intervenciones en media tensión', nivel: 'B', modulos: ['E0', 'E1', 'E2', 'E3', 'E4', 'E6', 'E9'], descripcion: 'Cables subterráneos o aéreos, maniobras y fusibles.' },
  { codigo: 'P-EFO', nombre: 'Fibra óptica', nivel: 'B', modulos: ['E0', 'E1', 'E2', 'E3', 'E4', 'E7', 'E8', 'E9'], descripcion: 'Cajas, cableado e instalación en domicilios.' },
  { codigo: 'P-ECX', nombre: 'Conexiones y recupero de energía', nivel: 'B', modulos: ['E0', 'E1', 'E2', 'E3', 'E4', 'E10', 'E9'], descripcion: 'Conexión, suspensión y corte de suministro (PCX 1 a 10).' },
];

module.exports = { CATALOGO_ELECTRICO_VERSION, RIESGOS, MODULOS, PLANTILLAS };

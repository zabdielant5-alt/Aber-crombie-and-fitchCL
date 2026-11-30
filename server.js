const express = require('express');
const cors    = require('cors');
const mysql   = require('mysql2/promise');
//Esto es para crear las sesiones de los clientes
const session = require('express-session');
const bcrypt = require('bcryptjs');
 
const app = express();
//Aquí se llama a las funciones necesarias para poder iniciar las sesiones
app.use(express.json()); 
app.use(session({
  secret: 'abercrombie-secret',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: false,
    maxAge: 1000 * 60 * 60 * 24
  }
}));
app.use(cors());
 
// ══════════════════════════════════════════
//  CONFIGURACIÓN DE CONEXIÓN 
// ══════════════════════════════════════════
const pool = mysql.createPool({
  host:     'localhost',    
  user:     'root',         
  password: 'Zabdiel_677@', 
  database: 'SistemaVentas',
  waitForConnections: true,
  connectionLimit: 10,
});
 
// ── Verificar conexión al arrancar ──
pool.getConnection()
  .then(conn => { console.log('✅ Conectado a MySQL — SistemaVentas'); conn.release(); })
  .catch(err  => console.error('❌ Error de conexión MySQL:', err.message));
 
// ══════════════════════════════════════════
//  HELPER — manejo de errores
// ══════════════════════════════════════════
const handle = fn => async (req, res) => {
  try { await fn(req, res); }
  catch (err) { console.error(err); res.status(500).json({ error: err.message }); }
};
 
// ══════════════════════════════════════════
//  CLIENTES
// ══════════════════════════════════════════
app.get('/api/clientes', handle(async (req, res) => {
  const [rows] = await pool.query(`
    SELECT c.*,
           COUNT(o.ID_Orden) AS ordenes
    FROM   CLIENTE c
    LEFT JOIN ORDEN o ON o.ID_Cliente = c.ID_Cliente
    GROUP BY c.ID_Cliente
    ORDER BY c.ID_Cliente
  `);
  res.json(rows);
}));
 
app.post('/api/clientes', handle(async (req, res) => {
  const { nombre, apellido, email } = req.body;
  if (!nombre || !apellido || !email)
    return res.status(400).json({ error: 'Faltan campos obligatorios' });
 
  const [[{ maxId }]] = await pool.query('SELECT COALESCE(MAX(ID_Cliente),0)+1 AS maxId FROM CLIENTE');
  await pool.query(
    'INSERT INTO CLIENTE (ID_Cliente, Nombre, Apellido, Email) VALUES (?,?,?,?)',
    [maxId, nombre, apellido, email]
  );
  res.json({ ok: true, id: maxId });
}));
 
app.put('/api/clientes/:id', handle(async (req, res) => {
  const { nombre, apellido, email } = req.body;
  await pool.query(
    'UPDATE CLIENTE SET Nombre=?, Apellido=?, Email=? WHERE ID_Cliente=?',
    [nombre, apellido, email, req.params.id]
  );
  res.json({ ok: true });
}));
 
app.delete('/api/clientes/:id', handle(async (req, res) => {
  await pool.query('DELETE FROM CLIENTE WHERE ID_Cliente=?', [req.params.id]);
  res.json({ ok: true });
}));
 
// ══════════════════════════════════════════
//  PRODUCTOS
// ══════════════════════════════════════════
app.get('/api/productos', handle(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM PRODUCTO_ESPECIFICO ORDER BY SKU');
  // Agrega campo "estado" calculado
  const productos = rows.map(p => ({
    ...p,
    estado: p.Stock === 0 ? 'Agotado' : p.Stock <= 5 ? 'Bajo stock' : 'Disponible'
  }));
  res.json(productos);
}));
 
app.post('/api/productos', handle(async (req, res) => {
  const { sku, descripcion, stock, precio } = req.body;
  if (!sku || !precio)
    return res.status(400).json({ error: 'SKU y precio son obligatorios' });
 
  await pool.query(
    'INSERT INTO PRODUCTO_ESPECIFICO (SKU, Descripcion, Stock, Precio) VALUES (?,?,?,?)',
    [sku, descripcion || '', stock ?? 0, precio]
  );
  res.json({ ok: true, sku });
}));
 
app.put('/api/productos/:sku', handle(async (req, res) => {
  const { descripcion, stock, precio } = req.body;
  await pool.query(
    'UPDATE PRODUCTO_ESPECIFICO SET Descripcion=?, Stock=?, Precio=? WHERE SKU=?',
    [descripcion, stock, precio, req.params.sku]
  );
  res.json({ ok: true });
}));
 
app.delete('/api/productos/:sku', handle(async (req, res) => {
  await pool.query('DELETE FROM PRODUCTO_ESPECIFICO WHERE SKU=?', [req.params.sku]);
  res.json({ ok: true });
}));
 
// ══════════════════════════════════════════
//  ÓRDENES
// ══════════════════════════════════════════
app.get('/api/ordenes', handle(async (req, res) => {
  const [rows] = await pool.query(`
    SELECT o.ID_Orden   AS id,
           CONCAT(c.Nombre,' ',c.Apellido) AS cliente,
           o.Fecha      AS fecha,
           o.Costo_Total AS total,
           m.Tipo_Entrega AS entrega,
           m.Estado     AS estado,
           m.Tracking   AS tracking
    FROM   ORDEN o
    JOIN   CLIENTE        c ON c.ID_Cliente        = o.ID_Cliente
    JOIN   METODO_ENTREGA m ON m.ID_Metodo_Entrega = o.ID_Metodo_Entrega
    ORDER  BY o.Fecha DESC
  `);
  res.json(rows);
}));
 
app.post('/api/ordenes', handle(async (req, res) => {
  const { id_cliente, sku, cantidad, tipo_entrega } = req.body;
 
  // 1. Verificar stock
  const [[prod]] = await pool.query(
    'SELECT * FROM PRODUCTO_ESPECIFICO WHERE SKU=?', [sku]
  );
  if (!prod) return res.status(404).json({ error: 'Producto no encontrado' });
  if (prod.Stock < cantidad) return res.status(400).json({ error: 'Stock insuficiente' });
 
  // 2. Crear método de entrega
  const [[{ midEnt }]] = await pool.query(
    'SELECT COALESCE(MAX(ID_Metodo_Entrega),0)+1 AS midEnt FROM METODO_ENTREGA'
  );
  await pool.query(
    'INSERT INTO METODO_ENTREGA (ID_Metodo_Entrega, Tracking, Tipo_Entrega, Estado) VALUES (?,?,?,?)',
    [midEnt, 'TRK-'+Date.now(), tipo_entrega, 'Pendiente']
  );
 
  // 3. Crear orden
  const [[{ midOrd }]] = await pool.query(
    'SELECT COALESCE(MAX(ID_Orden),0)+1 AS midOrd FROM ORDEN'
  );
  const total = prod.Precio * cantidad;
  await pool.query(
    'INSERT INTO ORDEN (ID_Orden, Fecha, Costo_Total, ID_Cliente, ID_Metodo_Entrega) VALUES (?,CURDATE(),?,?,?)',
    [midOrd, total, id_cliente, midEnt]
  );
 
  // 4. Crear order item
  const [[{ midItem }]] = await pool.query(
    'SELECT COALESCE(MAX(ID_OrderItem),0)+1 AS midItem FROM ORDER_ITEMS'
  );
  await pool.query(
    'INSERT INTO ORDER_ITEMS (ID_OrderItem, Cantidad, ID_Orden, SKU) VALUES (?,?,?,?)',
    [midItem, cantidad, midOrd, sku]
  );
 
  // 5. Descontar stock
  await pool.query(
    'UPDATE PRODUCTO_ESPECIFICO SET Stock=Stock-? WHERE SKU=?',
    [cantidad, sku]
  );
 
  res.json({ ok: true, id_orden: midOrd });
}));
 
app.put('/api/ordenes/:id/estado', handle(async (req, res) => {
  const { estado } = req.body;
  await pool.query(`
    UPDATE METODO_ENTREGA m
    JOIN   ORDEN o ON o.ID_Metodo_Entrega = m.ID_Metodo_Entrega
    SET    m.Estado = ?
    WHERE  o.ID_Orden = ?
  `, [estado, req.params.id]);
  res.json({ ok: true });
}));
 
// ══════════════════════════════════════════
//  DEVOLUCIONES
// ══════════════════════════════════════════
app.get('/api/devoluciones', handle(async (req, res) => {
  const [rows] = await pool.query(`
    SELECT d.*,
           CONCAT(c.Nombre,' ',c.Apellido) AS cliente_nombre
    FROM   DEVOLUCION d
    JOIN   CLIENTE c ON c.ID_Cliente = d.ID_Cliente
    ORDER  BY d.Fecha DESC
  `);
  res.json(rows);
}));
 
app.post('/api/devoluciones', handle(async (req, res) => {
  const { id_cliente, id_orden, monto, paqueteria, tienda, comprobante } = req.body;
  if (!id_cliente || !id_orden)
    return res.status(400).json({ error: 'Faltan campos obligatorios' });
 
  const [[{ mid }]] = await pool.query(
    'SELECT COALESCE(MAX(ID_Devolucion),0)+1 AS mid FROM DEVOLUCION'
  );
  await pool.query(`
    INSERT INTO DEVOLUCION
      (ID_Devolucion, Monto, Paqueteria, Fecha, Tienda, Comprobante, ID_Cliente, ID_Orden)
    VALUES (?,?,?,CURDATE(),?,?,?,?)
  `, [mid, monto ?? 0, paqueteria || '', tienda || '', comprobante || '', id_cliente, id_orden]);
 
  res.json({ ok: true, id: mid });
}));
 
app.delete('/api/devoluciones/:id', handle(async (req, res) => {
  await pool.query('DELETE FROM DEVOLUCION WHERE ID_Devolucion=?', [req.params.id]);
  res.json({ ok: true });
}));
 
// ══════════════════════════════════════════
//  REEMBOLSOS
// ══════════════════════════════════════════
app.get('/api/reembolsos', handle(async (req, res) => {
  const [rows] = await pool.query(`
    SELECT r.*,
           CONCAT(c.Nombre,' ',c.Apellido) AS cliente_nombre,
           d.Monto AS monto_devolucion
    FROM   REEMBOLSO r
    JOIN   DEVOLUCION d ON d.ID_Devolucion = r.ID_Devolucion
    JOIN   CLIENTE    c ON c.ID_Cliente    = d.ID_Cliente
    ORDER  BY r.Fecha DESC
  `);
  res.json(rows);
}));
 
app.post('/api/reembolsos', handle(async (req, res) => {
  const { id_devolucion, tipo_reembolso, no_transaccion } = req.body;
  if (!id_devolucion)
    return res.status(400).json({ error: 'id_devolucion es obligatorio' });
 
  const [[{ mid }]] = await pool.query(
    'SELECT COALESCE(MAX(ID_Reembolso),0)+1 AS mid FROM REEMBOLSO'
  );
  const txn = no_transaccion || 'TXN-'+Date.now();
  await pool.query(`
    INSERT INTO REEMBOLSO (ID_Reembolso, No_Transaccion, Fecha, ID_Devolucion, Tipo_Reembolso)
    VALUES (?,?,CURDATE(),?,?)
  `, [mid, txn, id_devolucion, tipo_reembolso || 'Efectivo']);
 
  res.json({ ok: true, id: mid, no_transaccion: txn });
}));
 
// ══════════════════════════════════════════
//  SOLICITUDES
// ══════════════════════════════════════════
app.get('/api/solicitudes', handle(async (req, res) => {
  const [rows] = await pool.query(`
    SELECT s.*,
           CONCAT(c.Nombre,' ',c.Apellido) AS cliente_nombre
    FROM   SOLICITUD s
    JOIN   CLIENTE c ON c.ID_Cliente = s.ID_Cliente
    ORDER  BY s.Fecha_Solicitud DESC
  `);
  res.json(rows);
}));
 
app.post('/api/solicitudes', handle(async (req, res) => {
  const { id_cliente, estado } = req.body;
  const [[{ mid }]] = await pool.query(
    'SELECT COALESCE(MAX(No_Solicitud),0)+1 AS mid FROM SOLICITUD'
  );
  await pool.query(
    'INSERT INTO SOLICITUD (No_Solicitud, Fecha_Solicitud, ID_Cliente, Estado) VALUES (?,CURDATE(),?,?)',
    [mid, id_cliente, estado || 'Pendiente']
  );
  res.json({ ok: true, id: mid });
}));

// ── Aprobar / Rechazar solicitud ── (⚠ esta ruta faltaba — causa del bug #1)
app.put('/api/solicitudes/:id/estado', handle(async (req, res) => {
  const { estado } = req.body;
  if (!['Aprobada', 'Rechazada', 'Pendiente'].includes(estado))
    return res.status(400).json({ error: 'Estado inválido' });
  const [result] = await pool.query(
    'UPDATE SOLICITUD SET Estado = ? WHERE No_Solicitud = ?',
    [estado, req.params.id]
  );
  if (result.affectedRows === 0)
    return res.status(404).json({ error: 'Solicitud no encontrada' });
  res.json({ ok: true, estado });
}));
 
app.put('/api/productos/:sku/stock', async (req,res)=>{

  const { sku } = req.params;
  const { stock } = req.body;
  try{
    await pool.query(
      'UPDATE PRODUCTO_ESPECIFICO SET Stock = ? WHERE SKU = ?',
      [stock, sku]
    );
    res.json({
      ok:true,
      mensaje:'Stock actualizado',
      sku,
      stock
    });

  }catch(err){

    console.error(err);

    res.status(500).json({
      ok:false,
      error: err.message
    });
  }
});
 
// ══════════════════════════════════════════
//  PAGOS
// ══════════════════════════════════════════
app.get('/api/pagos', handle(async (req, res) => {
  const [rows] = await pool.query(`
    SELECT p.*,
           CONCAT(c.Nombre,' ',c.Apellido) AS cliente_nombre
    FROM   PAGO p
    JOIN   ORDEN   o ON o.ID_Orden   = p.ID_Orden
    JOIN   CLIENTE c ON c.ID_Cliente = o.ID_Cliente
    ORDER  BY p.Fecha DESC
  `);
  res.json(rows);
}));

app.post('/api/pagos', handle(async (req, res) => {
  const { id_orden, monto, metodo_pago, referencia, estado, notas } = req.body;
  if (!id_orden || !monto || !metodo_pago)
    return res.status(400).json({ error: 'id_orden, monto y metodo_pago son obligatorios' });

  const [[{ mid }]] = await pool.query(
    'SELECT COALESCE(MAX(ID_Pago),0)+1 AS mid FROM PAGO'
  );
  const ref = referencia || 'PAG-' + Date.now();
  await pool.query(`
    INSERT INTO PAGO (ID_Pago, ID_Orden, Monto, Metodo_Pago, Referencia, Fecha, Estado, Notas)
    VALUES (?,?,?,?,?,CURDATE(),?,?)
  `, [mid, id_orden, monto, metodo_pago, ref, estado || 'Completado', notas || '']);

  res.json({ ok: true, id_pago: mid, referencia: ref });
}));

app.delete('/api/pagos/:id', handle(async (req, res) => {
  await pool.query('DELETE FROM PAGO WHERE ID_Pago=?', [req.params.id]);
  res.json({ ok: true });
}));

// ══════════════════════════════════════════
//  COMPRA TIENDA — una orden, múltiples items, un pago
// ══════════════════════════════════════════
app.post('/api/compra', handle(async (req, res) => {
  const { id_cliente, items, tipo_entrega, metodo_pago } = req.body;
  // items = [{ sku, nombre, cantidad, precio_unit }]

  if (!id_cliente)
    return res.status(400).json({ error: 'id_cliente es obligatorio' });
  if (!items || !items.length)
    return res.status(400).json({ error: 'El carrito está vacío' });

  // 1. Verificar stock de TODOS los items antes de tocar la BD
  for (const item of items) {
    const [[prod]] = await pool.query(
      'SELECT Stock, Descripcion FROM PRODUCTO_ESPECIFICO WHERE SKU = ?', [item.sku]
    );
    if (!prod)
      return res.status(404).json({ error: `Producto ${item.sku} no encontrado` });
    if (prod.Stock < item.cantidad)
      return res.status(400).json({ error: `Stock insuficiente para "${prod.Descripcion}"` });
  }

  // 2. Calcular total real desde la BD (no confiar en el frontend)
  let total = 0;
  for (const item of items) {
    const [[prod]] = await pool.query(
      'SELECT Precio FROM PRODUCTO_ESPECIFICO WHERE SKU = ?', [item.sku]
    );
    total += prod.Precio * item.cantidad;
  }

  // 3. Crear método de entrega (uno solo para toda la orden)
  const [[{ midEnt }]] = await pool.query(
    'SELECT COALESCE(MAX(ID_Metodo_Entrega),0)+1 AS midEnt FROM METODO_ENTREGA'
  );
  await pool.query(
    'INSERT INTO METODO_ENTREGA (ID_Metodo_Entrega, Tracking, Tipo_Entrega, Estado) VALUES (?,?,?,?)',
    [midEnt, 'TRK-' + Date.now(), tipo_entrega || 'Home Delivery', 'Pendiente']
  );

  // 4. Crear UNA sola orden con el total completo
  const [[{ midOrd }]] = await pool.query(
    'SELECT COALESCE(MAX(ID_Orden),0)+1 AS midOrd FROM ORDEN'
  );
  await pool.query(
    'INSERT INTO ORDEN (ID_Orden, Fecha, Costo_Total, ID_Cliente, ID_Metodo_Entrega) VALUES (?,CURDATE(),?,?,?)',
    [midOrd, total, id_cliente, midEnt]
  );

  // 5. Insertar todos los items en ORDER_ITEMS y descontar stock
  for (const item of items) {
    const [[{ midItem }]] = await pool.query(
      'SELECT COALESCE(MAX(ID_OrderItem),0)+1 AS midItem FROM ORDER_ITEMS'
    );
    await pool.query(
      'INSERT INTO ORDER_ITEMS (ID_OrderItem, Cantidad, ID_Orden, SKU) VALUES (?,?,?,?)',
      [midItem, item.cantidad, midOrd, item.sku]
    );
    await pool.query(
      'UPDATE PRODUCTO_ESPECIFICO SET Stock = Stock - ? WHERE SKU = ?',
      [item.cantidad, item.sku]
    );
  }

  // 6. Crear UN solo pago con el total completo
  const [[{ midPago }]] = await pool.query(
    'SELECT COALESCE(MAX(ID_Pago),0)+1 AS midPago FROM PAGO'
  );
  const referencia = 'AF-' + Date.now();
  await pool.query(`
    INSERT INTO PAGO (ID_Pago, ID_Orden, Monto, Metodo_Pago, Referencia, Fecha, Estado, Notas)
    VALUES (?,?,?,?,?,CURDATE(),'Completado',?)
  `, [
    midPago, midOrd, total,
    metodo_pago || 'Tarjeta',
    referencia,
    'Compra tienda online — ' + items.map(i => `${i.nombre} ×${i.cantidad}`).join(', ')
  ]);

  res.json({
    ok:       true,
    id_orden: midOrd,
    id_pago:  midPago,
    total,
    referencia,
    items:    items.length,
  });
}));
app.get('/api/dashboard', handle(async (req, res) => {
  const [[{ clientes }]]    = await pool.query('SELECT COUNT(*) AS clientes FROM CLIENTE');
  const [[{ ordenes }]]     = await pool.query("SELECT COUNT(*) AS ordenes FROM METODO_ENTREGA WHERE Estado='Pendiente'");
  const [[{ stock }]]       = await pool.query('SELECT COALESCE(SUM(Stock),0) AS stock FROM PRODUCTO_ESPECIFICO');
  const [[{ devoluciones }]]= await pool.query('SELECT COUNT(*) AS devoluciones FROM DEVOLUCION');
  let pagos = 0;
  try {
    const [[{ p }]] = await pool.query("SELECT COUNT(*) AS p FROM PAGO WHERE Estado='Completado'");
    pagos = p;
  } catch(e) { /* tabla PAGO puede no existir aún */ }
  res.json({ clientes, ordenes, stock, devoluciones, pagos });
}));
//══════════════════════════════════════════
//  END POINT PARA LOS LOGINS DE LOS USUARIOS
//══════════════════════════════════════════
app.post('/api/login', async (req, res) => {
  try {

    const { correo, password } = req.body;

    const [rows] = await db.promise().query(
      `SELECT id_cliente, nombre, correo, password
       FROM clientes
       WHERE correo = ?`,
      [correo]
    );

    if (rows.length === 0) {
      return res.status(401).json({
        error: 'Correo no encontrado'
      });
    }

    const usuario = rows[0];

    const ok = await bcrypt.compare(password, usuario.password);

    if (!ok) {
      return res.status(401).json({
        error: 'Contraseña incorrecta'
      });
    }

    req.session.usuario = {
      id_cliente: usuario.id_cliente,
      nombre: usuario.nombre,
      correo: usuario.correo
    };

    res.json({
      ok: true,
      usuario: req.session.usuario
    });

  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: 'Error al iniciar sesión'
    });
  }
});
//══════════════════════════════════════════
//  END POINT PARA LOS CONFIRMAR EL INICIO DE SESIÓN
//══════════════════════════════════════════
app.get('/api/session', (req, res) => {

  if (!req.session.usuario) {
    return res.status(401).json({
      logueado: false
    });
  }

  res.json({
    logueado: true,
    usuario: req.session.usuario
  });
});
// ══════════════════════════════════════════
//END POINT PARA CERRAR SESIÓN
// ══════════════════════════════════════════
app.post('/api/logout', (req, res) => {

  req.session.destroy(() => {
    res.json({ ok: true });
  });
});
// ══════════════════════════════════════════
//Función para guardar los favoritos de los clientes
// ══════════════════════════════════════════

app.post('/api/FAVORITOS', async (req, res) => {

  try {

    if (!req.session.usuario) {
      return res.status(401).json({
        error: 'Inicia sesión'
      });
    }

    const { id_producto } = req.body;

    await db.promise().query(
      `INSERT INTO FAVORITOS(ID_Cliente, ID_Producto)
       VALUES(?, ?)` ,
      [req.session.usuario.ID_Cliente, ID_Producto]
    );

    res.json({ ok: true });

  } catch (err) {
    console.error(err);

    res.status(500).json({
      error: 'Error favoritos'
    });
  }
});
// ══════════════════════════════════════════
//  ARRANCAR SERVIDOR
// ══════════════════════════════════════════
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🚀 Servidor Hollister corriendo en http://localhost:${PORT}`);
  console.log('   Endpoints disponibles:');
  console.log('   GET/POST  /api/clientes');
  console.log('   GET/POST  /api/productos');
  console.log('   PUT       /api/productos/:sku/stock');
  console.log('   GET/POST  /api/ordenes');
  console.log('   PUT       /api/ordenes/:id/estado');
  console.log('   GET/POST/DELETE /api/pagos');
  console.log('   GET/POST  /api/devoluciones');
  console.log('   GET/POST  /api/reembolsos');
  console.log('   GET/POST  /api/solicitudes');
  console.log('   GET       /api/dashboard');
  console.log('\n   📋 SQL requerido para tabla PAGO:');
  console.log('   CREATE TABLE IF NOT EXISTS PAGO (');
  console.log('     ID_Pago      INT PRIMARY KEY,');
  console.log('     ID_Orden     INT NOT NULL,');
  console.log('     Monto        DECIMAL(10,2) NOT NULL,');
  console.log('     Metodo_Pago  VARCHAR(60)   NOT NULL,');
  console.log('     Referencia   VARCHAR(100),');
  console.log('     Fecha        DATE,');
  console.log('     Estado       VARCHAR(30) DEFAULT "Completado",');
  console.log('     Notas        TEXT,');
  console.log('     FOREIGN KEY (ID_Orden) REFERENCES ORDEN(ID_Orden)');
  console.log('   );\n');
});
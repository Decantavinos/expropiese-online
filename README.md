# Expropíese · Etapa 1

Juego web multijugador por turnos con Flask y Flask-SocketIO. Las salas se guardan en memoria del proceso y no existe un listado público. El frontend es HTML, CSS y JavaScript servido desde Flask; Socket.IO se carga desde CDN.

## Ejecutar localmente

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python app.py
```

Abre `http://localhost:5000` en el navegador.

## Render

- Runtime: Python 3
- Build command: `pip install -r requirements.txt`
- Start command: `gunicorn -k geventwebsocket.gunicorn.workers.GeventWebSocketWorker -w 1 --bind 0.0.0.0:$PORT app:app`

El proceso único es necesario porque las salas de esta etapa viven en memoria. La reconexión recupera el asiento usando un token UUID del navegador.

## Etapa 1

Incluye creación y acceso a salas privadas con PIN opcional, lobby con cinco bandos exclusivos, expulsión por anfitrión, bloqueo al comenzar, reconexión, dados aleatorios en servidor, movimiento, pago por Salida, compra, arriendo, impuestos y Colapso Nacional. Las cartas de Fortuna muestran un aviso y quedan reservadas para la Etapa 2.

